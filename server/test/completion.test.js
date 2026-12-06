import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createApp } from '../src/app.js'
import { createJobs } from '../src/jobs.js'
import { openDatabase } from '../src/db.js'
import { exploreQuestion } from '../src/model.js'
import { topic } from './fixtures.js'

const credentials = { username: 'reader_one', password: 'a-long-test-password' }
const oauth = { appId: 'test-app', appKey: 'private-app-key', redirectUri: 'http://127.0.0.1:5173/login/zhihu' }
async function setup(t, options = {}) {
  const app = await createApp({ dbPath: ':memory:', rateLimit: 1000, ...options })
  t.after(() => app.close())
  return app
}
const bearer = result => ({ authorization: `Bearer ${result.token}` })
async function guest(app) {
  return (await app.inject({ method: 'POST', url: '/api/auth/guest', payload: {} })).json()
}
async function register(app, headers) {
  const response = await app.inject({ method: 'POST', url: '/api/auth/register', payload: credentials, headers })
  assert.equal(response.statusCode, 201, response.body)
  return response.json()
}
function seed(app) {
  app.db.prepare("INSERT INTO topics(id,body,status,provenance,updated_at) VALUES(?,?,'published','zhihu',?)").run(topic.id, JSON.stringify(topic), new Date().toISOString())
}
async function begin(app, headers, payload) {
  const response = await app.inject({ method: headers ? 'POST' : 'GET', url: headers ? '/api/auth/zhihu/link' : '/api/auth/zhihu/login', headers, ...(headers ? { payload: payload ?? {} } : {}) })
  assert.equal(response.statusCode, 200, response.body)
  return { state: new URL(response.json().url).searchParams.get('state'), cookie: response.headers['set-cookie'].split(';')[0], url: response.json().url }
}
const callback = (app, flow, headers = {}) => app.inject({ method: 'POST', url: '/api/auth/zhihu/callback', headers: { cookie: flow.cookie, ...headers }, payload: { code: 'once-code', state: flow.state } })
function oauthTransport(uid = '969570047710216200') {
  return async (url, init) => {
    if (url.endsWith('/access_token')) {
      const form = new URLSearchParams(init.body)
      assert.equal(form.get('app_key'), oauth.appKey)
      assert.equal(form.get('redirect_uri'), oauth.redirectUri)
      assert.equal(form.get('code'), 'once-code')
      return Response.json({ code: 20000, access_token: 'never-persist-this-token' })
    }
    assert.equal(url, 'https://openapi.zhihu.com/user')
    assert.equal(init.headers.Authorization, 'Bearer never-persist-this-token')
    return new Response(`{"uid":${uid},"fullname":"知乎测试用户","code":20000}`)
  }
}

test('register promotes guest in place, preserves notes and interests, and password login restores them on another device', async t => {
  const app = await setup(t)
  seed(app)
  const original = await guest(app), headers = bearer(original)
  await app.inject({ method: 'POST', url: '/api/interests', headers, payload: { interests: ['科技 AI', '职场成长'] } })
  await app.inject({ method: 'POST', url: `/api/topics/${topic.id}/stance`, headers, payload: { stanceId: 'overview', note: '保留游客笔记' } })
  const account = await register(app, headers)
  assert.equal(account.user.id, original.user.id)
  assert.equal(account.user.guest, false)
  assert.equal(account.user.username, credentials.username)
  assert.equal(account.user.nickname, credentials.username)
  assert.equal((await app.inject({ url: '/api/me', headers })).statusCode, 401)
  const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { ...credentials, username: 'READER_ONE' } })
  assert.equal(login.statusCode, 200)
  assert.equal(login.json().user.id, original.user.id)
  assert.deepEqual(login.json().user.interests, ['科技 AI', '职场成长'])
  const notes = await app.inject({ url: '/api/notes', headers: bearer(login.json()) })
  assert.equal(notes.json().records[0].note, '保留游客笔记')
  const saved = app.db.prepare('SELECT password_hash FROM user_credentials').get().password_hash
  assert.ok(!saved.includes(credentials.password))
  assert.equal(saved.split(':').length, 2)
})

