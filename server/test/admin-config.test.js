import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes, randomUUID, scryptSync } from 'node:crypto'
import { createApp } from '../src/app.js'

const MASTER = randomBytes(32).toString('hex')
const SECRET_VALUE = 'zk-SECRET-VALUE-9f8e7d6c5b4a'

async function setup(t, options = {}) {
  const app = await createApp({ dbPath: ':memory:', rateLimit: 1000, secretKey: MASTER, ...options })
  t.after(() => app.close())
  return app
}

async function login(app, role) {
  const username = `${role}_${randomUUID().slice(0, 6)}`
  app.db.prepare('INSERT INTO admins(id,username,password_hash,role,created_at) VALUES(?,?,?,?,?)')
    .run(randomUUID(), username, 'testsalt:' + scryptSync('test-pass-123', 'testsalt', 64).toString('hex'), role, new Date().toISOString())
  const r = await app.inject({ method: 'POST', url: '/admin/auth/login', payload: { username, password: 'test-pass-123' } })
  assert.equal(r.statusCode, 201, r.body)
  return { 'x-admin-token': r.json().token }
}

test('配置接口仅 admin 可访问，editor 与 viewer 均被拒绝', async t => {
  const app = await setup(t)
  const unauthenticated = await app.inject({ method: 'GET', url: '/internal/admin/config' })
  assert.equal(unauthenticated.statusCode, 401)
  assert.equal(unauthenticated.headers['cache-control'], 'no-store')
  for (const role of ['editor', 'viewer']) {
    const headers = await login(app, role)
    const forbidden = await app.inject({ method: 'GET', url: '/internal/admin/config', headers })
    assert.equal(forbidden.statusCode, 403, role)
    assert.equal(forbidden.headers['cache-control'], 'no-store')
    assert.equal((await app.inject({ method: 'PUT', url: '/internal/admin/config/ZHIHU_ACCESS_SECRET', headers, payload: { value: SECRET_VALUE } })).statusCode, 403, role)
    assert.equal((await app.inject({ method: 'PUT', url: '/internal/admin/config', headers, payload: { items: [{ name: 'ZHIHU_ACCESS_SECRET', value: SECRET_VALUE }] } })).statusCode, 403, role)
  }
  assert.equal(app.db.prepare('SELECT count(*) AS n FROM app_secrets').get().n, 0)
})

test('保存的密钥加密落库，且任何响应与审计日志都不含明文', async t => {
  const app = await setup(t)
  const headers = await login(app, 'admin')
  const put = await app.inject({ method: 'PUT', url: '/internal/admin/config/ZHIHU_ACCESS_SECRET', headers, payload: { value: SECRET_VALUE } })
  assert.equal(put.statusCode, 200, put.body)
  assert.equal(put.headers['cache-control'], 'no-store')
  assert.ok(!put.body.includes(SECRET_VALUE))
  const get = await app.inject({ method: 'GET', url: '/internal/admin/config', headers })
  assert.ok(!get.body.includes(SECRET_VALUE))
  const row = app.db.prepare("SELECT sealed FROM app_secrets WHERE slot='zhihu.access_secret'").get()
  assert.ok(row && !row.sealed.includes(SECRET_VALUE), '数据库中不应出现明文')
  const logs = app.db.prepare("SELECT detail FROM admin_logs WHERE action='config.update'").all()
  assert.equal(logs.length, 1)
  assert.ok(!JSON.stringify(logs).includes(SECRET_VALUE))
})

test('配置接口对密钥只返回是否已配置与来源', async t => {
  const app = await setup(t)
  const headers = await login(app, 'admin')
  await app.inject({ method: 'PUT', url: '/internal/admin/config/LLM_API_KEY', headers, payload: { value: 'sk-llm-XYZ' } })
  const body = (await app.inject({ method: 'GET', url: '/internal/admin/config', headers })).json()
  const llm = body.items.find(i => i.name === 'LLM_API_KEY')
  assert.deepEqual(llm, { name: 'LLM_API_KEY', secret: true, configured: true, source: 'admin' })
  assert.ok(!JSON.stringify(body).includes('sk-llm-XYZ'))
})

