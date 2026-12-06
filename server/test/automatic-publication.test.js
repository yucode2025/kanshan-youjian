import test from 'node:test'
import assert from 'node:assert/strict'
import { createApp } from '../src/app.js'
import { automaticHoldReason } from '../src/auto-publication.js'
import { createJobs } from '../src/jobs.js'
import { openDatabase } from '../src/db.js'
import { topic } from './fixtures.js'

const env = {
  DAILY_TOPICS_ENABLED: '1', DAILY_TOPICS_AUTO_PUBLISH: '1', ZHIHU_STORAGE_AUTHORIZED: '1',
  DAILY_TOPICS_AT: '08:00,12:00,18:00', DAILY_TOPICS_COUNT: '1',
  REVIEW_LLM_ENABLED: '1', REVIEW_LLM_BASE_URL: 'https://review.example/v1', REVIEW_LLM_API_KEY: 'fixture-review-key', REVIEW_LLM_MODEL: 'fixture-checker',
}
const pass = { status: 'pass', summary: '摘录没有明显矛盾。', issues: [] }
const flagged = { status: 'needs_review', summary: '依据不足。', issues: [{ category: 'source_support', severity: 'warning', explanation: '摘录不能支持此概括。', sourceIds: ['S1'] }] }
const reply = (report = pass) => Response.json({ choices: [{ message: { content: JSON.stringify(report) } }] })
const fresh = {
  hook: '两个不同的学习步骤可以供读者比较。', intro: '以下是这两位答主在回答里描述的做法。',
  stances: topic.stances.map((s, i) => ({ ...s, evidence: '参考回答记录的具体经验。', sources: [{ ...s.sources[0], url: `https://www.zhihu.com/question/123/answer/${100 + i}`, excerpt: i ? '第一次学新工具时，我会做一个小项目再看说明。' : '初学时我先看教程目录，了解重点后再实际动手。' }] })),
  suggestions: [],
}
async function setup(t, overrides = {}) {
  let date = new Date('2026-11-29T00:00:00Z')
  const names = ['学习方法：先理解框架还是动手？', '社区图书馆如何服务附近居民？', '新人该如何记录工作问题？']
  const generated = []
  const app = await createApp({
    dbPath: ':memory:', env, adminInitUser: 'topic-operator', adminInitPass: 'fixture-admin-password',
    clock: () => date, zhihuSecret: 'fixture-zhihu-secret',
    zhihuTransport: async () => Response.json({ Code: 0, Data: { Items: names.map(Title => ({ Title })) } }),
    exploreWithZhihu: async ({ question }) => { generated.push(question); return { ...fresh, sources: fresh.stances.flatMap(s => s.sources) } },
    reviewTransport: async () => reply(), ...overrides,
  })
  t.after(() => app.close())
  const guest = (await app.inject({ method: 'POST', url: '/api/auth/guest', payload: {} })).json()
  const login = await app.inject({ method: 'POST', url: '/admin/auth/login', payload: { username: 'topic-operator', password: 'fixture-admin-password' } })
  assert.equal(login.statusCode, 201)
  const staff = { 'X-Admin-Token': login.json().token }
  const today = () => app.inject({ url: '/api/today', headers: { Authorization: `Bearer ${guest.token}` } })
  const latest = () => app.db.prepare("SELECT t.id,t.status,c.status AS outcome,c.reason FROM daily_topic_candidates c JOIN topics t ON t.id=c.topic_id ORDER BY c.slot DESC LIMIT 1").get()
  return { app, names, generated, staff, today, latest, at: value => { date = new Date(value) } }
}

function seedFallback(db) {
  const save = db.prepare("INSERT INTO topics(id,body,status,provenance,updated_at) VALUES(?,?,'published',?,?)")
  save.run('prior-zhihu', JSON.stringify({ ...topic, id: 'prior-zhihu', title: '上一期已发布的知乎话题' }), 'zhihu', '2026-11-28T04:00:00.000Z')
  save.run('new-demo', JSON.stringify({ ...topic, id: 'new-demo', title: '新导入的演示样例' }), 'demo', '2026-11-29T00:00:00.000Z')
}