test('guest promotion replaces only the placeholder nickname, preserving a custom one', async t => {
  const app = await setup(t)
  const original = await guest(app)
  app.db.prepare('UPDATE users SET nickname=? WHERE id=?').run('自己的昵称', original.user.id)
  const account = await register(app, bearer(original))
  assert.equal(account.user.nickname, '自己的昵称')
})

test('account validation, duplicate registration, wrong password and password rotation do not lose data', async t => {
  const app = await setup(t)
  assert.equal((await app.inject({ method: 'POST', url: '/api/auth/register', payload: { ...credentials, password: 'short' } })).statusCode, 400)
  const account = await register(app)
  assert.equal((await app.inject({ method: 'POST', url: '/api/auth/register', payload: credentials })).statusCode, 409)
  const incorrect = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { ...credentials, password: 'incorrect-password' } })
  const missing = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { ...credentials, username: 'missing_user' } })
  assert.equal(incorrect.statusCode, 401)
  assert.deepEqual(incorrect.json(), missing.json())
  const updated = await app.inject({ method: 'POST', url: '/api/auth/password', headers: bearer(account), payload: { currentPassword: credentials.password, password: 'another-new-long-password' } })
  assert.equal(updated.statusCode, 200, updated.body)
  assert.equal((await app.inject({ url: '/api/me', headers: bearer(account) })).statusCode, 401)
  assert.equal((await app.inject({ url: '/api/me', headers: bearer(updated.json()) })).statusCode, 200)
  assert.equal((await app.inject({ method: 'POST', url: '/api/auth/login', payload: credentials })).statusCode, 401)
  await app.inject({ method: 'DELETE', url: '/api/me', headers: bearer(updated.json()) })
  assert.equal(app.db.prepare('SELECT count(*) AS n FROM user_credentials').get().n, 0)
})

test('registered account credentials survive restarting the app', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'kanshan-account-'))
  let app
  try {
    const path = join(directory, 'test.sqlite')
    app = await createApp({ dbPath: path })
    const account = await register(app)
    await app.close(); app = await createApp({ dbPath: path })
    const response = await app.inject({ method: 'POST', url: '/api/auth/login', payload: credentials })
    assert.equal(response.statusCode, 200)
    assert.equal(response.json().user.id, account.user.id)
  } finally { await app?.close(); rmSync(directory, { recursive: true, force: true }) }
})

test('Zhihu OAuth binds cookie and one-time state, preserves int64 uid exactly, and reuses the same user', async t => {
  const app = await setup(t, { oauth, oauthTransport: oauthTransport() })
  const flow = await begin(app)
  assert.ok(!flow.url.includes(oauth.appKey))
  assert.ok(!JSON.stringify(app.db.prepare('SELECT * FROM oauth_states').get()).includes(flow.state))
  const mismatch = await callback(app, { ...flow, cookie: 'kanshan_oauth=wrong' })
  assert.equal(mismatch.statusCode, 400)
  const response = await callback(app, flow)
  assert.equal(response.statusCode, 200, response.body)
  assert.equal(response.json().user.zhihuLinked, true)
  assert.equal(app.db.prepare('SELECT zhihu_uid FROM oauth_accounts').get().zhihu_uid, '969570047710216200')
  assert.equal((await callback(app, flow)).statusCode, 400)
  const again = await callback(app, await begin(app))
  assert.equal(again.json().user.id, response.json().user.id)
  assert.equal(app.db.prepare('SELECT count(*) AS n FROM users').get().n, 1)
  assert.ok(!JSON.stringify(app.db.prepare('SELECT * FROM oauth_accounts').get()).includes('never-persist'))
})

