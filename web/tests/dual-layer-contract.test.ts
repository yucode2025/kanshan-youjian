// 双模式数据层契约：同一断言集在 mock 与 API（fetch 桩返回契约响应）两种模式各跑一遍
import { describe, expect, it, vi } from 'vitest'
import type { Topic } from '../src/types'

const topic: Topic = {
  id: 't-ai-cs',
  title: 'AI 都能写代码了，现在读计算机专业还值得吗？',
  category: '科技 AI',
  heat: '1286 万热度',
  hook: '技术变化很快，专业学习和职业选择可以怎样一起考虑？',
  intro: '大模型编码能力快速提升……',
  answerCount: 2140,
  suggestions: ['初级岗位真的在减少吗？'],
  stances: [
    {
      id: 'a', label: '依然值得', claim: 'AI 抬高了工程师的上限。', evidence: '多位一线工程师提到……', share: 46,
      sources: [{ id: 's1', author: '后端老兵', votes: 18234, excerpt: '会写代码从来不是门槛。', url: 'https://www.zhihu.com/answer/1' }],
    },
  ],
}

async function loadClient(useApi: boolean) {
  vi.resetModules()
  vi.stubEnv('VITE_USE_API', useApi ? '1' : '0')
  return import('../src/api/client')
}

function stubApiFetch(routes: Record<string, unknown>) {
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input)
    for (const [path, body] of Object.entries(routes)) {
      if (url.includes(path)) return Response.json(body)
    }
    return Response.json({ error: { code: 'NOT_FOUND', message: '接口不存在' } }, { status: 404 })
  }))
}

function expectTopicShape(value: Topic | undefined) {
  expect(value).toBeDefined()
  const t = value as Topic
  expect(typeof t.id).toBe('string')
  expect(typeof t.title).toBe('string')
  expect(typeof t.category).toBe('string')
  expect(Array.isArray(t.stances)).toBe(true)
  expect(t.stances.length).toBeGreaterThan(0)
  for (const stance of t.stances) {
    expect(typeof stance.id).toBe('string')
    expect(typeof stance.label).toBe('string')
    expect(typeof stance.claim).toBe('string')
    expect(typeof stance.share).toBe('number')
    expect(Array.isArray(stance.sources)).toBe(true)
    expect(stance.sources.length).toBeGreaterThan(0)
  }
  expect(Array.isArray(t.suggestions)).toBe(true)
}

describe.each([{ mode: 'mock' }, { mode: 'api' }])('数据层契约（$mode 模式）', ({ mode }) => {
  const useApi = mode === 'api'

  it('话题卡片：两种模式返回结构一致', async () => {
    if (useApi) stubApiFetch({ '/topics/t-ai-cs/card': topic })
    const client = await loadClient(useApi)
    expectTopicShape(await client.getTopic('t-ai-cs'))
  })

  it('今日推荐：picks/more 结构一致且话题卡片形状一致', async () => {
    if (useApi) stubApiFetch({ '/today': { picks: [topic], more: [] } })
    const client = await loadClient(useApi)
    const result = await client.getToday(['科技 AI'])
    expect(Array.isArray(result.picks)).toBe(true)
    expect(Array.isArray(result.more)).toBe(true)
    expect(result.picks.length).toBeGreaterThan(0)
    expectTopicShape(result.picks[0])
  })

  it('表态提交：API 模式落库返回记录与好奇值，mock 模式返回 null 由 store 本地承接', async () => {
    let captured: { url: string; body: unknown } | null = null
    if (useApi) {
      vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        captured = { url: String(input), body: init?.body ? JSON.parse(String(init.body)) : undefined }
        return Response.json({
          record: { topicId: 't-ai-cs', topicTitle: topic.title, stanceId: 'a', stanceLabel: '依然值得', note: '我的想法', date: '2026-11-10T00:00:00.000Z', axis: 'for' },
          curiosity: 7,
        })
      }))
    }
    const client = await loadClient(useApi)
    const result = await client.saveStance('t-ai-cs', 'a', '我的想法')
    if (useApi) {
      expect(captured).not.toBeNull()
      expect(captured!.url).toContain('/topics/t-ai-cs/stance')
      expect(captured!.body).toEqual({ stanceId: 'a', note: '我的想法' })
      expect(result?.curiosity).toBe(7)
      expect(result?.record.stanceId).toBe('a')
    } else {
      expect(result).toBeNull()
    }
  })

  it('分享快照：mock 链接编码往返无损，API 快照契约结构一致', async () => {
    if (useApi) {
      stubApiFetch({
        '/topics/t-ai-cs/share': { id: 'share-1', path: '/share/t/share-1' },
        '/topic-shares/share-1': { topic, createdAt: '2026-11-10T00:00:00.000Z' },
      })
      const client = await loadClient(useApi)
      const share = await client.createTopicShare('t-ai-cs')
      expect(share.id).toBe('share-1')
      expect(typeof share.path).toBe('string')
      const payload = await client.fetchTopicShare(share.id)
      expectTopicShape(payload.topic)
      expect(typeof payload.createdAt).toBe('string')
    } else {
      const client = await loadClient(useApi)
      const encoded = client.encodeTopicShare(topic)
      const card = client.decodeTopicShare(encoded)
      expect(card).toMatchObject({ title: topic.title, category: topic.category, topicId: 't-ai-cs', stanceLabels: ['依然值得'] })
    }
  })
})