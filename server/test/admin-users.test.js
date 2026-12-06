import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID, scryptSync } from 'node:crypto'
import { createApp } from '../src/app.js'
import { hashPassword } from '../src/lib/password.js'
import { topic } from './fixtures.js'

async function setup(t) {
  const app = await createApp({ dbPath: ':memory:', rateLimit: 1000, trustProxy: '127.0.0.1' })
  t.after(() => app.close())
  return app
}

async function loginAdmin(app, role = 'admin') {
  const salt = 'testsalt'
  const username = `root-${role}-${randomUUID()}`
  app.db.prepare('INSERT INTO admins(id,username,password_hash,role,created_at) VALUES(?,?,?,?,?)').run(randomUUID(), username, `${salt}:${scryptSync('test-pass',salt,64).toString('hex')}`, role, new Date().toISOString())
  const admin = { username }
  const response = await app.inject({ method: 'POST', url: '/admin/auth/login', remoteAddress: '127.0.0.1', headers: { 'x-forwarded-for': '10.255.255.1' }, payload: { username: admin.username, password: 'test-pass' } })
  assert.equal(response.statusCode, 201, response.body)
  return { 'x-admin-token': response.json().token }
}

async function createUser(app, nickname = '测试用户') {
  const response = await app.inject({ method: 'POST', url: '/api/auth/guest', payload: { nickname } })
  assert.equal(response.statusCode, 201, response.body)
  return { id: response.json().user.id, nickname: response.json().user.nickname, token: response.json().token }
}

test('用户列表返回筛选、账号状态和聚合统计，不返回私人正文', async t => {
  const app = await setup(t)
  const headers = await loginAdmin(app)
  const guest = await createUser(app, '小舟')
  const registered = await createUser(app, '小岚')
  const password = await hashPassword('long-user-pass')
  app.db.prepare('UPDATE users SET guest=0 WHERE id=?').run(registered.id)
  app.db.prepare('INSERT INTO user_credentials(user_id,username,password_hash) VALUES(?,?,?)').run(registered.id, 'xiaolan', password)
  app.db.prepare('INSERT INTO oauth_accounts(user_id,zhihu_uid) VALUES(?,?)').run(registered.id, '123456')
  app.db.prepare('INSERT INTO topics(id,body,status,provenance,updated_at) VALUES(?,?,?,?,?)').run(topic.id,JSON.stringify(topic),'published','demo',new Date().toISOString())
  app.db.prepare("INSERT INTO stances(user_id,topic_id,stance_id,stance_label,note,date) VALUES(?,?,?,?,?,?)").run(registered.id,topic.id,'a','观点','私人想法','2026-12-03T08:00:00Z')
  const response = await app.inject({ method: 'GET', url: '/internal/admin/users', headers })
  assert.equal(response.statusCode, 200)
  const body = response.json()
  assert.equal(body.summary.total, 2)
  assert.equal(body.summary.registered, 1)
  assert.equal(body.summary.guests, 1)
  assert.equal(body.summary.active, 2)
  assert.equal(body.summary.zhihu, 1)
  const account = body.users.find(user => user.id === registered.id)
  assert(!Number.isNaN(Date.parse(account.last_activity)))
  assert(account.last_activity >= account.created_at)
  assert.equal(account.username, 'xiaolan')
  assert.equal(account.zhihuBound, true)
  assert.equal(account.stances, 1)
  assert.equal(JSON.stringify(body).includes('私人想法'), false)
  const search = await app.inject({ method: 'GET', url: '/internal/admin/users?query=xiaolan&type=zhihu', headers })
  assert.equal(search.json().users.length, 1)
  const guests = await app.inject({ method: 'GET', url: '/internal/admin/users?type=guest', headers })
  assert.equal(guests.json().users[0].id, guest.id)
  assert.equal(guests.json().users[0].last_activity, guests.json().users[0].created_at)
  const missing = await app.inject({ method: 'GET', url: '/internal/admin/users', headers: { 'x-admin-token': 'bad' } })
  assert.equal(missing.statusCode, 401)
})

test('管理员可撤销会话和解绑知乎，但编辑与只读无权执行', async t => {
  const app = await setup(t)
  const user = await createUser(app)
  app.db.prepare('INSERT INTO oauth_accounts(user_id,zhihu_uid) VALUES(?,?)').run(user.id,'123456')
  const viewer = await loginAdmin(app, 'viewer')
  const editor = await loginAdmin(app, 'editor')
  for (const headers of [viewer, editor]) {
    assert.equal((await app.inject({ method: 'DELETE', url: `/internal/admin/users/${user.id}/sessions`, headers })).statusCode, 403)
    assert.equal((await app.inject({ method: 'DELETE', url: `/internal/admin/users/${user.id}/zhihu`, headers })).statusCode, 403)
  }
  const admin = await loginAdmin(app)
  const unlink = await app.inject({ method: 'DELETE', url: `/internal/admin/users/${user.id}/zhihu`, headers: admin })
  assert.equal(unlink.statusCode, 200)
  assert.equal(app.db.prepare('SELECT 1 FROM oauth_accounts WHERE user_id=?').get(user.id), undefined)
  assert.equal(app.db.prepare('SELECT 1 FROM sessions WHERE user_id=?').get(user.id), undefined)
  assert.equal(app.db.prepare("SELECT 1 FROM admin_logs WHERE action='user.zhihu_unlink'").get() !== undefined, true)
  assert.equal((await app.inject({ method: 'DELETE', url: `/internal/admin/users/${user.id}/zhihu`, headers: admin })).statusCode, 404)
})

test('删除用户需昵称确认，清理关联数据并匿名化认证审计', async t => {
  const app = await setup(t)
  const admin = await loginAdmin(app)
  const user = await createUser(app, '要删除的用户')
  assert.ok(user.id && user.nickname, '测试用户应已创建')
  app.db.prepare('INSERT INTO auth_audit(subject_kind,subject_id,username,action,ip,created_at) VALUES(?,?,?,?,?,?)').run('user',user.id,user.nickname,'user.login','127.0.0.1',new Date().toISOString())
  assert.equal((await app.inject({ method: 'DELETE', url: `/internal/admin/users/${user.id}`, headers: admin, payload: { confirmation: '错误昵称' } })).statusCode, 400)
  const response = await app.inject({ method: 'DELETE', url: `/internal/admin/users/${user.id}`, headers: admin, payload: { confirmation: user.nickname } })
  assert.equal(response.statusCode, 200)
  assert.equal(app.db.prepare('SELECT 1 FROM users WHERE id=?').get(user.id), undefined)
  const audit = app.db.prepare("SELECT subject_id,username,ip FROM auth_audit WHERE action='user.login'").get()
  assert.deepEqual({ ...audit },{ subject_id:null, username:null, ip:null })
  assert.equal(app.db.prepare("SELECT 1 FROM admin_logs WHERE action='user.delete' AND target_id=?").get(user.id) !== undefined, true)
  assert.equal((await app.inject({ method: 'DELETE', url: `/internal/admin/users/${user.id}`, headers: admin, payload: { confirmation: user.nickname } })).statusCode, 404)
})