test('OAuth rejects missing, expired, conflicted and unsafe callback configurations', async t => {
  const app = await setup(t, { oauth, oauthTransport: oauthTransport() })
  const flow = await begin(app)
  const noState = await app.inject({ method: 'POST', url: '/api/auth/zhihu/callback', headers: { cookie: flow.cookie }, payload: { code: 'once-code' } })
  assert.equal(noState.statusCode, 400)
  app.db.prepare("UPDATE oauth_states SET expires_at='2000-01-01'").run()
  assert.equal((await callback(app, flow)).statusCode, 400)
  const unsafe = await setup(t, { oauth: { ...oauth, redirectUri: 'https://evil.example/login/zhihu' } })
  assert.equal((await unsafe.inject('/api/auth/zhihu/login')).statusCode, 503)
  const malformed = await setup(t, { oauth, oauthTransport: async () => Response.json({ code: 400, access_token: 'bad' }) })
  assert.equal((await callback(malformed, await begin(malformed))).statusCode, 502)
})

test('OAuth linking verifies password/session, preserves guest notes and forbids stealing a bound identity', async t => {
  const app = await setup(t, { oauth, oauthTransport: oauthTransport() })
  seed(app)
  const original = await guest(app), headers = bearer(original)
  await app.inject({ method: 'POST', url: `/api/topics/${topic.id}/stance`, headers, payload: { stanceId: 'practice', note: '绑定前的记录' } })
  const linked = await callback(app, await begin(app, headers), headers)
  assert.equal(linked.statusCode, 200, linked.body)
  assert.equal(linked.json().user.id, original.user.id)
  assert.equal((await app.inject({ url: '/api/notes', headers: bearer(linked.json()) })).json().records[0].note, '绑定前的记录')
  const another = await register(app)
  const otherHeaders = bearer(another)
  assert.equal((await app.inject({ method: 'POST', url: '/api/auth/zhihu/link', headers: otherHeaders, payload: { currentPassword: 'wrong' } })).statusCode, 401)
  const attempt = await begin(app, otherHeaders, { currentPassword: credentials.password })
  assert.equal((await callback(app, attempt, otherHeaders)).statusCode, 409)
  const loggedOutFlow = await begin(app, otherHeaders, { currentPassword: credentials.password })
  await app.inject({ method: 'POST', url: '/api/auth/logout', headers: otherHeaders, payload: {} })
  assert.equal((await callback(app, loggedOutFlow, otherHeaders)).statusCode, 400)
})

test('settings only carry voice: retired reminder fields are rejected and never echoed', async t => {
  const app = await setup(t)
  const headers = bearer(await guest(app))
  assert.equal((await app.inject({ method: 'GET', url: '/api/push/config', headers })).statusCode, 404)
  assert.deepEqual((await app.inject({ url: '/api/me', headers })).json().user.settings, { voice: false })
  for (const payload of [{ reminder: true }, { reminderTime: '10:00' }, { timeZone: 'Asia/Singapore' }, { voice: 'yes' }]) {
    assert.equal((await app.inject({ method: 'PATCH', url: '/api/settings', headers, payload })).statusCode, 400)
  }
  assert.deepEqual((await app.inject({ method: 'PATCH', url: '/api/settings', headers, payload: { voice: true } })).json(), { settings: { voice: true } })
  // 老库里残留的提醒字段：读的时候不输出，下次保存时顺手清掉。
  const { id } = (await app.inject({ url: '/api/me', headers })).json().user
  app.db.prepare('UPDATE users SET settings=? WHERE id=?').run('{"reminder":true,"reminderTime":"20:00","timeZone":"Asia/Shanghai","voice":false}', id)
  assert.deepEqual((await app.inject({ url: '/api/me', headers })).json().user.settings, { voice: false })
  await app.inject({ method: 'PATCH', url: '/api/settings', headers, payload: { voice: true } })
  assert.deepEqual(JSON.parse(app.db.prepare('SELECT settings FROM users WHERE id=?').get(id).settings), { voice: true })
})

