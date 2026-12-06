import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createApp } from '../src/app.js'

const admin = { username: 'ops-admin', password: 'operations-test-password' }
const base = '/internal/admin/operations'
const toggles = { storageAuthorized: true, reviewSharingAuthorized: true, reviewEnabled: true, enabled: true, autoPublish: true, at: '18:00,08:00,12:00', count: 1, category: '社会观察' }
const spectrum = { hook: '两种不同练习顺序。', intro: '以下是模拟检索结果中的经验。', suggestions: [], stances: [1, 2].map(i => ({ label: `观点${i}`, claim: '按自己的习惯选择。', evidence: '答主描述了一种做法。', axis: 'mixed', share: 50, sourceIds: [`zs${i}`] })) }
const answer = data => Response.json({ choices: [{ message: { content: JSON.stringify(data) } }] })

function settings(overrides = {}) {
  return { adminInitUser: admin.username, adminInitPass: admin.password, secretKey: 'ae'.repeat(32),
    env: { DAILY_TOPICS_ENABLED: '0', DAILY_TOPICS_AUTO_PUBLISH: '0', REVIEW_LLM_ENABLED: '0', ZHIHU_STORAGE_AUTHORIZED: '0', ZHIHU_ACCESS_SECRET: '', REVIEW_LLM_BASE_URL: '', REVIEW_LLM_API_KEY: '', REVIEW_LLM_MODEL: '', LLM_BASE_URL: '', LLM_API_KEY: '', LLM_MODEL: '' },
    clock: () => new Date('2026-10-10T04:00:00Z'), ...overrides,
  }
}
async function login(app, account = admin) {
  const r = await app.inject({ method: 'POST', url: '/admin/auth/login', payload: account })
  assert.equal(r.statusCode, 201, r.body)
  return { 'x-admin-token': r.json().token }
}
function client(app, headers) {
  return (url, method = 'GET', payload) => app.inject({ url, method, headers, ...(payload !== undefined && { payload }) })
}
async function fill(request, values) {
  for (const [name, value] of Object.entries(values)) assert.equal((await request(`/internal/admin/config/${name}`, 'PUT', { value })).statusCode, 200)
}
const reviewCreds = { REVIEW_LLM_BASE_URL: 'https://review.example/v1', REVIEW_LLM_API_KEY: 'fixture-review', REVIEW_LLM_MODEL: 'review-test' }

test('administrator can configure and activate the pipeline entirely through runtime APIs', async t => {
  const sent = []
  const app = await createApp(settings({ dbPath: ':memory:',
    zhihuTransport: async (url, opts) => {
      assert.equal(opts.headers.Authorization, 'Bearer fixture-zhihu')
      return Response.json({ Code: 0, Data: { Items: url.pathname.endsWith('/hot_list') ? [{ Title: '读书会先看章节还是先讨论？' }] : [1, 2].map(i => ({ ContentText: `我用另外一种组织方法完成读书任务，这里是样本评估 ${i}。`, Author: { Name: '测试作者' }, Url: `https://www.zhihu.com/question/10/answer/${i}` })) } })
    },
    modelTransport: async (_url, opts) => { assert.equal(opts.headers.Authorization, 'Bearer fixture-model'); return answer(spectrum) },
    reviewTransport: async (url, opts) => {
      assert.equal(url, 'https://review.example/v1/chat/completions')
      assert.equal(opts.headers.Authorization, 'Bearer fixture-review')
      sent.push(JSON.parse(JSON.parse(opts.body).messages[1].content))
      return answer({ status: 'pass', summary: '符合结构。', issues: [] })
    },
  }))
  t.after(() => app.close())
  const request = client(app, await login(app))
  assert.equal((await request(base, 'PUT', toggles)).json().error.code, 'OPERATIONS_ZHIHU_REQUIRED')
  await fill(request, { ZHIHU_ACCESS_SECRET: 'fixture-zhihu', LLM_BASE_URL: 'https://model.example/v1', LLM_API_KEY: 'fixture-model', LLM_MODEL: 'writer', ...reviewCreds })
  assert.equal((await request(`${base}/review-check`, 'POST')).statusCode, 200)
  assert.match(sent[0].intro, /虚构/)
  assert.equal((await request(base, 'PUT', { ...toggles, reviewSharingAuthorized: false })).json().error.code, 'OPERATIONS_REVIEW_REQUIRED')
  const saved = await request(base, 'PUT', toggles)
  assert.equal(saved.statusCode, 200, saved.body)
  assert.equal(saved.json().settings.at, '08:00,12:00,18:00')
  assert.equal(saved.json().source, 'admin')
  assert(!saved.body.includes('fixture-review'))
  assert.equal((await app.inject('/health')).json().dailyTopics.autoPublishReady, true)
  await app.jobs.tick()
  await app.topicReviews.tick()
  assert.equal(sent.length, 2)
  assert.equal(app.db.prepare("SELECT count(*) AS n FROM topics WHERE status='published'").get().n, 1)
  assert.equal((await request(base)).json().lastRun.completed_slot, '2026-10-10T12:00')
  assert.equal((await request(base, 'PUT', { ...toggles, scheduleMode: 'interval', intervalMinutes: 4 })).statusCode, 400)
  const interval = await request(base, 'PUT', { ...toggles, scheduleMode: 'interval', intervalMinutes: 20 })
  assert.equal(interval.statusCode, 200, interval.body)
  assert.equal(interval.json().settings.intervalMinutes, 20)
  assert.equal((await app.inject('/health')).json().dailyTopics.scheduleMode, 'interval')
  await app.jobs.tick()
  assert.equal(sent.length, 2) // switching modes does not bypass the running cadence
  const keyRow = app.db.prepare("SELECT sealed FROM app_secrets WHERE slot='review_llm.api_key'").get()
  assert(keyRow && !keyRow.sealed.includes('fixture-review'))
})

