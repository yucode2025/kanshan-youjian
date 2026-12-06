import test from 'node:test'
import assert from 'node:assert/strict'
import { createApp } from '../src/app.js'
import { createChatRouter } from '../src/chat-router.js'
import { topic } from './fixtures.js'

const model = { modelUrl: 'https://model.example/v1', modelKey: 'test-model-key', modelName: 'test-model' }
const answer = content => Response.json({ choices: [{ message: { content } }] })

test('知乎主用失败后可候补 LLM，并报告实际服务', async t => {
  const calls = []
  const app = await createApp({
    dbPath: ':memory:', rateLimit: 1000, ...model,
    env: { CHAT_PROVIDER_POLICY: 'zhihu_first' },
    zhihuSecret: 'test-zhihu-key',
    zhihuTransport: async () => { calls.push('zhihu'); return new Response('denied', { status: 401 }) },
    modelTransport: async () => { calls.push('llm'); return answer(JSON.stringify({ content: '模型候补回答', sourceIds: [] })) },
  })
  t.after(() => app.close())
  const headers = await adminHeaders(app)
  const guest = await app.inject({ method: 'POST', url: '/api/auth/guest', payload: { nickname: '候补测试' } })
  const published = await app.inject({ method: 'POST', url: '/internal/topics', headers, payload: { topic, reviewed: true, provenance: 'zhihu', storageAuthorized: true, status: 'published' } })
  assert.equal(published.statusCode, 200)
  const response = await app.inject({ method: 'POST', url: `/api/topics/${topic.id}/chat`, headers: { authorization: `Bearer ${guest.json().token}` }, payload: { question: '请解释这些观点' } })
  assert.equal(response.statusCode, 200, response.body)
  assert.equal(response.json().message.content, '模型候补回答')
  assert.deepEqual(calls, ['zhihu', 'llm'])
})

test('LLM 主用失败后可候补知乎，候选回答仍必须通过引用校验', async t => {
  const calls = []
  const source = topic.stances[0].sources[0]
  const app = await createApp({
    dbPath: ':memory:', rateLimit: 1000, ...model,
    env: { CHAT_PROVIDER_POLICY: 'llm_first' },
    zhihuSecret: 'test-zhihu-key',
    modelTransport: async () => { calls.push('llm'); return answer('not-json') },
    zhihuTransport: async () => { calls.push('zhihu'); return answer(`知乎候补回答 [${source.id}]`) },
  })
  t.after(() => app.close())
  const headers = await adminHeaders(app)
  const guest = await app.inject({ method: 'POST', url: '/api/auth/guest', payload: { nickname: '候补测试' } })
  await app.inject({ method: 'POST', url: '/internal/topics', headers, payload: { topic, reviewed: true, provenance: 'demo', status: 'published' } })
  app.db.prepare('INSERT INTO stances(user_id,topic_id,stance_id,stance_label,note,date) VALUES(?,?,?,?,?,?)').run(guest.json().user.id, topic.id, 'undecided', '还没想好', '', new Date().toISOString())
  const rejected = await app.inject({ method: 'POST', url: `/api/topics/${topic.id}/chat`, headers: { authorization: `Bearer ${guest.json().token}` }, payload: { question: '请给出来源' } })
  assert.equal(rejected.statusCode, 502, rejected.body)
  assert.deepEqual(calls, ['llm', 'zhihu'])
})