test('daily scheduler catches up, persists completion across restarts, retries incomplete generation and requires storage authorization', async () => {
  const db = openDatabase(':memory:')
  let date = new Date('2026-11-06T00:00:00Z'), calls = 0, complete = false
  const config = { db, daily: { enabled: true, storageAuthorized: true, at: '08:00' }, clock: () => date, refresh: async () => { calls++; return { created: complete ? [1, 2, 3] : [1], skipped: [] } } }
  let worker = createJobs(config)
  try {
    await worker.tick(); assert.equal(calls, 1)
    await worker.tick(); assert.equal(calls, 1)
    date = new Date('2026-11-06T00:16:00Z'); complete = true
    await worker.tick(); assert.equal(calls, 2)
    await worker.stop(); worker = createJobs(config)
    await worker.tick(); assert.equal(calls, 2)
    assert.equal(worker.status().lastRun.completed_day, '2026-11-06')
    date = new Date('2026-11-07T03:00:00Z')
    await worker.tick(); assert.equal(calls, 3)
    await worker.stop(); worker = createJobs({ ...config, daily: { enabled: true, storageAuthorized: false } })
    date = new Date('2026-11-08T03:00:00Z')
    await worker.tick(); assert.equal(calls, 3)
  } finally { await worker.stop(); db.close() }
})

const sources = [1, 2].map(i => ({ id: `zs${i}`, author: '来源作者', votes: 0, excerpt: '真实检索摘要', url: `https://www.zhihu.com/answer/${i}` }))
function spectrum(sourceId = 'zs1') {
  return { hook: '先看不同角度', intro: '仅归纳检索样本', stances: [
    { label: '全局', claim: '先建立框架', evidence: '来源摘要', share: 50, axis: 'for', sourceIds: [sourceId] },
    { label: '实践', claim: '先实践', evidence: '来源摘要', share: 50, axis: 'against', sourceIds: ['zs2'] },
  ], suggestions: ['如何选择？'] }
}
test('custom LLM generates exploration and daily drafts using real search, without calling Zhida; fabricated references are rejected', async t => {
  let llmCalls = 0, fabricated = false
  const app = await setup(t, {
    zhihuSecret: 'search-secret', modelUrl: 'https://model.example/v1', modelKey: 'model-key', modelName: 'test-model', zhihuStorageAuthorized: true,
    adminInitUser: 'operator', adminInitPass: 'test-operator-password',
    zhihuTransport: async url => {
      assert.notEqual(url.pathname, '/v1/chat/completions')
      if (url.pathname.endsWith('/hot_list')) return Response.json({ Code: 0, Data: { Items: [{ Title: '今天的热榜问题' }] } })
      return Response.json({ Code: 0, Data: { Items: sources.map(s => ({ AuthorName: s.author, ContentText: s.excerpt, Url: s.url })) } })
    },
    modelTransport: async (url, init) => {
      llmCalls++
      assert.equal(url, 'https://model.example/v1/chat/completions')
      assert.equal(init.headers.Authorization, 'Bearer model-key')
      assert.equal(JSON.parse(init.body).model, 'test-model')
      return Response.json({ choices: [{ message: { content: JSON.stringify(spectrum(fabricated ? 'invented-source' : 'zs1')) } }] })
    },
  })
  const headers = bearer(await guest(app))
  const response = await app.inject({ method: 'POST', url: '/api/explore', headers, payload: { question: '如何学习新领域？' } })
  assert.equal(response.statusCode, 200, response.body)
  assert.equal(response.json().topic.stances[0].sources[0].id, 'zs1')
  const login = await app.inject({ method: 'POST', url: '/admin/auth/login', payload: { username: 'operator', password: 'test-operator-password' } })
  const refresh = await app.inject({ method: 'POST', url: '/internal/topics/refresh', headers: { 'x-admin-token': login.json().token }, payload: { count: 1, storageAuthorized: true } })
  assert.equal(refresh.statusCode, 200, refresh.body)
  assert.equal(refresh.json().created.length, 1)
  assert.equal(refresh.json().created[0].status, 'draft')
  assert.equal(llmCalls, 2)
  fabricated = true
  const rejected = await app.inject({ method: 'POST', url: '/api/explore', headers, payload: { question: '另一个新问题' } })
  assert.equal(rejected.statusCode, 502)
  assert.equal(app.db.prepare('SELECT count(*) AS n FROM explore_cache').get().n, 1)
})

