import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID, scryptSync } from 'node:crypto'
import { createApp } from '../src/app.js'
import { cleanupGuests, findStaleGuests } from '../src/guest-cleanup.js'
import { auditAuth } from '../src/auth-audit.js'
import { createJobs } from '../src/jobs.js'
import { openDatabase } from '../src/db.js'
import { topic } from './fixtures.js'

const DAY = 86400000
const now = new Date('2026-12-20T04:30:00.000Z')
const past = days => new Date(now.getTime() - days * DAY).toISOString()
const future = days => new Date(now.getTime() + days * DAY).toISOString()

function addUser(db, { guest = 1, createdAt = past(90), sessions = [], username, oauth } = {}) {
  const id = randomUUID()
  db.prepare('INSERT INTO users(id,nickname,guest,created_at) VALUES(?,?,?,?)').run(id, `用户${id.slice(0, 4)}`, guest, createdAt)
  for (const expiresAt of sessions) db.prepare('INSERT INTO sessions(hash,user_id,expires_at) VALUES(?,?,?)').run(randomUUID(), id, expiresAt)
  if (username) db.prepare('INSERT INTO user_credentials(user_id,username,password_hash) VALUES(?,?,?)').run(id, username, 'hash')
  if (oauth) db.prepare('INSERT INTO oauth_accounts(user_id,zhihu_uid) VALUES(?,?)').run(id, oauth)
  return id
}
const count = (db, sql, ...params) => db.prepare(sql).get(...params).n

function memory() {
  const db = openDatabase(':memory:')
  return { db, close: () => db.close() }
}

test('only unreachable, unbound guests are selected; every edge case errs on the side of keeping the record', t => {
  const { db, close } = memory()
  t.after(close)
  const addData = (id, { topicShareExpires, shareExpires } = {}) => {
    if (topicShareExpires) db.prepare('INSERT INTO topic_shares(id,user_id,topic_id,body,created_at,expires_at) VALUES(?,?,?,?,?,?)').run(randomUUID(), id, 't', '{}', past(50), topicShareExpires)
    if (shareExpires) db.prepare('INSERT INTO shares(id,user_id,payload,created_at,expires_at) VALUES(?,?,?,?,?)').run(randomUUID(), id, '{}', past(50), shareExpires)
  }
  const stale = addUser(db, { sessions: [past(40)] })
  const noSession = addUser(db, { sessions: [] })
  const kept = [
    addUser(db, { sessions: [future(30)] }),                                      // 会话仍在有效期内
    addUser(db, { createdAt: past(32), sessions: [past(2)] }),                     // 刚过期，仍在宽限期内
    addUser(db, { guest: 0, sessions: [past(40)] }),                               // 已注册账号
    addUser(db, { sessions: [past(40)], username: 'bound' }),                      // 有账号凭据（即使 guest 标记异常）
    addUser(db, { sessions: [past(40)], oauth: 'uid-1' }),                         // 已绑定知乎
    addUser(db, { sessions: [past(40), future(5)] }),                              // 有一个会话仍有效
  ]
  const keptByShare = [
    addUser(db, { sessions: [past(40)] }),                                         // 仍有未过期的话题分享
    addUser(db, { sessions: [past(40)] }),                                         // 仍有未过期的思考分享卡
    addUser(db, { createdAt: past(3), sessions: [] }),                             // 刚创建且没有会话
  ]
  addData(keptByShare[0], { topicShareExpires: future(10) })
  addData(keptByShare[1], { shareExpires: future(10) })
  const expiredShare = addUser(db, { sessions: [past(40)] })                       // 分享已过期，不再保留
  addData(expiredShare, { topicShareExpires: past(1), shareExpires: past(1) })

  const selected = findStaleGuests(db, { now }).map(row => row.id).sort()
  assert.deepEqual(selected, [stale, noSession, expiredShare].sort())
  for (const id of [...kept, ...keptByShare]) assert.equal(selected.includes(id), false, `不应清理 ${id}`)
})