test('默认不自动候补，未配置主用服务时才选择另一项可用服务', async () => {
  for (const policy of ['llm_only', null]) {
    const calls = []
    const respond = createChatRouter({
      modelConfig: () => ({ ...model, chatPolicy: policy }), zhihu: { configured: true },
      answerLlm: async () => { calls.push('llm'); throw Object.assign(new Error('primary failed'), { code: 'MODEL_RESPONSE_FAILED' }) },
      answerZhihu: async () => { calls.push('zhihu'); return { content: '不应调用', citations: [] } },
    })
    await assert.rejects(respond({}), error => error.code === 'MODEL_RESPONSE_FAILED')
    assert.deepEqual(calls, ['llm'])
  }
  const calls = []
  const respond = createChatRouter({
    modelConfig: () => ({ modelUrl: null, modelKey: null, modelName: null, chatPolicy: 'llm_only' }), zhihu: { configured: true },
    answerZhihu: async () => { calls.push('zhihu'); return { content: '知乎可用', citations: [] } },
  })
  const result = await respond({})
  assert.equal(result.provider, '知乎直答')
  assert.equal(result.fallbackUsed, true)
  assert.deepEqual(calls, ['zhihu'])
})

test('候补未配置时保留原始错误，用户取消后不继续调用', async () => {
  const calls = []
  const respond = createChatRouter({
    modelConfig: () => ({ ...model, chatPolicy: 'zhihu_first' }), zhihu: { configured: true },
    answerLlm: async () => { calls.push('llm') },
    answerZhihu: async () => { calls.push('zhihu'); throw Object.assign(new Error('denied'), { statusCode: 502, code: 'ZHIHU_UPSTREAM_ERROR' }) },
  })
  const missing = createChatRouter({
    modelConfig: () => ({ ...model, modelKey: null, chatPolicy: 'zhihu_first' }), zhihu: { configured: true },
    answerZhihu: async () => { calls.push('zhihu'); throw Object.assign(new Error('denied'), { statusCode: 502, code: 'ZHIHU_UPSTREAM_ERROR' }) },
  })
  await assert.rejects(missing({}), error => error.code === 'ZHIHU_UPSTREAM_ERROR')
  assert.deepEqual(calls, ['zhihu'])

  const controller = new AbortController()
  const cancelling = createChatRouter({
    modelConfig: () => ({ ...model, chatPolicy: 'zhihu_first' }), zhihu: { configured: true },
    answerLlm: async () => { calls.push('llm') },
    answerZhihu: async () => { calls.push('zhihu'); controller.abort(); throw new Error('cancelled primary') },
  })
  await assert.rejects(cancelling({ signal: controller.signal }), error => error.name === 'AbortError')
  assert.deepEqual(calls, ['zhihu', 'zhihu'])
})

test('策略支持单项与批量保存、刷新保持，非法值与环境变量均被拒绝', async t => {
  await assert.rejects(createApp({ dbPath: ':memory:', rateLimit: 1000, env: { CHAT_PROVIDER_POLICY: 'invalid' } }), /CHAT_PROVIDER_POLICY/)
  const app = await createApp({ dbPath: ':memory:', rateLimit: 1000, secretKey: 'ab'.repeat(32) })
  t.after(() => app.close())
  const headers = await adminHeaders(app)
  const initial = await app.inject({ method: 'GET', url: '/internal/admin/config', headers })
  assert.equal(initial.json().chatProviderPolicy, 'llm_only')
  const single = await app.inject({ method: 'PUT', url: '/internal/admin/config/CHAT_PROVIDER_POLICY', headers, payload: { value: 'zhihu_first' } })
  assert.equal(single.statusCode, 200, single.body)
  assert.equal(app.runtime.get('CHAT_PROVIDER_POLICY'), 'zhihu_first')
  const batch = await app.inject({ method: 'PUT', url: '/internal/admin/config', headers, payload: { items: [{ name: 'CHAT_PROVIDER_POLICY', value: 'llm_first' }] } })
  assert.equal(batch.statusCode, 200, batch.body)
  const saved = await app.inject({ method: 'GET', url: '/internal/admin/config', headers })
  assert.equal(saved.json().chatProviderPolicy, 'llm_first')
  for (const request of [
    app.inject({ method: 'PUT', url: '/internal/admin/config/CHAT_PROVIDER_POLICY', headers, payload: { value: 'anything' } }),
    app.inject({ method: 'PUT', url: '/internal/admin/config', headers, payload: { items: [{ name: 'CHAT_PROVIDER_POLICY', value: 'anything' }] } }),
  ]) {
    const response = await request
    assert.equal(response.statusCode, 400)
    assert.equal(response.json().error.code, 'CHAT_POLICY_INVALID')
  }
  assert.equal(app.runtime.get('CHAT_PROVIDER_POLICY'), 'llm_first')
  assert.equal(saved.body.includes('test-model-key'), false)
  const invalid = createChatRouter({ modelConfig: () => ({ ...model, chatPolicy: 'invalid' }), zhihu: { configured: true } })
  await assert.rejects(invalid({}), error => error.code === 'CHAT_POLICY_INVALID')
})

