import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createApp } from '../src/app.js'
import { localDay, refreshDailyTopics } from '../src/daily-topics.js'
import { topic } from './fixtures.js'

const derived = () => ({ ...structuredClone(topic), sources: topic.stances.flatMap(s => s.sources) })
async function setup(t, options = {}) {
  const app = await createApp({ dbPath: ':memory:', rateLimit: 1000, zhihuSecret: '', modelKey: '', modelUrl: '', modelName: '', ...options })
  t.after(() => app.close())
  return app
}
async function guest(app) {
  const session = (await app.inject({ method: 'POST', url: '/api/auth/guest', payload: {} })).json()
  return { id: session.user.id, headers: { authorization: `Bearer ${session.token}` } }
}
const explore = (app, user, question = '相同的问题') => app.inject({ method: 'POST', url: '/api/explore', headers: user.headers, payload: { question } })
const card = (app, user, id) => app.inject({ url: `/api/topics/${id}/card`, headers: user.headers })

test('same question gives each user an isolated topic and independent notes while reusing content', async t => {
  let calls = 0
  const app = await setup(t, { zhihuStorageAuthorized: true, exploreWithZhihu: async () => { calls++; return derived() } })
  const alice = await guest(app), bob = await guest(app)
  const a = await explore(app, alice), b = await explore(app, bob)
  assert.equal(a.statusCode, 200, a.body)
  assert.equal(b.statusCode, 200, b.body)
  const ta = a.json().topic, tb = b.json().topic
  assert.notEqual(ta.id, tb.id)
  assert.equal((await card(app, alice, ta.id)).statusCode, 200)
  assert.equal((await card(app, bob, tb.id)).json().id, tb.id)
  assert.equal((await card(app, bob, ta.id)).statusCode, 404)
  assert.equal((await card(app, alice, tb.id)).statusCode, 404)
  const telemetry = await app.inject({ method: 'POST', url: '/api/events', headers: bob.headers, payload: { name: 'topic_open', topicId: ta.id } })
  assert.equal(telemetry.statusCode, 200)
  const event = app.db.prepare('SELECT topic_id,props FROM events WHERE user_id=?').get(bob.id)
  assert.equal(event.topic_id, null)
  assert.equal(JSON.parse(event.props).topic_missing, true)
  assert.equal(calls, 1)
  assert.equal(b.json().cached, true)
  const note = await app.inject({ method: 'POST', url: `/api/topics/${ta.id}/stance`, headers: alice.headers, payload: { stanceId: 'overview', note: '仅自己可见' } })
  assert.equal(note.statusCode, 200, note.body)
  assert.equal((await app.inject({ url: '/api/notes', headers: bob.headers })).json().records.length, 0)
  assert.equal((await explore(app, alice)).json().topic.id, ta.id)
  assert.equal(app.db.prepare("SELECT count(*) AS n FROM chat_usage WHERE user_id=? AND kind='explore'").get(bob.id).n, 0)
  app.db.prepare('INSERT INTO auth_audit(subject_kind,subject_id,username,action,ip,detail,created_at) VALUES(?,?,?,?,?,?,?)')
    .run('user', alice.id, alice.nickname ?? 'alice', 'user.login', '127.0.0.1', null, new Date().toISOString())
  assert.equal((await app.inject({ method: 'DELETE', url: '/api/me', headers: alice.headers })).statusCode, 200)
  const deletedAudit = app.db.prepare("SELECT subject_id,username,ip FROM auth_audit WHERE action='user.login' AND subject_id IS NULL").get()
  assert.deepEqual({ ...deletedAudit }, { subject_id: null, username: null, ip: null })
  assert.equal((await card(app, bob, tb.id)).statusCode, 200)
})

test('concurrent same-question requests generate once and keep separate ownership', async t => {
  let calls = 0
  const app = await setup(t, { exploreWithZhihu: async () => { calls++; await new Promise(r => setTimeout(r, 30)); return derived() } })
  const alice = await guest(app), bob = await guest(app)
  const replies = await Promise.all([explore(app, alice), explore(app, bob), explore(app, alice)])
  for (const reply of replies) assert.equal(reply.statusCode, 200, reply.body)
  assert.equal(replies[0].json().topic.id, replies[2].json().topic.id)
  assert.notEqual(replies[0].json().topic.id, replies[1].json().topic.id)
  assert.equal(calls, 1)
})

test('legacy explorer links and notes survive, and old cache IDs are rewritten for other users', async t => {
  const app = await setup(t, { zhihuStorageAuthorized: true, exploreWithZhihu: async () => { throw new Error('不应调用上游') } })
  const alice = await guest(app), bob = await guest(app)
  const question = '旧版探索问题'
  const id = `explore-${createHash('sha256').update(question).digest('hex').slice(0, 12)}`
  const body = JSON.stringify({ ...topic, id, title: question, provenance: 'zhihu' })
  const now = new Date().toISOString(), expires = new Date(Date.now() + 86400000).toISOString()
  app.db.prepare("INSERT INTO topics(id,body,status,provenance,updated_at,owner_id,expires_at) VALUES(?,?,'published','zhihu',?,?,?)").run(id, body, now, alice.id, expires)
  app.db.prepare('INSERT INTO explore_cache VALUES(?,?,?,?)').run(question, body, now, expires)
  assert.equal((await explore(app, alice, question)).json().topic.id, id)
  const b = await explore(app, bob, question)
  assert.equal(b.statusCode, 200, b.body)
  assert.notEqual(b.json().topic.id, id)
  assert.equal((await card(app, bob, b.json().topic.id)).json().id, b.json().topic.id)
  assert.equal((await card(app, alice, id)).statusCode, 200)
})