test('dry run changes nothing; applying removes the guest with all related rows and anonymizes audit trails', t => {
  const { db, close } = memory()
  t.after(close)
  const victim = addUser(db, { sessions: [past(40), past(41)] })
  const survivor = addUser(db, { sessions: [past(1)] })                             // 过期会话会被清掉，账号保留
  const registered = addUser(db, { guest: 0, sessions: [past(1), future(10)], username: 'real' })
  db.prepare("INSERT INTO topics(id,body,status,provenance,updated_at,owner_id,expires_at) VALUES('private-1',?,'published','zhihu',?,?,NULL)").run(JSON.stringify(topic), past(20), victim)
  db.prepare('INSERT INTO reads VALUES(?,?,?)').run(victim, 'private-1', past(20))
  db.prepare('INSERT INTO stances VALUES(?,?,?,?,?,?,?)').run(victim, 'private-1', 'overview', '先看全局', '我的想法', past(20), 'for')
  db.prepare('INSERT INTO messages VALUES(?,?,?,?,?,?,?,?)').run('m1', victim, 'private-1', 'user', '为什么？', '[]', 0, past(20))
  db.prepare('INSERT INTO topic_shares(id,user_id,topic_id,body,created_at,expires_at) VALUES(?,?,?,?,?,?)').run('share-1', victim, 'fixture-topic', '{}', past(50), past(1))
  auditAuth(db, { subjectKind: 'user', subjectId: victim, username: '某人', action: 'user.login', ip: '1.2.3.4', detail: 'x' })
  auditAuth(db, { subjectKind: 'user', subjectId: registered, username: 'real', action: 'user.login' })
  const before = { users: count(db, 'SELECT count(*) AS n FROM users'), sessions: count(db, 'SELECT count(*) AS n FROM sessions') }

  const preview = cleanupGuests(db, { dryRun: true, now })
  assert.equal(preview.guests, 1)
  assert.equal(preview.stances, 1)
  assert.equal(preview.messages, 1)
  assert.equal(preview.expiredSessions, 4)
  assert.equal(count(db, 'SELECT count(*) AS n FROM users'), before.users)
  assert.equal(count(db, 'SELECT count(*) AS n FROM sessions'), before.sessions)

  const result = cleanupGuests(db, { dryRun: false, now })
  assert.equal(result.guests, 1)
  assert.equal(count(db, 'SELECT count(*) AS n FROM users WHERE id=?', victim), 0)
  assert.equal(count(db, 'SELECT count(*) AS n FROM topics WHERE id=?', 'private-1'), 0)
  assert.equal(count(db, 'SELECT count(*) AS n FROM reads'), 0)
  assert.equal(count(db, 'SELECT count(*) AS n FROM stances'), 0)
  assert.equal(count(db, 'SELECT count(*) AS n FROM messages'), 0)
  assert.equal(count(db, 'SELECT count(*) AS n FROM topic_shares'), 0)
  assert.equal(count(db, 'SELECT count(*) AS n FROM users WHERE id=?', survivor), 1)
  // 过期会话行一并清除，未过期会话与账号不受影响。
  assert.equal(count(db, 'SELECT count(*) AS n FROM sessions WHERE user_id=?', survivor), 0)
  assert.equal(count(db, 'SELECT count(*) AS n FROM sessions WHERE user_id=?', registered), 1)
  // sqlite 返回的是无原型对象，转成普通对象后再比较。
  const audit = JSON.parse(JSON.stringify(db.prepare("SELECT subject_id, username, ip, action FROM auth_audit WHERE subject_kind='user' ORDER BY rowid").all()))
  assert.deepEqual(audit, [
    { subject_id: null, username: null, ip: null, action: 'user.login' },
    { subject_id: registered, username: 'real', ip: null, action: 'user.login' },
    { subject_id: null, username: null, ip: null, action: 'guest.cleanup' },
  ])
  assert.equal(JSON.parse(db.prepare("SELECT detail FROM auth_audit WHERE action='guest.cleanup'").get().detail).count, 1)
})