test('模型高级参数可保存并恢复默认，非法参数会整批回滚且不写入日志正文', async t => {
  await assert.rejects(createApp({ dbPath: ':memory:', env: { LLM_TEMPERATURE: '3' } }), /LLM_TEMPERATURE/)
  const app = await createApp({ dbPath: ':memory:', rateLimit: 1000, secretKey: 'ab'.repeat(32) })
  t.after(() => app.close())
  const headers = await adminHeaders(app)
  const prompt = '使用生活化例子，最多三段。'
  const saved = await app.inject({ method: 'PUT', url: '/internal/admin/config', headers, payload: { items: [
    { name: 'LLM_SYSTEM_PROMPT', value: prompt }, { name: 'LLM_TEMPERATURE', value: '0.8' },
    { name: 'LLM_MAX_TOKENS', value: '1500' }, { name: 'LLM_TIMEOUT_MS', value: '30000' },
  ] } })
  assert.equal(saved.statusCode, 200, saved.body)
  const read = await app.inject({ method: 'GET', url: '/internal/admin/config', headers })
  assert.equal(read.json().chatSettings.LLM_SYSTEM_PROMPT, prompt)
  assert.equal(read.json().chatSettings.LLM_TEMPERATURE, '0.8')
  assert.equal(app.runtime.get('LLM_MAX_TOKENS'), '1500')
  assert.equal(app.runtime.get('LLM_TIMEOUT_MS'), '30000')
  const logs = app.db.prepare('SELECT detail FROM admin_logs').all()
  assert.ok(!JSON.stringify(logs).includes(prompt))
  const invalid = await app.inject({ method: 'PUT', url: '/internal/admin/config', headers, payload: { items: [
    { name: 'LLM_TEMPERATURE', value: '2.1' }, { name: 'LLM_MAX_TOKENS', value: '9999' },
  ] } })
  assert.equal(invalid.statusCode, 400)
  assert.equal(invalid.json().error.code, 'MODEL_SETTING_INVALID')
  assert.equal(app.runtime.get('LLM_TEMPERATURE'), '0.8')
  assert.equal(app.runtime.get('LLM_MAX_TOKENS'), '1500')
  const reset = await app.inject({ method: 'PUT', url: '/internal/admin/config/LLM_SYSTEM_PROMPT', headers, payload: { value: '' } })
  assert.equal(reset.statusCode, 200, reset.body)
  assert.equal(app.runtime.get('LLM_SYSTEM_PROMPT'), '')
})

async function adminHeaders(app) {
  const { randomUUID, scryptSync } = await import('node:crypto')
  const passwordHash = `testsalt:${scryptSync('test-pass', 'testsalt', 64).toString('hex')}`
  app.db.prepare('INSERT INTO admins(id,username,password_hash,role,created_at) VALUES(?,?,?,?,?)').run(randomUUID(), 'router-admin', passwordHash, 'admin', new Date().toISOString())
  const response = await app.inject({ method: 'POST', url: '/admin/auth/login', payload: { username: 'router-admin', password: 'test-pass' } })
  assert.equal(response.statusCode, 201, response.body)
  return { 'x-admin-token': response.json().token }
}
