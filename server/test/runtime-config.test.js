import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID, scryptSync } from 'node:crypto'
import { createApp } from '../src/app.js'
import { topic } from './fixtures.js'

const MASTER = randomBytes(32).toString('hex')

async function setup(t, options = {}) {
  const app = await createApp({ dbPath: ':memory:', rateLimit: 1000, secretKey: MASTER, ...options })
  t.after(() => app.close())
  return app
}

async function adminHeaders(app) {
  const username = `admin_${randomUUID().slice(0, 6)}`
  app.db.prepare('INSERT INTO admins(id,username,password_hash,role,created_at) VALUES(?,?,?,?,?)')
    .run(randomUUID(), username, 'testsalt:' + scryptSync('test-pass-123', 'testsalt', 64).toString('hex'), 'admin', new Date().toISOString())
  const r = await app.inject({ method: 'POST', url: '/admin/auth/login', payload: { username, password: 'test-pass-123' } })
  assert.equal(r.statusCode, 201, r.body)
  return { 'x-admin-token': r.json().token }
}

test('后台保存 OAuth 配置后，providers 立即显示知乎登录已开启', async t => {
  const app = await setup(t, { origins: 'https://kanshan.example.com' })
  const headers = await adminHeaders(app)
  const before = await app.inject({ method: 'GET', url: '/api/auth/providers' })
  assert.equal(before.json().zhihu, false, '未配置时应关闭')
  await app.inject({ method: 'PUT', url: '/internal/admin/config/ZHIHU_OAUTH_APP_ID', headers, payload: { value: 'app-id-123' } })
  await app.inject({ method: 'PUT', url: '/internal/admin/config/ZHIHU_OAUTH_APP_KEY', headers, payload: { value: 'app-key-456' } })
  await app.inject({ method: 'PUT', url: '/internal/admin/config/ZHIHU_OAUTH_REDIRECT_URI', headers, payload: { value: 'https://kanshan.example.com/login/zhihu' } })
  const after = await app.inject({ method: 'GET', url: '/api/auth/providers' })
  assert.equal(after.json().zhihu, true, '保存三项后应立即开启')
})

test('OAuth 回调地址不在白名单时保持关闭，且不因后台保存而绕过校验', async t => {
  const app = await setup(t, { origins: 'https://kanshan.example.com' })
  const headers = await adminHeaders(app)
  await app.inject({ method: 'PUT', url: '/internal/admin/config/ZHIHU_OAUTH_APP_ID', headers, payload: { value: 'app-id-123' } })
  await app.inject({ method: 'PUT', url: '/internal/admin/config/ZHIHU_OAUTH_APP_KEY', headers, payload: { value: 'app-key-456' } })
  await app.inject({ method: 'PUT', url: '/internal/admin/config/ZHIHU_OAUTH_REDIRECT_URI', headers, payload: { value: 'https://evil.example.net/login/zhihu' } })
  const providers = await app.inject({ method: 'GET', url: '/api/auth/providers' })
  assert.equal(providers.json().zhihu, false)
})

test('回调地址路径不合法（非 /login/zhihu）时保持关闭', async t => {
  const app = await setup(t, { origins: 'https://kanshan.example.com' })
  const headers = await adminHeaders(app)
  await app.inject({ method: 'PUT', url: '/internal/admin/config/ZHIHU_OAUTH_APP_ID', headers, payload: { value: 'app-id-123' } })
  await app.inject({ method: 'PUT', url: '/internal/admin/config/ZHIHU_OAUTH_APP_KEY', headers, payload: { value: 'app-key-456' } })
  await app.inject({ method: 'PUT', url: '/internal/admin/config/ZHIHU_OAUTH_REDIRECT_URI', headers, payload: { value: 'https://kanshan.example.com/other' } })
  const providers = await app.inject({ method: 'GET', url: '/api/auth/providers' })
  assert.equal(providers.json().zhihu, false)
})

test('清除 OAuth 后台设置后，登录入口立即关闭', async t => {
  const app = await setup(t, { origins: 'https://kanshan.example.com' })
  const headers = await adminHeaders(app)
  await app.inject({ method: 'PUT', url: '/internal/admin/config/ZHIHU_OAUTH_APP_ID', headers, payload: { value: 'app-id-123' } })
  await app.inject({ method: 'PUT', url: '/internal/admin/config/ZHIHU_OAUTH_APP_KEY', headers, payload: { value: 'app-key-456' } })
  await app.inject({ method: 'PUT', url: '/internal/admin/config/ZHIHU_OAUTH_REDIRECT_URI', headers, payload: { value: 'https://kanshan.example.com/login/zhihu' } })
  assert.equal((await app.inject({ method: 'GET', url: '/api/auth/providers' })).json().zhihu, true)
  await app.inject({ method: 'DELETE', url: '/internal/admin/config/ZHIHU_OAUTH_APP_KEY', headers })
  assert.equal((await app.inject({ method: 'GET', url: '/api/auth/providers' })).json().zhihu, false)
})