test('Zhida SSE returns validated text, rejects fabricated citations without displaying or persisting them', async t => {
  let answer = '先看结构 [s-overview]'
  const app = await setup(t, { zhihuSecret: 'test', zhihuTransport: async () => Response.json({ choices: [{ message: { content: answer } }] }) })
  const user = await guest(app)
  app.db.prepare("INSERT INTO topics(id,body,status,provenance,updated_at) VALUES(?,?,'published','zhihu',?)").run(topic.id, JSON.stringify(topic), new Date().toISOString())
  const send = () => app.inject({ method: 'POST', url: `/api/topics/${topic.id}/chat`, headers: { ...user.headers, accept: 'text/event-stream' }, payload: { question: '怎么学？' } })
  const success = await send()
  const frames = success.body.trim().split('\n\n').map(v => JSON.parse(v.slice(6)))
  assert.equal(frames.filter(f => !f.done).map(f => f.text).join(''), answer)
  assert.equal(frames.at(-1).citations[0].sourceId, 's-overview')
  answer = '伪造的回答 [fabricated-source]'
  const bad = await send()
  assert.match(bad.body, /MODEL_RESPONSE_FAILED/)
  assert.doesNotMatch(bad.body, /fabricated-source|伪造的回答/)
  assert.equal((await app.inject({ url: `/api/topics/${topic.id}/messages`, headers: user.headers })).json().messages.length, 2)
})

test('quota errors release the chat lock instead of changing subsequent errors to CHAT_BUSY', async t => {
  const app = await setup(t, { chatLimit: 0 })
  const user = await guest(app)
  app.db.prepare("INSERT INTO topics(id,body,status,provenance,updated_at) VALUES(?,?,'published','zhihu',?)").run(topic.id, JSON.stringify(topic), new Date().toISOString())
  for (let i = 0; i < 2; i++) {
    const r = await app.inject({ method: 'POST', url: `/api/topics/${topic.id}/chat`, headers: user.headers, payload: { question: '测试' } })
    assert.equal(r.statusCode, 429)
    assert.equal(r.json().error.code, 'CHAT_QUOTA')
  }
})

test('admin bootstrap supports draft generation, preview, review and repeat refresh without overwriting', async t => {
  let calls = 0
  const app = await setup(t, {
    adminInitUser: 'reviewer', adminInitPass: 'test-password', zhihuSecret: 'test',
    zhihuTransport: async () => Response.json({ Code: 0, Data: { Items: [1, 2, 3].map(i => ({ Title: `真实热榜选题${i}` })) } }),
    exploreWithZhihu: async () => { calls++; return derived() },
  })
  const login = await app.inject({ method: 'POST', url: '/admin/auth/login', payload: { username: 'reviewer', password: 'test-password' } })
  assert.equal(login.statusCode, 201, login.body)
  const headers = { 'x-admin-token': login.json().token }
  const user = await guest(app)
  assert.equal((await app.inject({ method: 'POST', url: '/internal/topics/refresh', headers, remoteAddress: '127.0.0.2', payload: {} })).statusCode, 400)
  const refresh = await app.inject({ method: 'POST', url: '/internal/topics/refresh', headers, payload: { storageAuthorized: true } })
  assert.equal(refresh.statusCode, 200, refresh.body)
  assert.equal(refresh.json().created.length, 3)
  assert.equal((await app.inject({ url: '/api/today', headers: user.headers })).json().picks.length, 0)
  for (const item of refresh.json().created) {
    const preview = await app.inject({ url: `/internal/topics/${item.id}`, headers })
    assert.equal(preview.json().status, 'draft')
    assert.equal(preview.json().topic.stances.length, 2)
    const published = await app.inject({ method: 'PATCH', url: `/internal/topics/${item.id}`, headers, payload: { status: 'published' } })
    assert.equal(published.statusCode, 200, published.body)
  }
  const today = (await app.inject({ url: '/api/today', headers: user.headers })).json()
  assert.equal(today.picks.length, 3)
  assert.equal(today.contentDate, localDay())
  const again = await app.inject({ method: 'POST', url: '/internal/topics/refresh', headers, payload: { storageAuthorized: true } })
  assert.equal(again.statusCode, 200, again.body)
  assert.equal(again.json().skipped.length, 3)
  assert.equal(calls, 3)
  assert.equal((await app.inject({ url: '/api/today', headers: user.headers })).json().picks.length, 3)
  const page = await app.inject('/admin')
  assert.match(page.body, /src="\/admin.js"/)
  assert.doesNotMatch(page.body, /\bon(?:click|submit|change)=/)
  assert.equal((await app.inject('/admin.js')).statusCode, 200)
  assert.equal((await app.inject('/admin.css')).statusCode, 200)
})

test('daily generation keeps successes when one topic fails, retries failed topics, and preserves blocked topics', async t => {
  const app = await setup(t)
  const zhihu = { hot: async () => ({ Items: ['坏题', '正常题', '备用题'].map(Title => ({ Title })) }) }
  const args = { db: app.db, zhihu, date: new Date('2026-11-05T18:00:00Z'), storageAuthorized: true, count: 2 }
  const result = await refreshDailyTopics({ ...args, generate: async ({ question }) => { if (question === '坏题') throw new Error('模型失败'); return derived() } })
  assert.equal(result.date, '2026-11-06')
  assert.equal(result.created.length, 2)
  assert.equal(result.errors.length, 1)
  const blocked = result.created[0].id
  app.db.prepare("UPDATE topics SET status='blocked' WHERE id=?").run(blocked)
  const retry = await refreshDailyTopics({ ...args, generate: async () => derived() })
  assert.equal(retry.created.length, 1)
  assert.equal(app.db.prepare('SELECT status FROM topics WHERE id=?').get(blocked).status, 'blocked')
  assert.equal(retry.skipped[0].status, 'blocked')
})