test('two scheduled windows publish fresh qualifying topics for guests without intervention', async t => {
  const { app, today, generated, names, latest, at, staff } = await setup(t)
  seedFallback(app.db)
  assert.equal((await today()).json().picks[0].id, 'prior-zhihu')
  assert.equal((await today()).headers['cache-control'], 'private, no-store')
  await app.jobs.tick()
  assert.equal(latest().status, 'draft')
  assert.equal((await today()).json().contentDate, '2026-11-28')
  await app.topicReviews.tick()
  assert.equal(latest().outcome, 'published')
  assert.equal((await today()).json().picks[0].title, names[0])
  await app.jobs.tick()
  assert.equal(generated.length, 1)
  at('2026-11-29T04:10:00Z')
  await app.jobs.tick()
  await app.topicReviews.tick()
  assert.deepEqual(generated, names.slice(0, 2))
  const feed = (await today()).json()
  assert.equal(feed.picks[0].title, names[1])
  assert.equal(feed.contentUpdatedAt, '2026-11-29T04:10:00.000Z')
  assert(!feed.picks.some(t => t.id === 'new-demo'))
  assert.equal((await app.inject('/health')).json().dailyTopics.lastAutoPublishedAt, feed.contentUpdatedAt)
  assert.equal((await app.inject({ url: `/internal/topics/${latest().id}`, headers: staff })).json().autoPublication.status, 'published')
})

for (const [reason, transport] of [['MODEL_FLAGGED', () => reply(flagged)], ['MODEL_FAILED', () => new Response('upstream failed', { status: 502 })]]) {
  test(`a ${reason} draft stays hidden and the feed retains its earlier content`, async t => {
    const { app, today, latest } = await setup(t, { reviewTransport: transport })
    seedFallback(app.db)
    await app.jobs.tick()
    await app.topicReviews.tick()
    assert.equal(latest().status, 'draft')
    assert.equal(latest().outcome, 'held')
    assert.equal(latest().reason, reason)
    assert.equal((await today()).json().picks[0].id, 'prior-zhihu')
  })
}

test('search links, repetitions, and sensitive topics fail the deterministic publishing rules', () => {
  const sample = { ...topic, ...fresh, answerCount: 2 }
  assert.equal(automaticHoldReason(JSON.stringify(sample)), null)
  assert.equal(automaticHoldReason(JSON.stringify({ ...sample, title: '这类股票适合投资吗？' })), 'EDITORIAL_CHECK')
  assert.equal(automaticHoldReason(JSON.stringify({ ...sample, stances: topic.stances })), 'INSUFFICIENT_ORIGINAL_ANSWERS')
  const duplicate = { ...sample, stances: sample.stances.map((s, i) => ({ ...s, sources: [{ ...s.sources[0], url: `https://www.zhihu.com/question/${123 + i}/answer/100?utm_source=${i}` }] })) }
  assert.equal(automaticHoldReason(JSON.stringify(duplicate)), 'INSUFFICIENT_ORIGINAL_ANSWERS')
})

test('manual screen-out is respected even if the review is already in flight', async t => {
  let notify, finish
  const started = new Promise(resolve => { notify = resolve })
  const reviewed = new Promise(resolve => { finish = resolve })
  const { app, latest, staff, today } = await setup(t, { reviewTransport: async () => { notify(); return reviewed } })
  await app.jobs.tick()
  const id = latest().id
  const tick = app.topicReviews.tick()
  await started
  try {
    const patch = await app.inject({ method: 'PATCH', url: `/internal/topics/${id}`, headers: staff, payload: { status: 'blocked' } })
    assert.equal(patch.statusCode, 200)
  } finally { finish(reply()); await tick }
  assert.equal(latest().status, 'blocked')
  assert.equal(latest().reason, 'MANUAL_OVERRIDE')
  assert.equal((await today()).json().picks.length, 0)
})

test('reviewed drafts from an old day and drafts generated while disabled cannot go live', async t => {
  const { app, latest, at } = await setup(t)
  await app.jobs.tick()
  at('2026-11-30T00:00:00Z')
  await app.topicReviews.tick()
  assert.equal(latest().reason, 'STALE_BATCH')
  assert.equal(latest().status, 'draft')
  const disabled = await setup(t, { env: { ...env, DAILY_TOPICS_AUTO_PUBLISH: '0' } })
  await disabled.app.jobs.tick()
  await disabled.app.topicReviews.tick()
  assert.equal(disabled.latest().outcome, 'manual')
  assert.equal(disabled.latest().status, 'draft')
})

test('restart catches up only the latest scheduled slot and respects completed slots', async () => {
  const db = openDatabase(':memory:')
  const called = []
  const cfg = { db, daily: { enabled: true, storageAuthorized: true, at: '08:00,12:00,18:00' }, clock: () => new Date('2026-11-29T11:00:00Z'), refresh: ({ scheduledSlot }) => { called.push(scheduledSlot); return { complete: true } } }
  const first = createJobs(cfg), second = createJobs(cfg)
  try {
    await first.tick()
    await first.stop()
    await second.tick()
    assert.deepEqual(called, ['2026-11-29T18:00'])
  } finally { await first.stop(); await second.stop(); db.close() }
})
