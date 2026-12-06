import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createApp } from '../src/app.js'
import { topic } from './fixtures.js'

async function setup(t, options = {}) {
  const app = await createApp({ dbPath: ':memory:', rateLimit: 1000, ...options })
  t.after(() => app.close())
  return app
}
async function guest(app) {
  const r = await app.inject({ method: 'POST', url: '/api/auth/guest', payload: { nickname: '测试用户' } })
  assert.equal(r.statusCode, 201)
  return { authorization: `Bearer ${r.json().token}` }
}
async function publish(app) {
  const { randomUUID, scryptSync } = await import('node:crypto')
  const salt = 'testsalt'
  const passwordHash = salt + ':' + scryptSync('test-pass', salt, 64).toString('hex')
  app.db.prepare('INSERT INTO admins(id,username,password_hash,role,created_at) VALUES(?,?,?,?,?)').run(randomUUID(), 'root', passwordHash, 'admin', new Date().toISOString())
  const login = await app.inject({ method: 'POST', url: '/admin/auth/login', payload: { username: 'root', password: 'test-pass' } })
  const r = await app.inject({ method: 'POST', url: '/internal/topics', headers: { 'x-admin-token': login.json().token }, payload: { topic, reviewed: true, provenance: 'zhihu', storageAuthorized: true, status: 'published' } })
  assert.equal(r.statusCode, 200, r.body)
}

test('changing a stance records the previous label and surfaces it to the next reply', async t => {
  let seen = null
  const app = await setup(t, { answerQuestion: async ({ userMemory }) => { seen = userMemory; return { content: '好的。', citations: [], safety: false } } })
  const headers = await guest(app)
  await publish(app)
  await app.inject({ method: 'POST', url: `/api/topics/${topic.id}/stance`, headers, payload: { stanceId: 'overview', note: '' } })
  const changed = await app.inject({ method: 'POST', url: `/api/topics/${topic.id}/stance`, headers, payload: { stanceId: 'practice', note: '实践后想法变了' } })
  assert.equal(changed.statusCode, 200, changed.body)
  assert.equal(changed.json().record.stanceLabel, topic.stances[1].label)
  assert.equal(changed.json().record.previousStanceLabel, topic.stances[0].label)
  const notes = await app.inject({ url: '/api/notes', headers })
  assert.equal(notes.json().records[0].previousStanceLabel, topic.stances[0].label)
  await app.inject({ method: 'POST', url: `/api/topics/${topic.id}/chat`, headers, payload: { question: '我的想法有变化吗？' } })
  assert.equal(seen.stance.label, topic.stances[1].label)
  assert.equal(seen.stance.previousLabel, topic.stances[0].label)
})

test('repeating the same stance does not add history rows', async t => {
  const app = await setup(t)
  const headers = await guest(app)
  await publish(app)
  await app.inject({ method: 'POST', url: `/api/topics/${topic.id}/stance`, headers, payload: { stanceId: 'overview', note: 'a' } })
  await app.inject({ method: 'POST', url: `/api/topics/${topic.id}/stance`, headers, payload: { stanceId: 'overview', note: 'b' } })
  assert.equal(app.db.prepare('SELECT count(*) AS n FROM stance_history').get().n, 0)
})

test('account deletion removes stance history with the user', async t => {
  const app = await setup(t)
  const headers = await guest(app)
  await publish(app)
  await app.inject({ method: 'POST', url: `/api/topics/${topic.id}/stance`, headers, payload: { stanceId: 'overview', note: '' } })
  await app.inject({ method: 'POST', url: `/api/topics/${topic.id}/stance`, headers, payload: { stanceId: 'practice', note: '' } })
  assert.equal(app.db.prepare('SELECT count(*) AS n FROM stance_history').get().n, 1)
  assert.equal((await app.inject({ method: 'DELETE', url: '/api/me', headers })).statusCode, 200)
  assert.equal(app.db.prepare('SELECT count(*) AS n FROM stance_history').get().n, 0)
})