test('explore crisis input bypasses search, generation and quota', async t => {
  let calls = 0
  const app = await setup(t, { exploreWithZhihu: async () => { calls++; return { stances: [] } } })
  const headers = bearer(await guest(app))
  const response = await app.inject({ method: 'POST', url: '/api/explore', headers, payload: { question: '活着没意思' } })
  assert.equal(response.statusCode, 200, response.body)
  assert.equal(response.json().crisis, true)
  assert.match(response.json().content, /12356/)
  assert.equal(calls, 0)
  assert.equal(app.db.prepare("SELECT count(*) AS n FROM chat_usage WHERE kind='explore'").get().n, 0)
})

test('explore global cache is skipped without Zhihu storage authorization', async t => {
  let calls = 0
  const source = { id: 'zs1', author: '测试作者', votes: 1, excerpt: '测试摘要', url: 'https://www.zhihu.com/q/1' }
  const app = await setup(t, { zhihuStorageAuthorized: false, exploreWithZhihu: async () => { calls++; return { hook: '测试', intro: '测试', suggestions: [], sources: [source], stances: [{ id: 'a', label: '观点', claim: '主张', evidence: '依据', share: 100, axis: 'mixed', sources: [source] }] } } })
  const headers = bearer(await guest(app))
  const response = await app.inject({ method: 'POST', url: '/api/explore', headers, payload: { question: '未授权缓存' } })
  assert.equal(response.statusCode, 200, response.body)
  assert.equal(calls, 1)
  assert.equal(app.db.prepare('SELECT count(*) AS n FROM explore_cache').get().n, 0)
})

test('explore upstream failure refunds quota', async t => {
  const app = await setup(t, { exploreWithZhihu: async () => { throw new Error('explore failed') } })
  const headers = bearer(await guest(app))
  const response = await app.inject({ method: 'POST', url: '/api/explore', headers, payload: { question: '会失败' } })
  assert.equal(response.statusCode, 500)
  assert.equal(app.db.prepare("SELECT count FROM chat_usage WHERE kind='explore'").get().count, 0)
})

test('unconfigured custom model still uses Zhida; upstream failure stays an error', async () => {
  let calls = 0
  const zhihu = { searchSources: async () => sources, answer: async () => { calls++; return { choices: [{ message: { content: JSON.stringify(spectrum()) } }] } } }
  assert.equal((await exploreQuestion({ question: '测试', zhihu })).stances.length, 2)
  assert.equal(calls, 1)
  await assert.rejects(exploreQuestion({ question: '测试', zhihu, config: { modelUrl: 'https://model.example/v1', modelName: 'model', modelKey: 'key', modelTransport: async () => new Response('', { status: 500 }) } }), { code: 'MODEL_RESPONSE_FAILED' })
})

test('explore retries a timed-out model request using the remaining deadline and one quota', async t => {
  const firstAttempt = new AbortController()
  const timeout = AbortSignal.timeout.bind(AbortSignal)
  t.mock.method(AbortSignal, 'timeout', ms => ms === 50000 ? firstAttempt.signal : timeout(ms))
  let modelCalls = 0
  let searches = 0
  const app = await setup(t, {
    exploreWithZhihu: ({ question }) => exploreQuestion({
      question,
      zhihu: { searchSources: async () => { searches++; return sources } },
      config: {
        modelUrl: 'https://model.example/v1', modelName: 'model', modelKey: 'key',
        modelTransport: async (_, { signal }) => {
          if (++modelCalls === 1) firstAttempt.abort(new DOMException('The operation timed out', 'TimeoutError'))
          signal.throwIfAborted()
          return Response.json({ choices: [{ message: { content: JSON.stringify(spectrum()) } }] })
        },
      },
    }),
  })
  const headers = bearer(await guest(app))
  const response = await app.inject({ method: 'POST', url: '/api/explore', headers, payload: { question: '测试模型超时后恢复' } })
  assert.equal(response.statusCode, 200, response.body)
  assert.equal(modelCalls, 2)
  assert.equal(searches, 1)
  assert.equal(app.db.prepare("SELECT count FROM chat_usage WHERE kind='explore'").get().count, 1)
  assert.equal(app.db.prepare('SELECT count(*) AS count FROM topics WHERE owner_id IS NOT NULL').get().count, 1)
})

