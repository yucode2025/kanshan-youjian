import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID, scryptSync } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { runUpstreamChecks, PROBE_SEARCH, PROBE_QUESTION } from '../src/upstream-check.js'
import { normalizeSource, normalizeSources, sourceFieldCoverage } from '../src/zhihu.js'
import { createApp } from '../src/app.js'
import { topic } from './fixtures.js'

const item = (over = {}) => ({ Title: '标题', AuthorName: '作者甲', VoteUpCount: 12, ContentText: '<p>摘要正文</p>', Url: 'https://www.zhihu.com/answer/1', ...over })
const okModel = { modelUrl: 'http://model.test/v1/', modelKey: 'secret-key-value', modelName: 'probe-model', modelTransport: async (url, options) => {
  assert.equal(url, 'http://model.test/v1/chat/completions')
  assert.equal(options.headers.Authorization, 'Bearer secret-key-value')
  return Response.json({ choices: [{ message: { content: 'OK' } }] })
} }
const derived = {
  hook: '引导语', intro: '样本说明', suggestions: [],
  sources: [{ id: 'zs1' }, { id: 'zs2' }],
  stances: [
    { id: 'a', label: '先深耕', sources: [{ id: 'zs1' }] },
    { id: 'b', label: '多尝试', sources: [{ id: 'zs2' }] },
  ],
}
const fakeZhihu = (items = [item(), item()]) => ({
  configured: true,
  hot: async limit => { assert.equal(limit, 10); return { Items: Array.from({ length: limit }, () => ({})) } },
  search: async () => ({ Items: items }),
})
const byCode = checks => Object.fromEntries(checks.map(check => [check.code, check]))

test('nothing touches the network unless asked; unconfigured pieces are reported as SKIP with guidance', async () => {
  let touched = 0
  const zhihu = { configured: true, hot: async () => { touched++ }, search: async () => { touched++ } }
  const idle = await runUpstreamChecks({ zhihu, model: okModel, generate: async () => { touched++ }, answer: async () => { touched++ } })
  assert.equal(touched, 0)
  assert.ok(idle.length >= 4 && idle.every(check => check.status === 'SKIP'))

  const blank = byCode(await runUpstreamChecks({ zhihu: { configured: false }, withUpstream: true, withGeneration: true }))
  assert.match(blank.ZHIHU_UPSTREAM.detail, /未配置 ZHIHU_ACCESS_SECRET/)
  assert.match(blank.MODEL_UPSTREAM.detail, /回落到知乎直答/)
  assert.equal(blank.SPECTRUM_END_TO_END.status, 'SKIP')
  assert.equal(blank.CHAT_CITATION.status, 'SKIP')
})

test('happy path: hot list, search, field coverage, model ping and both end-to-end generations pass', async () => {
  const calls = { generate: 0, answer: 0 }
  const checks = byCode(await runUpstreamChecks({
    zhihu: fakeZhihu(), model: okModel, withUpstream: true, withGeneration: true,
    generate: async args => { calls.generate++; assert.equal(args.question, PROBE_QUESTION); assert.equal(args.zhihu.configured, true); return derived },
    answer: async args => { calls.answer++; assert.equal(args.topic.provenance, 'zhihu'); assert.equal(args.topic.stances.length, 2); return { content: '依据见 [zs1]', citations: [{ sourceId: 'zs1' }] } },
  }))
  for (const code of ['ZHIHU_UPSTREAM', 'ZHIHU_SEARCH', 'ZHIHU_SOURCE_FIELDS', 'ZHIHU_SOURCE_USABLE', 'MODEL_UPSTREAM', 'SPECTRUM_END_TO_END', 'CHAT_CITATION']) assert.equal(checks[code].status, 'PASS', `${code}: ${checks[code].detail}`)
  assert.match(checks.ZHIHU_SOURCE_FIELDS.detail, /摘要 2\/2、作者 2\/2、链接 2\/2、赞数 2\/2/)
  assert.match(checks.ZHIHU_UPSTREAM.detail, /返回 10 条/)
  assert.match(checks.SPECTRUM_END_TO_END.detail, /自配模型/)
  assert.match(checks.CHAT_CITATION.detail, /引用 1 条来源/)
  assert.match(checks.CHAT_CITATION.detail, /实际使用：自配模型/)
  assert.equal(calls.generate, 1)
  assert.equal(calls.answer, 1)
  assert.equal(JSON.stringify(checks).includes('secret-key-value'), false)
})