test('public topic share page serves OG meta with escaped title and hook', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'kanshan-shell-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const shell = join(dir, 'index.html')
  writeFileSync(shell, '<!doctype html><html><head><title>看山有见</title><meta name="description" content="默认" /><meta property="og:title" content="默认" /></head><body><div id="root"></div></body></html>')
  const app = await setup(t, { webIndexPath: shell, origins: 'https://kanshan.example.com' })
  const headers = await guest(app)
  const dangerous = { ...topic, title: '<script>x</script> & "引号"', hook: '钩子' }
  const { randomUUID, scryptSync } = await import('node:crypto')
  app.db.prepare('INSERT INTO admins(id,username,password_hash,role,created_at) VALUES(?,?,?,?,?)').run(randomUUID(), 'root', 'testsalt:' + scryptSync('test-pass', 'testsalt', 64).toString('hex'), 'admin', new Date().toISOString())
  const login = await app.inject({ method: 'POST', url: '/admin/auth/login', payload: { username: 'root', password: 'test-pass' } })
  await app.inject({ method: 'POST', url: '/internal/topics', headers: { 'x-admin-token': login.json().token }, payload: { topic: dangerous, reviewed: true, provenance: 'zhihu', storageAuthorized: true, status: 'published' } })
  const share = (await app.inject({ method: 'POST', url: `/api/topics/${dangerous.id}/share`, headers })).json()
  const page = await app.inject({ url: `/t/${share.id}` })
  assert.equal(page.statusCode, 200)
  assert.match(page.headers['content-type'], /text\/html/)
  assert.ok(!page.body.includes('<script>x</script>'))
  assert.ok(page.body.includes('&lt;script&gt;x&lt;/script&gt; &amp; &quot;引号&quot; · 看山有见'))
  assert.ok(page.body.includes('property="og:url" content="https://kanshan.example.com/t/' + share.id + '"'))
  assert.equal(page.body.match(/<title>/g).length, 1)
  assert.equal(page.body.match(/property="og:title"/g).length, 1)
  assert.ok(page.body.includes('<div id="root"></div>'))
})

test('unknown or revoked topic share returns a friendly noindex 404 without leaking a title', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'kanshan-shell-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const shell = join(dir, 'index.html')
  writeFileSync(shell, '<!doctype html><html><head><title>看山有见</title></head><body><div id="root"></div></body></html>')
  const app = await setup(t, { webIndexPath: shell })
  const page = await app.inject({ url: '/t/not-a-real-share' })
  assert.equal(page.statusCode, 404)
  assert.match(page.headers['content-type'], /text\/html/)
  assert.equal(page.headers['cache-control'], 'no-cache')
  assert.ok(page.body.includes('<title>分享已失效 · 看山有见</title>'))
  assert.ok(page.body.includes('name="robots" content="noindex"'))
  assert.ok(page.body.includes('分享链接不存在或已过期'))
  assert.ok(!page.body.includes('og:'))
  assert.ok(!page.body.includes('twitter:'))
})

test('chat stream announces the answering stage before text and keeps the body intact', async t => {
  const app = await setup(t, { answerQuestion: async () => ({ content: '先明确目标。', citations: [], safety: false }) })
  const headers = await guest(app)
  await publish(app)
  const reply = await app.inject({ method: 'POST', url: `/api/topics/${topic.id}/chat`, headers: { ...headers, accept: 'text/event-stream' }, payload: { question: '怎么学？' } })
  assert.equal(reply.statusCode, 200, reply.body)
  const frames = reply.body.trim().split('\n\n').map(v => JSON.parse(v.slice(6)))
  assert.deepEqual(frames[0], { text: '', done: false, stage: 'answering' })
  assert.equal(frames.filter(f => !f.done).map(f => f.text).join(''), '先明确目标。')
  assert.equal(frames.at(-1).done, true)
})
