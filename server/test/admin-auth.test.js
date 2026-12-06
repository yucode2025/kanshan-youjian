import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createApp } from '../src/app.js'
import { hashPassword } from '../src/lib/password.js'
import { topic } from './fixtures.js'

const GOOD_PASSWORD = 'test-password-12'

async function setup(t) {
  const app = await createApp({ dbPath: ':memory:', rateLimit: 1000 })
  t.after(() => app.close())
  return app
}

async function createAdmin(app, { username = 'root', password = GOOD_PASSWORD, role = 'admin', disabled = 0 } = {}) {
  const id = randomUUID()
  app.db.prepare('INSERT INTO admins(id,username,password_hash,role,disabled,created_at) VALUES(?,?,?,?,?,?)')
    .run(id, username, await hashPassword(password), role, disabled, new Date().toISOString())
  return { id, username, password }
}

const login = (app, username, password) => app.inject({ method: 'POST', url: '/admin/auth/login', payload: { username, password } })
const median = values => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]

test('话题运营写入只允许公共话题', async t => {
  const app = await setup(t)
  const editor = await createAdmin(app, { username: 'topic-editor', role: 'editor' })
  const headers = { 'x-admin-token': (await login(app, editor.username, editor.password)).json().token }
  const owner = randomUUID()
  app.db.prepare('INSERT INTO users(id,nickname,created_at) VALUES(?,?,?)').run(owner, '私有话题用户', new Date().toISOString())
  const original = { ...topic, id: 'private-fixture', title: '私有话题' }
  app.db.prepare("INSERT INTO topics(id,body,status,provenance,updated_at,owner_id) VALUES(?,?,'published','zhihu',?,?)")
    .run(original.id, JSON.stringify(original), new Date().toISOString(), owner)

  const saveDraft = value => app.inject({ method: 'POST', url: '/internal/topics', headers, payload: { topic: value, provenance: 'demo', reviewed: true } })
  const setStatus = id => app.inject({ method: 'PATCH', url: `/internal/topics/${id}`, headers, payload: { status: 'blocked' } })
  assert.equal((await saveDraft(original)).json().error.code, 'TOPIC_ID_UNAVAILABLE')
  assert.equal((await setStatus(original.id)).statusCode, 404)
  assert.deepEqual(JSON.parse(app.db.prepare('SELECT body FROM topics WHERE id=? AND owner_id=? AND status=\'published\'').get(original.id, owner).body), original)

  assert.equal((await saveDraft(topic)).statusCode, 200)
  assert.equal((await setStatus(topic.id)).statusCode, 200)
})

test('连续 5 次失败后即使密码正确也返回 423', async t => {
  const app = await setup(t)
  await createAdmin(app)
  for (let i = 0; i < 5; i += 1) assert.equal((await login(app, 'root', 'wrong-password')).statusCode, 401)
  const locked = await login(app, 'root', GOOD_PASSWORD)
  assert.equal(locked.statusCode, 423)
  assert.equal(locked.json().error.code, 'ADMIN_LOCKED')
  assert.ok(locked.json().error.retryAfter > 0)
})

test('锁定期内任意密码均返回 423', async t => {
  const app = await setup(t)
  await createAdmin(app)
  for (let i = 0; i < 5; i += 1) await login(app, 'root', 'wrong-password')
  assert.equal((await login(app, 'root', 'another-wrong-password')).statusCode, 423)
})

test('成功登录清零失败计数并解除锁定', async t => {
  const app = await setup(t)
  const admin = await createAdmin(app)
  for (let i = 0; i < 2; i += 1) await login(app, 'root', 'wrong-password')
  assert.equal((await login(app, 'root', GOOD_PASSWORD)).statusCode, 201)
  const row = app.db.prepare('SELECT failed_attempts, locked_until FROM admins WHERE id=?').get(admin.id)
  assert.equal(row.failed_attempts, 0)
  assert.equal(row.locked_until, null)
})

test('不存在账号与密码错误的响应耗时处于同一量级', async t => {
  const app = await setup(t)
  await createAdmin(app)
  const unknown = []
  const known = []
  for (let i = 0; i < 3; i += 1) {
    const start = performance.now()
    await login(app, 'ghost', 'wrong-password')
    unknown.push(performance.now() - start)
  }
  for (let i = 0; i < 3; i += 1) {
    const start = performance.now()
    await login(app, 'root', 'wrong-password')
    known.push(performance.now() - start)
  }
  const ratio = Math.max(median(unknown), median(known)) / Math.min(median(unknown), median(known))
  assert.ok(ratio < 2, `耗时比值 ${ratio.toFixed(2)} 超过 2 倍`)
})

test('不能移除最后一个可用管理员', async t => {
  const app = await setup(t)
  const a = await createAdmin(app, { username: 'admin-a' })
  const b = await createAdmin(app, { username: 'admin-b' })
  const token = (await login(app, 'admin-a', a.password)).json().token
  // 当前操作者被锁定后，唯一可用管理员变为 b；此时删除 b 会让人工接管彻底断链。
  app.db.prepare('UPDATE admins SET locked_until=? WHERE id=?').run(new Date(Date.now() + 3600000).toISOString(), a.id)
  const response = await app.inject({ method: 'DELETE', url: `/internal/admin/admins/${b.id}`, headers: { 'x-admin-token': token } })
  assert.equal(response.statusCode, 400)
  assert.equal(response.json().error.code, 'CANNOT_REMOVE_LAST_ADMIN')
})

test('管理员密码下限为 12 位', async t => {
  const app = await setup(t)
  const root = await createAdmin(app)
  const token = (await login(app, 'root', root.password)).json().token
  const headers = { 'x-admin-token': token }
  const short = await app.inject({ method: 'POST', url: '/internal/admin/admins', headers, payload: { username: 'short-pass', password: 'x'.repeat(11) } })
  assert.equal(short.statusCode, 400)
  const ok = await app.inject({ method: 'POST', url: '/internal/admin/admins', headers, payload: { username: 'long-pass', password: 'x'.repeat(12) } })
  assert.equal(ok.statusCode, 200)
})

test('管理员登录用户名大小写不敏感', async t => {
  const app = await setup(t)
  await createAdmin(app, { username: 'RootAdmin' })
  assert.equal((await login(app, 'rootadmin', GOOD_PASSWORD)).statusCode, 201)
})

test('登录失败写入认证审计', async t => {
  const app = await setup(t)
  await createAdmin(app)
  await login(app, 'root', 'wrong-password')
  await login(app, 'ghost', 'wrong-password')
  const entries = app.db.prepare('SELECT subject_kind, action FROM auth_audit WHERE action=?').all('admin.login_failed')
  assert.equal(entries.length, 2)
  assert.deepEqual(entries.map(e => e.subject_kind).sort(), ['admin', 'anonymous'])
})