test('重新读取配置能看到后台保存的普通值与密钥状态', async t => {
  const app = await setup(t, { env: { REVIEW_LLM_MODEL: 'environment-model' } })
  const headers = await login(app, 'admin')
  const redirect = 'https://kanshan.example.com/login/zhihu'
  const r = await app.inject({ method: 'PUT', url: '/internal/admin/config', headers, payload: { items: [
    { name: 'ZHIHU_OAUTH_REDIRECT_URI', value: redirect },
    { name: 'ZHIHU_OAUTH_APP_ID', value: '123' },
    { name: 'ZHIHU_OAUTH_APP_KEY', value: SECRET_VALUE },
  ] } })
  assert.equal(r.statusCode, 200, r.body)

  const read = await app.inject({ url: '/internal/admin/config', headers })
  const items = Object.fromEntries(read.json().items.map(item => [item.name, item]))
  assert.equal(items.ZHIHU_OAUTH_REDIRECT_URI.value, redirect)
  assert.equal(items.ZHIHU_OAUTH_REDIRECT_URI.source, 'admin')
  assert.equal(items.ZHIHU_OAUTH_APP_KEY.configured, true)
  assert.equal(items.ZHIHU_OAUTH_APP_KEY.value, undefined)
  assert.equal(items.REVIEW_LLM_MODEL.source, 'env')
  assert.equal(items.REVIEW_LLM_MODEL.value, undefined)
  assert.ok(!read.body.includes(SECRET_VALUE))
})

