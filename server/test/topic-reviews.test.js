import test from 'node:test'
import assert from 'node:assert/strict'
import { createApp } from '../src/app.js'
import { requestTopicReview, reviewEndpoint } from '../src/review-model.js'
import { topic } from './fixtures.js'

const config = { REVIEW_LLM_ENABLED: '1', REVIEW_LLM_BASE_URL: 'https://review.example/v1', REVIEW_LLM_API_KEY: 'fixture-review-secret', REVIEW_LLM_MODEL: 'reviewer-test' }
const reply = (result) => Response.json({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(result) } }] })
const pass = { status: 'pass', summary: '提供的摘录未见明显矛盾。', issues: [] }
const score = { status: 'needs_review', summary: '建议比较两种原文。', issues: [{ category: 'source_support', severity: 'warning', explanation: '摘录不足以说明普遍结论。', sourceIds: ['S1'] }] }
const zhihuTransport = () => Promise.resolve(Response.json({ Code: 0, Data: { Items: [{ Title: '一道用于自动审核的模拟热榜问题' }] } }))
const generate = ({ question }) => ({ ...topic, title: question, sources: topic.stances.flatMap(t => t.sources) })

async function withApp(t, options = {}) {
  const app = await createApp({ dbPath: ':memory:', adminInitUser: 'review-admin', adminInitPass: 'test-password-review', zhihuSecret: 'fictional-zhihu-key', zhihuTransport, exploreWithZhihu: generate, env: config, rateLimit: 1000, ...options })
  t.after(() => app.close())
  const login = async (username, password) => {
    const response = await app.inject({ method: 'POST', url: '/admin/auth/login', payload: { username, password } })
    assert.equal(response.statusCode, 201)
    return { 'X-Admin-Token': response.json().token }
  }
  const headers = await login('review-admin', 'test-password-review')
  const request = (url, method = 'GET', payload, auth = headers) => app.inject({ url, method, headers: auth, ...(payload === undefined ? {} : { payload }) })
  return { app, request, login }
}
const createDraft = (request, item = topic) => request('/internal/topics', 'POST', { topic: item, reviewed: true, provenance: 'zhihu', storageAuthorized: true, status: 'draft' })

test('review client uses its own credentials, minimizes source fields and maps known aliases', async () => {
  let called = false
  const result = await requestTopicReview({ topic, modelUrl: config.REVIEW_LLM_BASE_URL, modelKey: config.REVIEW_LLM_API_KEY, modelName: config.REVIEW_LLM_MODEL,
    transport: async (url, options) => {
      called = true
      assert.equal(url, 'https://review.example/v1/chat/completions')
      assert.equal(options.headers.Authorization, 'Bearer fixture-review-secret')
      assert.equal(options.redirect, 'error')
      const { model, messages } = JSON.parse(options.body)
      assert.equal(model, 'reviewer-test')
      assert.match(messages[0].content, /不可信/)
      const data = JSON.parse(messages[1].content)
      assert.deepEqual(data.sources[0], { id: 'S1', excerpt: topic.stances[0].sources[0].excerpt })
      assert(!options.body.includes('https://www.zhihu.com'))
      assert(!options.body.includes('演示作者'))
      return reply(score)
    } })
  assert(called)
  assert.deepEqual(result.issues[0].sourceIds, [topic.stances[0].sources[0].id])
})

test('rejects unknown source aliases, malformed verdicts, and unsafe base URLs', async () => {
  assert.equal(reviewEndpoint('https://review.example/v1/chat/completions/'), 'https://review.example/v1/chat/completions')
  assert.equal(reviewEndpoint('http://127.0.0.1:3010/v1'), 'http://127.0.0.1:3010/v1/chat/completions')
  for (const url of ['http://127.0.0.1/v1', 'https://user:secret@review.example', 'https://review.example/?token=secret', 'file:///local']) assert.equal(reviewEndpoint(url, { production: true }), null)
  for (const report of [{ ...score, issues: [{ ...score.issues[0], sourceIds: ['S99'] }] }, { ...score, status: 'pass' }, { ...score, issues: [] }]) {
    await assert.rejects(requestTopicReview({ topic, modelUrl: config.REVIEW_LLM_BASE_URL, modelKey: config.REVIEW_LLM_API_KEY, modelName: config.REVIEW_LLM_MODEL, transport: async () => reply(report) }), { code: 'REVIEW_INVALID_RESULT' })
  }
})