test('operator safety: roles, pause, and changing reviewer destination revoke old authorization', async t => {
  let sent = 0
  const app = await createApp(settings({ dbPath: ':memory:', reviewTransport: async () => { sent++; return answer({ status: 'pass', summary: '已核对。', issues: [] }) } }))
  t.after(() => app.close())
  const request = client(app, await login(app))
  const editor = { username: 'ops-editor', password: 'operations-editor-password' }
  assert.equal((await request('/internal/admin/admins', 'POST', { ...editor, role: 'editor' })).statusCode, 200)
  const readonly = client(app, await login(app, editor))
  assert.equal((await readonly(base)).statusCode, 403)
  assert.equal((await readonly(base, 'PUT', toggles)).statusCode, 403)
  assert.equal((await readonly(`${base}/review-check`, 'POST')).statusCode, 403)
  await fill(request, { ZHIHU_ACCESS_SECRET: 'fixture-zhihu', ...reviewCreds })
  assert.equal((await request(base, 'PUT', toggles)).statusCode, 200)
  app.db.prepare("INSERT INTO topics(id, body, status, provenance, updated_at) VALUES('pending-fixture','{}','draft','zhihu',?)").run(new Date().toISOString())
  app.db.prepare("INSERT INTO topic_reviews(topic_id,content_hash,status,updated_at) VALUES('pending-fixture','x','queued',?)").run(new Date().toISOString())
  app.db.prepare("INSERT INTO daily_topic_candidates(topic_id,slot,content_hash,status) VALUES('pending-fixture','2026-10-10T08:00','x','waiting')").run()
  await fill(request, { REVIEW_LLM_BASE_URL: 'https://second.example/v1' })
  const after = (await request(base)).json().settings
  assert.equal(after.reviewSharingAuthorized, false)
  assert.equal(after.reviewEnabled, false)
  assert.equal(after.autoPublish, false)
  assert.equal(app.db.prepare("SELECT error_code FROM topic_reviews WHERE topic_id='pending-fixture'").get().error_code, 'REVIEW_DISABLED')
  assert.equal(app.db.prepare("SELECT status FROM daily_topic_candidates WHERE topic_id='pending-fixture'").get().status, 'held')
  await app.topicReviews.tick()
  assert.equal(sent, 0)
})

test('saved settings and pause survive process restart and override legacy defaults', async t => {
  const dbPath = join(await mkdtemp(join(tmpdir(), 'kanshan-operations-test-')), 'fixture.sqlite')
  const options = settings({ dbPath })
  const app = await createApp(options)
  try {
    const request = client(app, await login(app))
    const off = { ...toggles, storageAuthorized: false, reviewSharingAuthorized: false, reviewEnabled: false, enabled: false, autoPublish: false }
    assert.equal((await request(base, 'PUT', off)).statusCode, 200)
  } finally { await app.close() }
  const restarted = await createApp({ ...options, env: { ...options.env, REVIEW_LLM_ENABLED: '1', DAILY_TOPICS_ENABLED: '1', DAILY_TOPICS_AUTO_PUBLISH: '1' } })
  t.after(() => restarted.close())
  const result = (await client(restarted, await login(restarted))(base)).json()
  assert.equal(result.source, 'admin')
  assert.equal(result.settings.enabled, false)
  assert.equal(result.settings.autoPublish, false)
  assert.equal(result.settings.at, '08:00,12:00,18:00')
  await restarted.jobs.tick()
  assert.equal(restarted.jobs.status().lastRun, null)
})