test('保存后下一次知乎请求即带上新密钥，无需重启', async t => {
  const sent = []
  const transport = async (url, init) => {
    sent.push(init.headers.Authorization)
    return new Response(JSON.stringify({ Code: 0, Data: { Items: [{ Title: '热点', Hot: 1, Url: 'https://example.com/q/1' }] } }), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  const app = await setup(t, { zhihuTransport: transport })
  const admin = await login(app, 'admin')
  const guest = await app.inject({ method: 'POST', url: '/api/auth/guest', payload: { nickname: '测试用户' } })
  assert.equal(guest.statusCode, 201)
  const userAuth = { authorization: `Bearer ${guest.json().token}` }
  const before = await app.inject({ method: 'GET', url: '/api/hot?limit=1', headers: userAuth })
  assert.equal(before.statusCode, 503, '未配置密钥时应返回 503')
  assert.equal(sent.length, 0)
  const saved = await app.inject({ method: 'PUT', url: '/internal/admin/config/ZHIHU_ACCESS_SECRET', headers: admin, payload: { value: SECRET_VALUE } })
  assert.equal(saved.statusCode, 200, saved.body)
  const after = await app.inject({ method: 'GET', url: '/api/hot?limit=1', headers: userAuth })
  assert.equal(after.statusCode, 200, after.body)
  assert.equal(sent.length, 1)
  assert.equal(sent[0], `Bearer ${SECRET_VALUE}`)
})

test('清除配置后回落到环境变量，清除动作留痕', async t => {
  const app = await setup(t, { env: { LLM_MODEL: 'env-model' } })
  const headers = await login(app, 'admin')
  await app.inject({ method: 'PUT', url: '/internal/admin/config/LLM_MODEL', headers, payload: { value: 'db-model' } })
  assert.equal(app.runtime.get('LLM_MODEL'), 'db-model')
  const cleared = await app.inject({ method: 'DELETE', url: '/internal/admin/config/LLM_MODEL', headers })
  assert.equal(cleared.statusCode, 200)
  assert.equal(app.runtime.get('LLM_MODEL'), 'env-model')
  assert.equal(app.db.prepare("SELECT count(*) AS n FROM admin_logs WHERE action='config.clear'").get().n, 1)
})

test('未配置主密钥时拒绝保存密钥，且不以明文落库', async t => {
  const app = await setup(t, { secretKey: '' })
  const headers = await login(app, 'admin')
  const put = await app.inject({ method: 'PUT', url: '/internal/admin/config/ZHIHU_ACCESS_SECRET', headers, payload: { value: SECRET_VALUE } })
  assert.equal(put.statusCode, 503)
  assert.equal(put.json().error.code, 'SECRET_KEY_MISSING')
  assert.equal(app.db.prepare('SELECT count(*) AS n FROM app_secrets').get().n, 0)
})

test('不支持的配置项名称被拒绝', async t => {
  const app = await setup(t)
  const headers = await login(app, 'admin')
  const r = await app.inject({ method: 'PUT', url: '/internal/admin/config/NOT_A_KEY', headers, payload: { value: 'x' } })
  assert.equal(r.statusCode, 404)
})

test('批量保存一次写入多个配置，密钥不回显且审计不含明文', async t => {
  const app = await setup(t)
  const headers = await login(app, 'admin')
  const items = [
    { name: 'LLM_BASE_URL', value: 'https://model.example/v1/chat/completions' },
    { name: 'LLM_API_KEY', value: SECRET_VALUE },
    { name: 'LLM_MODEL', value: 'batch-model' },
  ]
  const response = await app.inject({ method: 'PUT', url: '/internal/admin/config', headers, payload: { items } })
  assert.equal(response.statusCode, 200, response.body)
  assert.equal(response.json().saved, 3)
  assert.ok(!response.body.includes(SECRET_VALUE))
  assert.equal(app.runtime.get('LLM_BASE_URL'), 'https://model.example/v1')
  assert.equal(app.runtime.get('LLM_API_KEY'), SECRET_VALUE)
  assert.equal(app.runtime.get('LLM_MODEL'), 'batch-model')
  const row = app.db.prepare("SELECT sealed FROM app_secrets WHERE slot='llm.api_key'").get()
  assert.ok(row && !row.sealed.includes(SECRET_VALUE))
  const logs = app.db.prepare("SELECT detail FROM admin_logs WHERE action='config.update'").all()
  assert.equal(logs.length, 3)
  assert.ok(logs.every(log => JSON.parse(log.detail).batch))
  assert.ok(!JSON.stringify(logs).includes(SECRET_VALUE))
})

test('批量保存要求 OAuth 和模型三元组完整，已有配置不必重复填写', async t => {
  const app = await setup(t)
  const headers = await login(app, 'admin')
  const incomplete = await app.inject({ method: 'PUT', url: '/internal/admin/config', headers, payload: { items: [
    { name: 'ZHIHU_ACCESS_SECRET', value: SECRET_VALUE },
    { name: 'ZHIHU_OAUTH_APP_ID', value: 'batch-app-id' },
  ] } })
  assert.equal(incomplete.statusCode, 400)
  assert.equal(incomplete.json().error.code, 'CONFIG_GROUP_INCOMPLETE')
  assert.equal(app.runtime.get('ZHIHU_ACCESS_SECRET'), null)
  assert.equal(app.runtime.get('ZHIHU_OAUTH_APP_ID'), null)
  assert.equal(app.db.prepare("SELECT count(*) AS n FROM admin_logs WHERE action='config.update'").get().n, 0)

  const oauth = [
    { name: 'ZHIHU_OAUTH_APP_ID', value: 'batch-app-id' },
    { name: 'ZHIHU_OAUTH_APP_KEY', value: 'batch-app-key' },
    { name: 'ZHIHU_OAUTH_REDIRECT_URI', value: 'https://example.com/login/zhihu' },
  ]
  assert.equal((await app.inject({ method: 'PUT', url: '/internal/admin/config', headers, payload: { items: oauth } })).statusCode, 200)
  const update = await app.inject({ method: 'PUT', url: '/internal/admin/config', headers, payload: { items: [{ name: 'ZHIHU_OAUTH_REDIRECT_URI', value: 'https://example.com/login/zhihu' }] } })
  assert.equal(update.statusCode, 200, update.body)
})

test('批量保存校验失败或缺少主密钥时全部回滚', async t => {
  const app = await setup(t)
  const headers = await login(app, 'admin')
  await app.inject({ method: 'PUT', url: '/internal/admin/config', headers, payload: { items: [
    { name: 'REVIEW_LLM_BASE_URL', value: 'https://old-review.example/v1' },
    { name: 'REVIEW_LLM_API_KEY', value: 'old-review-key' },
    { name: 'REVIEW_LLM_MODEL', value: 'old-reviewer' },
  ] } })
  const invalid = await app.inject({ method: 'PUT', url: '/internal/admin/config', headers, payload: { items: [
    { name: 'REVIEW_LLM_BASE_URL', value: 'http://unsafe.example/v1' },
    { name: 'REVIEW_LLM_MODEL', value: 'must-not-save' },
  ] } })
  assert.equal(invalid.statusCode, 400)
  assert.equal(invalid.json().error.code, 'REVIEW_BAD_CONFIG')
  assert.equal(app.runtime.get('REVIEW_LLM_BASE_URL'), 'https://old-review.example/v1')
  assert.equal(app.runtime.get('REVIEW_LLM_MODEL'), 'old-reviewer')

  for (const items of [
    [{ name: 'ZHIHU_ACCESS_SECRET', value: SECRET_VALUE }, { name: 'NOT_A_KEY', value: 'invalid' }],
    [{ name: 'ZHIHU_ACCESS_SECRET', value: SECRET_VALUE }, { name: 'ZHIHU_ACCESS_SECRET', value: 'duplicate' }],
  ]) {
    const response = await app.inject({ method: 'PUT', url: '/internal/admin/config', headers, payload: { items } })
    assert.equal(response.statusCode, 400)
    assert.equal(app.runtime.get('ZHIHU_ACCESS_SECRET'), null)
  }
  const withoutMaster = await setup(t, { secretKey: '' })
  const noMasterHeaders = await login(withoutMaster, 'admin')
  const missing = await withoutMaster.inject({ method: 'PUT', url: '/internal/admin/config', headers: noMasterHeaders, payload: { items: [
    { name: 'ZHIHU_ACCESS_SECRET', value: SECRET_VALUE },
    { name: 'LLM_BASE_URL', value: 'https://model.example/v1' },
    { name: 'LLM_API_KEY', value: 'must-not-save' },
    { name: 'LLM_MODEL', value: 'must-not-save' },
  ] } })
  assert.equal(missing.statusCode, 503)
  assert.equal(missing.json().error.code, 'SECRET_KEY_MISSING')
  assert.equal(withoutMaster.runtime.get('LLM_BASE_URL'), null)
  assert.equal(withoutMaster.runtime.get('LLM_API_KEY'), null)
  assert.equal(withoutMaster.runtime.get('LLM_MODEL'), null)
  assert.equal(withoutMaster.db.prepare('SELECT count(*) AS n FROM app_secrets').get().n, 0)
})

test('批量修改审核地址会在同一事务中撤销审核授权', async t => {
  const app = await setup(t)
  const headers = await login(app, 'admin')
  await app.inject({ method: 'PUT', url: '/internal/admin/config', headers, payload: { items: [
    { name: 'REVIEW_LLM_BASE_URL', value: 'https://review-one.example/v1' },
    { name: 'REVIEW_LLM_API_KEY', value: 'review-one-key' },
    { name: 'REVIEW_LLM_MODEL', value: 'reviewer-one' },
  ] } })
  app.runtime.saveOperations({ storageAuthorized: false, reviewSharingAuthorized: true, reviewEnabled: true, enabled: true, autoPublish: true, at: '08:00', scheduleMode: 'fixed', intervalMinutes: 60, count: 3, category: '社会观察' }, 'test-admin')
  const response = await app.inject({ method: 'PUT', url: '/internal/admin/config', headers, payload: { items: [
    { name: 'REVIEW_LLM_BASE_URL', value: 'https://review-two.example/v1' },
    { name: 'REVIEW_LLM_MODEL', value: 'reviewer-two' },
  ] } })
  assert.equal(response.statusCode, 200, response.body)
  const settings = JSON.parse(app.runtime.getOperations())
  assert.equal(settings.reviewSharingAuthorized, false)
  assert.equal(settings.reviewEnabled, false)
  assert.equal(settings.autoPublish, false)
  assert.equal(app.db.prepare("SELECT count(*) AS n FROM admin_logs WHERE action='operations.reviewer_consent_reset'").get().n, 1)
})