test('explore returns a gateway timeout and refunds quota after both attempts time out', async t => {
  let modelCalls = 0
  const app = await setup(t, {
    exploreWithZhihu: ({ question }) => exploreQuestion({
      question,
      zhihu: { searchSources: async () => sources },
      config: {
        modelUrl: 'https://model.example/v1', modelName: 'model', modelKey: 'key',
        modelTransport: async () => { modelCalls++; throw new DOMException('The operation timed out', 'TimeoutError') },
      },
    }),
  })
  const headers = bearer(await guest(app))
  const response = await app.inject({ method: 'POST', url: '/api/explore', headers, payload: { question: '测试模型超时' } })
  assert.equal(response.statusCode, 504)
  assert.equal(response.json().error.code, 'MODEL_TIMEOUT')
  assert.equal(modelCalls, 2)
  assert.equal(app.db.prepare("SELECT count FROM chat_usage WHERE kind='explore'").get().count, 0)
  assert.equal(app.db.prepare('SELECT count(*) AS count FROM topics WHERE owner_id IS NOT NULL').get().count, 0)
})

test('explore respects caller cancellation instead of starting another model request', async () => {
  const controller = new AbortController()
  let modelCalls = 0
  await assert.rejects(exploreQuestion({
    question: '测试取消探索', signal: controller.signal,
    zhihu: { searchSources: async () => sources },
    config: {
      modelUrl: 'https://model.example/v1', modelName: 'model', modelKey: 'key',
      modelTransport: async () => {
        modelCalls++
        controller.abort()
        return new Response('', { status: 504 })
      },
    },
  }), { name: 'AbortError' })
  assert.equal(modelCalls, 1)
})

test('explore accepts a viewpoint label within the topic schema limit', async () => {
  const answer = spectrum()
  answer.stances[0].label = '模型的训练数据与制作流程都会影响生成角色的外观'
  const config = {
    modelUrl: 'https://model.example/v1', modelName: 'model', modelKey: 'key',
    modelTransport: async () => Response.json({ choices: [{ message: { content: JSON.stringify(answer) } }] }),
  }
  const input = { question: '测试', zhihu: { searchSources: async () => sources }, config }
  const result = await exploreQuestion(input)
  assert.equal(result.stances[0].label, answer.stances[0].label)

  answer.stances[0].label = '字'.repeat(51)
  await assert.rejects(exploreQuestion(input), { code: 'MODEL_RESPONSE_FAILED' })
})