test('daily cleanup runs once per day after its time, retries after failure, persists across restarts and can be disabled', async () => {
  const db = openDatabase(':memory:')
  // 定时任务按北京时间判断；下面的时刻均为 UTC（北京时间 = UTC+8）。
  let date = new Date('2026-12-19T20:29:00Z'), calls = 0, fail = false, received
  const cleanup = { enabled: true, at: '04:30', graceDays: 7, run: async ({ date: at }) => { calls++; received = at; if (fail) { throw Object.assign(new Error('disk full'), { code: 'SQLITE_FULL' }) } return { guests: 0, expiredSessions: 0 } } }
  const base = { db, clock: () => date }
  let worker = createJobs({ ...base, cleanup })
  try {
    await worker.tick(); assert.equal(calls, 0)
    assert.deepEqual(worker.status().guestCleanup, { enabled: true, at: '04:30', graceDays: 7, lastRun: null })
    date = new Date('2026-12-19T20:30:00Z')
    await Promise.all([worker.tick(), worker.tick()]); assert.equal(calls, 1)
    assert.equal(received, date)
    await worker.tick(); assert.equal(calls, 1)
    assert.equal(worker.status().guestCleanup.lastRun.completed_day, '2026-12-20')
    await worker.stop(); worker = createJobs({ ...base, cleanup })
    await worker.tick(); assert.equal(calls, 1)
    date = new Date('2026-12-20T20:30:00Z'); fail = true
    await worker.tick(); assert.equal(calls, 2)
    assert.equal(worker.status().guestCleanup.lastRun.last_error, 'SQLITE_FULL')
    date = new Date('2026-12-20T21:00:00Z'); fail = false
    await worker.tick(); assert.equal(calls, 3)
    assert.equal(worker.status().guestCleanup.lastRun.completed_day, '2026-12-21')
    await worker.stop(); worker = createJobs({ ...base, cleanup: { ...cleanup, enabled: false } })
    date = new Date('2026-12-22T01:00:00Z')
    await worker.tick(); assert.equal(calls, 3)
    assert.equal(worker.status().guestCleanup.enabled, false)
  } finally { await worker.stop(); db.close() }
})

test('admin API: preview needs any admin, applying needs the admin role, and deletes only stale guests', async t => {
  const app = await createApp({ dbPath: ':memory:', rateLimit: 1000, guestCleanup: { enabled: false } })
  t.after(() => app.close())
  const stale = addUser(app.db, { sessions: [past(40)] })
  addUser(app.db, { sessions: [future(10)] })
  const headers = async role => {
    const salt = 'testsalt'
    const passwordHash = `${salt}:${scryptSync('test-pass', salt, 64).toString('hex')}`
    const username = `cleanup-${role}`
    app.db.prepare('INSERT OR IGNORE INTO admins(id,username,password_hash,role,created_at) VALUES(?,?,?,?,?)').run(randomUUID(), username, passwordHash, role, new Date().toISOString())
    const login = await app.inject({ method: 'POST', url: '/admin/auth/login', payload: { username, password: 'test-pass' } })
    assert.equal(login.statusCode, 201, login.body)
    return { 'x-admin-token': login.json().token }
  }
  const url = '/internal/admin/guest-cleanup'
  assert.equal((await app.inject({ method: 'POST', url, payload: {} })).statusCode, 401)
  const viewer = await headers('viewer'), editor = await headers('editor'), admin = await headers('admin')

  const preview = await app.inject({ method: 'POST', url, headers: viewer, payload: {} })
  assert.equal(preview.statusCode, 200, preview.body)
  assert.equal(preview.json().dryRun, true)
  assert.equal(preview.json().guests, 1)
  assert.equal(count(app.db, 'SELECT count(*) AS n FROM users'), 2)
  assert.equal((await app.inject({ method: 'POST', url, headers: viewer, payload: { apply: true } })).statusCode, 403)
  assert.equal((await app.inject({ method: 'POST', url, headers: editor, payload: { apply: true } })).statusCode, 403)
  assert.equal(count(app.db, 'SELECT count(*) AS n FROM users'), 2)

  const applied = await app.inject({ method: 'POST', url, headers: admin, payload: { apply: true } })
  assert.equal(applied.statusCode, 200, applied.body)
  assert.equal(applied.json().guests, 1)
  assert.equal(count(app.db, 'SELECT count(*) AS n FROM users WHERE id=?', stale), 0)
  assert.equal(count(app.db, 'SELECT count(*) AS n FROM users'), 1)
  assert.equal(count(app.db, "SELECT count(*) AS n FROM admin_logs WHERE action='guest.cleanup'"), 1)
  // 非法参数与未登录的访问都被拒绝；健康检查只暴露开关与状态，不含任何用户数据。
  assert.equal((await app.inject({ method: 'POST', url, headers: admin, payload: { apply: 'yes' } })).statusCode, 400)
  const health = (await app.inject('/health')).json()
  assert.deepEqual(JSON.parse(JSON.stringify(health.jobs.guestCleanup)), { enabled: false, at: null, graceDays: 7, lastRun: null })
})