test('missing source fields fail loudly and name the real keys; without a model the end-to-end steps use Zhihu answers', async () => {
  const items = [
    { Title: '只有标题', Author: { Name: '作者乙' }, VoteupCount: '7', Url: 'https://www.zhihu.com/question/1' },
    { AuthorName: '作者丙' },
    { AuthorName: '作者丁', ContentText: '有摘要', Url: 'http://zhihu.com/answer/2' },
  ]
  const checks = byCode(await runUpstreamChecks({
    zhihu: fakeZhihu(items), model: null, withUpstream: true, withGeneration: true,
    generate: async () => derived, answer: async () => ({ content: '直答回答', citations: [] }),
  }))
  assert.equal(checks.ZHIHU_SEARCH.status, 'PASS')
  assert.equal(checks.ZHIHU_SOURCE_FIELDS.status, 'FAIL')
  assert.match(checks.ZHIHU_SOURCE_FIELDS.detail, /摘要 1\/3、作者 3\/3、链接 2\/3、赞数 1\/3/)
  assert.match(checks.ZHIHU_SOURCE_FIELDS.detail, /首条结果的字段名：Title、Author、VoteupCount、Url/)
  assert.match(checks.ZHIHU_SOURCE_FIELDS.fix, /SEARCH_FIELD_KEYS/)
  assert.equal(checks.ZHIHU_SOURCE_USABLE.status, 'PASS')
  assert.match(checks.ZHIHU_SOURCE_USABLE.detail, /3 条结果中 2 条/)
  assert.equal(checks.MODEL_UPSTREAM.status, 'SKIP')
  assert.equal(checks.SPECTRUM_END_TO_END.status, 'PASS')
  assert.match(checks.SPECTRUM_END_TO_END.detail, /知乎直答/)
  assert.equal(checks.CHAT_CITATION.status, 'PASS')

  const empty = byCode(await runUpstreamChecks({ zhihu: fakeZhihu([{ AuthorName: '无正文' }]), withUpstream: true }))
  assert.equal(empty.ZHIHU_SOURCE_USABLE.status, 'FAIL')
})

test('完整联调显示实际回答服务与候补状态，不按模型配置猜测', async () => {
  const checks = byCode(await runUpstreamChecks({
    zhihu: fakeZhihu(), model: okModel, withUpstream: true, withGeneration: true,
    generate: async () => derived,
    answer: async () => ({ content: '候补成功 [zs1]', citations: [{ sourceId: 'zs1' }], provider: '知乎直答', fallbackUsed: true }),
  }))
  assert.equal(checks.CHAT_CITATION.status, 'PASS')
  assert.match(checks.CHAT_CITATION.detail, /实际使用：知乎直答，已启用候补/)
})

test('upstream failures become FAIL with the upstream code, and dependent steps are skipped instead of pretending to pass', async () => {
  const broken = {
    configured: true,
    hot: async () => { throw Object.assign(new Error('denied'), { code: 'ZHIHU_BUSINESS_ERROR' }) },
    search: async () => { throw Object.assign(new Error('知乎服务返回 HTTP 401'), { code: 'ZHIHU_UPSTREAM_ERROR' }) },
  }
  let answered = 0
  const checks = byCode(await runUpstreamChecks({
    zhihu: broken,
    model: { ...okModel, modelTransport: async () => new Response('nope', { status: 401 }) },
    withUpstream: true, withGeneration: true,
    generate: async () => { throw Object.assign(new Error('观点光谱格式或权重未通过校验'), { code: 'MODEL_RESPONSE_FAILED' }) },
    answer: async () => { answered++ },
  }))
  assert.equal(checks.ZHIHU_UPSTREAM.status, 'FAIL')
  assert.match(checks.ZHIHU_UPSTREAM.detail, /ZHIHU_BUSINESS_ERROR/)
  assert.equal(checks.ZHIHU_SEARCH.status, 'FAIL')
  assert.equal(checks.ZHIHU_SOURCE_FIELDS, undefined)
  assert.equal(checks.MODEL_UPSTREAM.status, 'FAIL')
  assert.match(checks.MODEL_UPSTREAM.fix, /LLM_BASE_URL/)
  assert.equal(checks.SPECTRUM_END_TO_END.status, 'FAIL')
  assert.equal(checks.CHAT_CITATION.status, 'SKIP')
  assert.equal(answered, 0)

  const thin = byCode(await runUpstreamChecks({ zhihu: fakeZhihu(), model: okModel, withUpstream: true, withGeneration: true, generate: async () => ({ ...derived, stances: [derived.stances[0]] }), answer: async () => ({ content: 'x' }) }))
  assert.equal(thin.SPECTRUM_END_TO_END.status, 'FAIL')
  assert.match(thin.SPECTRUM_END_TO_END.detail, /SPECTRUM_TOO_THIN/)
})