test('custom model retries a temporary gateway failure once without repeating a final error', async () => {
  const config = (attempts, succeed) => ({
    modelUrl: 'https://model.example/v1', modelName: 'model', modelKey: 'key',
    modelTransport: async () => {
      attempts.count++
      return succeed && attempts.count > 1 ? Response.json({ choices: [{ message: { content: JSON.stringify(spectrum()) } }] }) : new Response('', { status: 522 })
    },
  })
  const recovered = { count: 0 }
  const result = await exploreQuestion({ question: '测试', zhihu: { searchSources: async () => sources }, config: config(recovered, true) })
  assert.equal(result.stances.length, 2)
  assert.equal(recovered.count, 2)

  const failed = { count: 0 }
  await assert.rejects(exploreQuestion({ question: '测试', zhihu: { searchSources: async () => sources }, config: config(failed, false) }), { code: 'MODEL_RESPONSE_FAILED' })
  assert.equal(failed.count, 2)

  const networkFailure = { count: 0 }
  await assert.rejects(exploreQuestion({ question: '测试', zhihu: { searchSources: async () => sources }, config: {
    modelUrl: 'https://model.example/v1', modelName: 'model', modelKey: 'key', modelTransport: async () => { networkFailure.count++; throw new TypeError('fetch failed') },
  } }), { code: 'MODEL_RESPONSE_FAILED' })
  assert.equal(networkFailure.count, 2)

  const chat = { count: 0 }
  const { answerQuestion } = await import('../src/model.js')
  const response = await answerQuestion({
    topic: { title: '测试', provenance: 'zhihu', stances: [{ id: 'a', label: '观点', sources: [sources[0]] }] },
    question: '依据是什么？', history: [], config: {
      modelUrl: 'https://model.example/v1', modelName: 'model', modelKey: 'key', modelTransport: async () => {
        chat.count++
        return chat.count === 1 ? new Response('', { status: 522 }) : Response.json({ choices: [{ message: { content: '{"content":"依据见[zs1]","sourceIds":["zs1"]}' } }] })
      },
    },
  })
  assert.equal(response.citations[0].sourceId, 'zs1')
  assert.equal(chat.count, 2)

  const networkRecovery = { count: 0 }
  await answerQuestion({
    topic: { title: '测试', provenance: 'zhihu', stances: [{ id: 'a', label: '观点', sources: [sources[0]] }] },
    question: '依据是什么？', history: [], config: {
      modelUrl: 'https://model.example/v1', modelName: 'model', modelKey: 'key', modelTransport: async () => {
        networkRecovery.count++
        if (networkRecovery.count === 1) throw new TypeError('fetch failed')
        return Response.json({ choices: [{ message: { content: '{"content":"依据见[zs1]","sourceIds":["zs1"]}' } }] })
      },
    },
  })
  assert.equal(networkRecovery.count, 2)

  const aborted = { count: 0 }
  const controller = new AbortController()
  await assert.rejects(answerQuestion({
    topic: { title: '测试', provenance: 'zhihu', stances: [{ id: 'a', label: '观点', sources: [sources[0]] }] },
    question: '依据是什么？', history: [], signal: controller.signal, config: {
      modelUrl: 'https://model.example/v1', modelName: 'model', modelKey: 'key', modelTransport: async () => {
        aborted.count++
        controller.abort()
        return new Response('', { status: 522 })
      },
    },
  }), { code: 'MODEL_RESPONSE_FAILED' })
  assert.equal(aborted.count, 1)

  const citations = { count: 0 }
  await assert.rejects(answerQuestion({
    topic: { title: '测试', provenance: 'zhihu', stances: [{ id: 'a', label: '观点', sources: [sources[0]] }] },
    question: '依据是什么？', history: [], config: {
      modelUrl: 'https://model.example/v1', modelName: 'model', modelKey: 'key', modelTransport: async () => {
        citations.count++
        return Response.json({ choices: [{ message: { content: '{"content":"无依据[fabricated]","sourceIds":["fabricated"]}' } }] })
      },
    },
  }), { code: 'MODEL_RESPONSE_FAILED' })
  assert.equal(citations.count, 1)
})

test('a stance may cite every retrieved source; unknown sources and their limits remain strict', async () => {
  const allSources = Array.from({ length: 8 }, (_, index) => ({ id: `zs${index + 1}`, author: '来源作者', votes: 0, excerpt: '真实检索摘要', url: `https://www.zhihu.com/answer/${index + 1}` }))
  const answer = spectrum()
  answer.stances[0].sourceIds = allSources.map(source => source.id)
  const result = await exploreQuestion({
    question: '测试', zhihu: { searchSources: async () => allSources },
    config: { modelUrl: 'https://model.example/v1', modelName: 'model', modelKey: 'key', modelTransport: async () => Response.json({ choices: [{ message: { content: JSON.stringify(answer) } }] }) },
  })
  assert.equal(result.stances[0].sources.length, 8)
  assert.deepEqual(result.stances[0].sources.map(source => source.id), allSources.map(source => source.id))

  const invalid = spectrum()
  invalid.stances[0].sourceIds = [...allSources.map(source => source.id), 'invented-source']
  await assert.rejects(exploreQuestion({
    question: '测试', zhihu: { searchSources: async () => allSources },
    config: { modelUrl: 'https://model.example/v1', modelName: 'model', modelKey: 'key', modelTransport: async () => Response.json({ choices: [{ message: { content: JSON.stringify(invalid) } }] }) },
  }), error => {
    assert.equal(error.code, 'MODEL_RESPONSE_FAILED')
    assert.ok(error.validation.every(issue => !JSON.stringify(issue).includes('invented-source')))
    return true
  })
})