test('强制模式拒绝游客、密码和旧会话，只有知乎授权回调建立的会话可用', async t => {
  const origin = 'https://kanshan.example.com'
  const app = await setup(t, {
    env: { AUTH_ZHIHU_REQUIRED: '1' },
    origins: origin,
    oauth: { appId: 'test-app', appKey: 'test-key', redirectUri: `${origin}/login/zhihu` },
    oauthTransport: async url => String(url).endsWith('/access_token')
      ? Response.json({ access_token: 'mock-token' })
      : Response.json({ uid: '1234567', fullname: '知乎知友' }),
  })
  const providers = await app.inject('/api/auth/providers')
  assert.deepEqual(providers.json(), { password: false, zhihu: true, zhihuRequired: true })

  for (const url of ['/api/auth/login', '/api/auth/register', '/api/auth/guest']) {
    const r = await app.inject({ method: 'POST', url, payload: {} })
    assert.equal(r.statusCode, 401)
    assert.equal(r.json().error.code, 'ZHIHU_LOGIN_REQUIRED')
  }
  for (const url of ['/api/today', '/api/hot', '/api/shares/known', '/api/topic-shares/known']) {
    assert.equal((await app.inject(url)).statusCode, 401)
  }
  assert.equal((await app.inject({ method: 'POST', url: '/api/explore', payload: { question: '未登录的观点查找' } })).statusCode, 401)

  const userId = randomUUID()
  const legacyToken = randomBytes(32).toString('base64url')
  app.db.prepare('INSERT INTO users(id,nickname,guest,created_at) VALUES(?,?,0,?)').run(userId, '老用户', new Date().toISOString())
  app.db.prepare('INSERT INTO oauth_accounts VALUES(?,?)').run(userId, '1234567')
  app.db.prepare('INSERT INTO sessions(hash,user_id,expires_at) VALUES(?,?,?)')
    .run(createHash('sha256').update(legacyToken).digest('hex'), userId, new Date(Date.now() + 3600000).toISOString())
  assert.equal((await app.inject({ url: '/api/me', headers: { authorization: `Bearer ${legacyToken}` } })).statusCode, 401)

  const start = await app.inject('/api/auth/zhihu/login')
  assert.equal(start.statusCode, 200)
  const state = new URL(start.json().url).searchParams.get('state')
  const callback = await app.inject({ method: 'POST', url: '/api/auth/zhihu/callback',
    headers: { cookie: start.headers['set-cookie'].split(';')[0] }, payload: { code: 'one-use-code', state } })
  assert.equal(callback.statusCode, 200, callback.body)
  assert.equal(callback.json().user.id, userId)
  const headers = { authorization: `Bearer ${callback.json().token}` }
  assert.equal((await app.inject({ url: '/api/me', headers })).statusCode, 200)
  assert.equal((await app.inject({ url: '/api/today', headers })).statusCode, 200)
  assert.equal((await app.inject({ url: '/api/shares/known', headers })).statusCode, 404)

  app.db.prepare('DELETE FROM oauth_accounts WHERE user_id=?').run(userId)
  assert.equal((await app.inject({ url: '/api/me', headers })).statusCode, 401)
})

test('强制模式启动前校验 OAuth 配置', async () => {
  await assert.rejects(createApp({ dbPath: ':memory:', env: { AUTH_ZHIHU_REQUIRED: '1' }, oauth: {} }), /AUTH_ZHIHU_REQUIRED/)
})

test('未登录预览只读取固定数量的热榜标题，不建立会话', async t => {
  const origin = 'https://kanshan.example.com'
  let upstreamLimit
  const app = await setup(t, {
    env: { AUTH_ZHIHU_REQUIRED: '1' }, origins: origin,
    oauth: { appId: 'test-app', appKey: 'test-key', redirectUri: `${origin}/login/zhihu` },
    zhihuSecret: 'test-secret',
    zhihuTransport: async url => {
      upstreamLimit = new URL(url).searchParams.get('Limit')
      return Response.json({ Code: 0, Data: { Items: Array.from({ length: 9 }, (_, n) => ({ Title: `热议标题 ${n + 1}`, Url: `https://www.zhihu.com/question/${n + 1}`, Hot: '100' })) } })
    },
  })
  const response = await app.inject('/api/preview/hot?limit=30')
  assert.equal(response.statusCode, 200, response.body)
  assert.equal(upstreamLimit, '8')
  assert.equal(response.json().items.length, 8)
  assert.deepEqual(response.json().items[0], { id: '1', title: '热议标题 1' })
  assert.equal(app.db.prepare('SELECT count(*) AS n FROM sessions').get().n, 0)
})

test('探索可通过公开热议编号查找，生成结果仍归属当前用户', async t => {
  const hotId = '1234567890123456789'
  const question = '一条带问题编号的知乎热议'
  let received
  const app = await setup(t, {
    zhihuSecret: 'test-secret',
    zhihuTransport: async () => Response.json({ Code: 0, Data: { Items: [{ Title: question, Url: `https://www.zhihu.com/question/${hotId}` }] } }),
    exploreWithZhihu: async input => {
      received = input.question
      return { ...topic, sources: topic.stances.flatMap(stance => stance.sources) }
    },
  })
  const owner = (await app.inject({ method: 'POST', url: '/api/auth/guest', payload: {} })).json()
  const headers = { authorization: `Bearer ${owner.token}` }
  const explore = payload => app.inject({ method: 'POST', url: '/api/explore', headers, payload })
  const response = await explore({ hotId })
  assert.equal(response.statusCode, 200, response.body)
  assert.equal(received, question)
  const { id } = response.json().topic
  assert.notEqual(id, hotId)
  assert.equal((await explore({ question })).json().topic.id, id)
  assert.equal(app.db.prepare('SELECT owner_id FROM topics WHERE id=?').get(id).owner_id, owner.user.id)
  assert.equal((await explore({ hotId, question })).statusCode, 400)
  assert.equal((await explore({ hotId: '999' })).json().error.code, 'HOT_TOPIC_NOT_FOUND')
})