test('model ping retries temporary network and gateway failures once', async () => {
  let attempts = 0
  const checks = byCode(await runUpstreamChecks({ zhihu: fakeZhihu(), model: {
    ...okModel, modelTransport: async () => { attempts++; return attempts === 1 ? new Response('', { status: 522 }) : Response.json({ choices: [{ message: { content: 'OK' } }] }) },
  }, withUpstream: true }))
  assert.equal(checks.MODEL_UPSTREAM.status, 'PASS')
  assert.equal(attempts, 2)

  attempts = 0
  const recoveredNetwork = byCode(await runUpstreamChecks({ zhihu: fakeZhihu(), model: {
    ...okModel, modelTransport: async () => { attempts++; if (attempts === 1) throw new TypeError('fetch failed'); return Response.json({ choices: [{ message: { content: 'OK' } }] }) },
  }, withUpstream: true }))
  assert.equal(recoveredNetwork.MODEL_UPSTREAM.status, 'PASS')
  assert.equal(attempts, 2)

  attempts = 0
  const unavailable = byCode(await runUpstreamChecks({ zhihu: fakeZhihu(), model: {
    ...okModel, modelTransport: async () => { attempts++; throw new TypeError('fetch failed') },
  }, withUpstream: true }))
  assert.equal(unavailable.MODEL_UPSTREAM.status, 'FAIL')
  assert.match(unavailable.MODEL_UPSTREAM.fix, /已自动重试一次/)
  assert.equal(attempts, 2)
})

test('search results are normalised defensively: nested or snake_case fields, zero votes, non-Zhihu links and empty excerpts', () => {
  const sources = normalizeSources([
    item({ Author: { name: '对象作者' }, VoteUpCount: 0, VoteCount: 99, ContentText: ' <b>加粗</b> \n 正文 ' }),
    { Title: '标题', author_name: '下划线作者', voteup_count: '15', summary: '另一种摘要', Url: 'https://example.com/not-zhihu' },
    { Title: '没有正文也没有链接' },
    item({ AuthorName: '无正文', ContentText: '   ' }),
  ], '测试问题', 3)
  assert.deepEqual(sources.map(source => source.id), ['zs1', 'zs2', 'zs3'])
  assert.equal(sources[0].author, '对象作者')
  assert.equal(sources[0].votes, 0)
  assert.equal(sources[0].excerpt, '加粗 正文')
  assert.equal(sources[1].author, '下划线作者')
  assert.equal(sources[1].votes, 15)
  assert.equal(sources[1].url, 'https://www.zhihu.com/search?type=content&q=%E6%B5%8B%E8%AF%95%E9%97%AE%E9%A2%98')
  assert.equal(sources[2].excerpt, '没有正文也没有链接')
  assert.equal(sources[2].author, '知乎用户')
  assert.equal(sources[2].votes, 0)
  assert.equal(normalizeSource({ AuthorName: '无正文', ContentText: '   ' }, 'q'), null)
  assert.deepEqual(sourceFieldCoverage([item()]), { total: 1, author: 1, excerpt: 1, url: 1, votes: 1, sampleKeys: ['Title', 'AuthorName', 'VoteUpCount', 'ContentText', 'Url'] })
})