test('hot drafts and scheduled drafts share a review queue; reports never publish or go public', async t => {
  let calls = 0
  const { app, request } = await withApp(t, { reviewTransport: async () => { calls++; return reply(score) }, daily: { enabled: true, storageAuthorized: true, count: 1, at: '00:00' }, clock: () => new Date('2020-01-15T14:00:00Z') })
  const generated = await request('/internal/topics/refresh', 'POST', { storageAuthorized: true, count: 1 })
  assert.equal(generated.statusCode, 200)
  const id = generated.json().created[0].id
  assert.equal(generated.json().created[0].reviewStatus, 'queued')
  assert.equal(calls, 0)
  assert.equal((await request(`/internal/topics/${id}/review`, 'POST')).statusCode, 202)
  await Promise.all([app.topicReviews.tick(), app.topicReviews.tick()])
  assert.equal(calls, 1)
  const detail = (await request(`/internal/topics/${id}`)).json()
  assert.equal(detail.status, 'draft')
  assert.equal(detail.review.status, 'needs_review')
  assert.equal(detail.review.model, 'reviewer-test')
  assert.equal((await request('/internal/admin/topics')).json().topics[0].review_status, 'needs_review')
  await app.jobs.tick()
  assert.equal(app.db.prepare('SELECT COUNT(*) AS n FROM topic_reviews WHERE status=?').get('queued').n, 1)
  await app.topicReviews.tick()
  assert.equal(calls, 2)
  assert.equal((await request(`/internal/topics/${id}`, 'PATCH', { status: 'published' })).statusCode, 200)
  const guest = (await app.inject({ method: 'POST', url: '/api/auth/guest', payload: {} })).json()
  const publicTopic = await app.inject({ url: `/api/topics/${id}/card`, headers: { Authorization: `Bearer ${guest.token}` } })
  assert.equal(publicTopic.statusCode, 200)
  assert(!publicTopic.body.includes(score.summary))
  assert.equal((await request(`/internal/topics/${id}/review`, 'POST')).statusCode, 409)
})

test('failed reviews can be retried, editing invalidates reports, and read-only users cannot queue', async t => {
  let calls = 0
  const { app, request, login } = await withApp(t, { reviewTransport: async () => ++calls === 1 ? new Response('internal upstream detail', { status: 503 }) : reply(pass) })
  const { id } = (await createDraft(request)).json()
  const path = `/internal/topics/${id}`
  assert.equal((await request('/internal/admin/admins', 'POST', { username: 'review-reader', password: 'test-password-reader', role: 'viewer' })).statusCode, 200)
  const viewer = await login('review-reader', 'test-password-reader')
  assert.equal((await request(`${path}/review`, 'POST', undefined, viewer)).statusCode, 403)
  assert.equal((await request(`${path}/review`, 'POST')).statusCode, 202)
  await app.topicReviews.tick()
  const failed = (await request(path)).json()
  assert.equal(failed.review.status, 'failed')
  assert.equal(failed.review.error, 'REVIEW_UPSTREAM')
  assert(!JSON.stringify(failed).includes('internal upstream detail'))
  await app.topicReviews.tick()
  assert.equal(calls, 1)
  assert.equal((await request(`${path}/review`, 'POST')).statusCode, 202)
  await app.topicReviews.tick()
  assert.equal((await request(path)).json().review.status, 'pass')
  assert.equal((await createDraft(request, { ...topic, hook: '新的版本，不再匹配审核。' })).statusCode, 200)
  assert.equal((await request(path)).json().review, null)
})

test('review is opt-in and config responses never expose the review key', async t => {
  let calls = 0
  const { app, request } = await withApp(t, { env: { ...config, REVIEW_LLM_ENABLED: '0' }, reviewTransport: async () => { calls++; return reply(pass) } })
  const { id } = (await createDraft(request)).json()
  assert.equal((await request(`/internal/topics/${id}/review`, 'POST')).statusCode, 503)
  assert.deepEqual((await app.inject('/health')).json().reviewModel, { enabled: false, configured: true })
  await app.topicReviews.tick()
  assert.equal(calls, 0)
  const configured = await request('/internal/admin/config')
  assert(configured.json().items.some(x => x.name === 'REVIEW_LLM_API_KEY' && x.secret))
  assert(!configured.body.includes(config.REVIEW_LLM_API_KEY))
})

test('demo and private drafts cannot be submitted even with a configured reviewer', async t => {
  let calls = 0
  const { app, request } = await withApp(t, { reviewTransport: async () => { calls++; return reply(pass) } })
  const demo = await request('/internal/topics', 'POST', { topic, reviewed: true, provenance: 'demo', status: 'draft' })
  assert.equal(demo.statusCode, 200)
  assert.equal((await request(`/internal/topics/${topic.id}/review`, 'POST')).statusCode, 409)
  const guest = (await app.inject({ method: 'POST', url: '/api/auth/guest', payload: {} })).json().user.id
  app.db.prepare("INSERT INTO topics(id,body,status,provenance,updated_at,owner_id) VALUES(?,?,'draft','zhihu',?,?)")
    .run('private-fixture', JSON.stringify({ ...topic, id: 'private-fixture' }), new Date().toISOString(), guest)
  assert.equal((await request('/internal/topics/private-fixture/review', 'POST')).statusCode, 404)
  await app.topicReviews.tick()
  assert.equal(calls, 0)
})