test('admin endpoint runs the same checks with the saved configuration: role gates, audit trail and no secret leakage', async t => {
  const seen = { search: 0, generate: 0 }
  const app = await createApp({
    dbPath: ':memory:', rateLimit: 1000, zhihuSecret: 'zhihu-secret-value',
    zhihuTransport: async url => {
      if (url.pathname.endsWith('/hot_list')) return Response.json({ Code: 0, Data: { Items: [{ Title: '热榜' }] } })
      seen.search++
      assert.equal(url.searchParams.get('Query'), PROBE_SEARCH)
      return Response.json({ Code: 0, Data: { Items: [item(), item()] } })
    },
    modelUrl: 'http://model.test/v1', modelKey: 'llm-secret-value', modelName: 'probe-model',
    modelTransport: async () => Response.json({ choices: [{ message: { content: 'OK' } }] }),
    exploreWithZhihu: async () => { seen.generate++; return derived },
    answerQuestion: async () => ({ content: '依据见 [zs1]', citations: [{ sourceId: 'zs1', author: 'a', url: 'https://www.zhihu.com/answer/1' }] }),
  })
  t.after(() => app.close())
  const headers = async role => {
    const salt = 'testsalt'
    const passwordHash = `${salt}:${scryptSync('test-pass', salt, 64).toString('hex')}`
    const username = `check-${role}`
    app.db.prepare('INSERT OR IGNORE INTO admins(id,username,password_hash,role,created_at) VALUES(?,?,?,?,?)').run(randomUUID(), username, passwordHash, role, new Date().toISOString())
    const login = await app.inject({ method: 'POST', url: '/admin/auth/login', payload: { username, password: 'test-pass' } })
    return { 'x-admin-token': login.json().token }
  }
  const url = '/internal/admin/upstream-check'
  assert.equal((await app.inject({ method: 'POST', url, payload: {} })).statusCode, 401)

  const viewer = await headers('viewer')
  const basic = await app.inject({ method: 'POST', url, headers: viewer, payload: {} })
  assert.equal(basic.statusCode, 200, basic.body)
  assert.equal(basic.json().checks.find(check => check.code === 'ZHIHU_SOURCE_FIELDS').status, 'PASS')
  assert.equal(basic.json().checks.find(check => check.code === 'SPECTRUM_END_TO_END').status, 'SKIP')
  assert.equal(seen.generate, 0)
  assert.equal((await app.inject({ method: 'POST', url, headers: viewer, payload: { generation: true } })).statusCode, 403)

  const editor = await headers('editor')
  const full = await app.inject({ method: 'POST', url, headers: editor, payload: { generation: true } })
  assert.equal(full.statusCode, 200, full.body)
  const checks = byCode(full.json().checks)
  assert.equal(checks.SPECTRUM_END_TO_END.status, 'PASS', checks.SPECTRUM_END_TO_END.detail)
  assert.equal(checks.CHAT_CITATION.status, 'PASS', checks.CHAT_CITATION.detail)
  assert.equal(seen.generate, 1)
  assert.equal(full.body.includes('llm-secret-value') || full.body.includes('zhihu-secret-value'), false)
  assert.equal(app.db.prepare("SELECT count(*) AS n FROM admin_logs WHERE action='upstream.check'").get().n, 2)
  assert.equal((await app.inject({ method: 'POST', url, headers: editor, payload: { generation: 'yes' } })).statusCode, 400)
  // 后台页面包含触发按钮；未配置任何密钥时接口照常返回，全部为 SKIP。
  assert.match((await app.inject('/admin')).body, /data-check="full"/)
  assert.match((await app.inject('/admin')).body, /data-cleanup="apply"/)
})

test('selftest CLI stays read-only and runnable without upstream access', () => {
  const result = spawnSync(process.execPath, ['src/selftest.js'], {
    cwd: fileURLToPath(new URL('..', import.meta.url)),
    env: { ...process.env, NODE_ENV: '', DB_PATH: ':memory:', ZHIHU_ACCESS_SECRET: '', LLM_API_KEY: '' },
    encoding: 'utf8',
  })
  assert.equal(result.status, 1, result.stdout + result.stderr)
  assert.match(result.stdout, /SELFTEST FAIL/)
  assert.match(result.stdout, /SKIP ZHIHU_UPSTREAM /)
  assert.match(result.stdout, /SKIP MODEL_UPSTREAM /)
  assert.match(result.stdout, /SKIP SPECTRUM_END_TO_END /)
})
