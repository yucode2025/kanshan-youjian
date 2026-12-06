// 所属路径：分享认领流
// 前置状态：API 数据层（VITE_USE_API=1）；环节一为未登录访客，环节二/三为已登录承接
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import type { Topic } from '../src/types'

const PENDING_KEY = 'kanshan-pending-claim'
const TOKEN_KEY = 'kanshan-token'

const topic: Topic = {
  id: 't-ai-cs',
  title: 'AI 都能写代码了，现在读计算机专业还值得吗？',
  category: '科技 AI',
  heat: '1286 万热度',
  hook: '技术变化很快，专业学习和职业选择可以怎样一起考虑？',
  intro: '大模型编码能力快速提升……',
  answerCount: 2140,
  suggestions: ['初级岗位真的在减少吗？'],
  provenance: 'zhihu',
  stances: [
    {
      id: 'a', label: '依然值得', claim: 'AI 抬高了工程师的上限。', evidence: '多位一线工程师提到……', share: 46, axis: 'for',
      sources: [{ id: 's1', author: '后端老兵', votes: 18234, excerpt: '会写代码从来不是门槛。', url: 'https://www.zhihu.com/answer/1' }],
    },
    {
      id: 'c', label: '不建议盲选', claim: '跟风报考的风险被低估了。', evidence: '部分回答引用就业报告……', share: 16, axis: 'against',
      sources: [{ id: 's4', author: '数据观察者', votes: 4310, excerpt: '别把它当成稳赚不赔的选择。', url: 'https://www.zhihu.com/answer/2' }],
    },
  ],
}

function stubFetch(handler: (url: string) => Response) {
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => handler(String(input))))
}

async function renderSharePage() {
  vi.resetModules()
  vi.stubEnv('VITE_USE_API', '1')
  const [{ TopicSharePage }, { StoreProvider }] = await Promise.all([
    import('../src/pages/TopicSharePage'),
    import('../src/state/store'),
  ])
  render(
    <MemoryRouter initialEntries={['/t/share-1']}>
      <StoreProvider>
        <Routes>
          <Route path="/t/:id" element={<TopicSharePage />} />
          <Route path="/login" element={<div>登录页占位</div>} />
          <Route path="/topic/:id" element={<div>话题页占位</div>} />
        </Routes>
      </StoreProvider>
    </MemoryRouter>,
  )
}

const guestUser = { id: 'g1', nickname: '游客', guest: true, username: null, zhihuLinked: false, interests: [], settings: { voice: false }, curiosity: 0 }

describe('分享认领流', () => {
  it('环节一：未登录访客免登录打开落地页，选好立场后直接以游客身份进入并认领，预表态不丢失', async () => {
    let claimBody: unknown
    stubFetch((url) => {
      if (url.includes('/topic-shares/share-1/claim')) return Response.json({ topic, curiosity: 12 })
      if (url.includes('/auth/guest')) return Response.json({ token: 'guest-token', user: guestUser })
      if (url.includes('/topic-shares/share-1')) return Response.json({ topic, createdAt: '2026-11-10T00:00:00.000Z' })
      if (url.includes('/notes')) return Response.json({ records: [] })
      return Response.json({ error: { code: 'NOT_FOUND', message: 'not stubbed' } }, { status: 404 })
    })
    const captureFetch = globalThis.fetch
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).includes('/claim')) claimBody = init?.body ? JSON.parse(String(init.body)) : {}
      return (captureFetch as typeof fetch)(input, init)
    }))
    await renderSharePage()
    const user = userEvent.setup()

    await screen.findByText(topic.title)
    await user.click(screen.getByRole('button', { name: '依然值得' }))
    await user.click(screen.getByRole('button', { name: '进入看山有见，记录我的看法' }))

    // 不经过登录页和兴趣选择，直达话题；预表态随认领一起保存。
    await screen.findByText('话题页占位')
    expect(screen.queryByText('登录页占位')).toBeNull()
    expect(localStorage.getItem(TOKEN_KEY)).toBe('guest-token')
    expect(claimBody).toEqual({ stanceId: 'a' })
    expect(localStorage.getItem(PENDING_KEY)).toBeNull()
  })

  it('游客会话建立失败时保留预表态，回到登录页由登录流程继续承接', async () => {
    stubFetch((url) => {
      if (url.includes('/topic-shares/share-1')) return Response.json({ topic, createdAt: '2026-11-10T00:00:00.000Z' })
      if (url.includes('/auth/guest')) return Response.json({ error: { code: 'UNKNOWN', message: 'failed' } }, { status: 500 })
      return Response.json({ error: { code: 'NOT_FOUND', message: 'not stubbed' } }, { status: 404 })
    })
    await renderSharePage()
    const user = userEvent.setup()

    await screen.findByText(topic.title)
    await user.click(screen.getByRole('button', { name: '不建议盲选' }))
    await user.click(screen.getByRole('button', { name: '进入看山有见，记录我的看法' }))

    await screen.findByText('登录页占位')
    expect(JSON.parse(localStorage.getItem(PENDING_KEY) ?? 'null')).toEqual({ shareId: 'share-1', stanceId: 'c' })
  })

  it('已有账号的访客可以从“登录后继续”带着预表态进入登录页', async () => {
    stubFetch((url) => {
      if (url.includes('/topic-shares/share-1')) return Response.json({ topic, createdAt: '2026-11-10T00:00:00.000Z' })
      return Response.json({ error: { code: 'NOT_FOUND', message: 'not stubbed' } }, { status: 404 })
    })
    await renderSharePage()
    const user = userEvent.setup()

    await screen.findByText(topic.title)
    await user.click(screen.getByRole('button', { name: '依然值得' }))
    await user.click(screen.getByRole('link', { name: '已有账号，登录后继续' }))

    await screen.findByText('登录页占位')
    expect(JSON.parse(localStorage.getItem(PENDING_KEY) ?? 'null')).toEqual({ shareId: 'share-1', stanceId: 'a' })
  })

  it('环节二：登录后 runPendingClaim 消费暂存，自动认领并返回直达话题 id', async () => {
    localStorage.setItem(PENDING_KEY, JSON.stringify({ shareId: 'share-1', stanceId: 'a' }))
    localStorage.setItem(TOKEN_KEY, 'test-token')
    let claimBody: unknown
    stubFetch((url) => {
      if (url.includes('/topic-shares/share-1/claim')) return Response.json({ topic, record: { topicId: topic.id, topicTitle: topic.title, stanceId: 'a', stanceLabel: '依然值得', note: '', date: '2026-11-10T00:00:00.000Z', axis: 'for' }, curiosity: 12 })
      if (url.includes('/notes')) return Response.json({ records: [] })
      return Response.json({ error: { code: 'NOT_FOUND', message: 'not stubbed' } }, { status: 404 })
    })
    const captureFetch = globalThis.fetch
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).includes('/claim')) claimBody = init?.body ? JSON.parse(String(init.body)) : {}
      return (captureFetch as typeof fetch)(input, init)
    }))

    const { runPendingClaim } = await import('../src/pendingClaim')
    const sync = { setCuriosity: vi.fn(), setRecords: vi.fn() }
    const target = await runPendingClaim(sync)

    expect(target).toBe(topic.id)
    expect(claimBody).toEqual({ stanceId: 'a' })
    expect(sync.setCuriosity).toHaveBeenCalledWith(12)
    expect(sync.setRecords).toHaveBeenCalled()
    expect(localStorage.getItem(PENDING_KEY)).toBeNull()
  })

  it('认领失败时保留暂存，稍后登录或完成兴趣后可重试', async () => {
    vi.resetModules()
    vi.stubEnv('VITE_USE_API', '1')
    localStorage.setItem(PENDING_KEY, JSON.stringify({ shareId: 'share-1', stanceId: 'a' }))
    localStorage.setItem(TOKEN_KEY, 'test-token')
    stubFetch((url) => {
      if (url.includes('/topic-shares/share-1/claim')) return Response.json({ error: { code: 'NETWORK', message: 'failed' } }, { status: 500 })
      return Response.json({ error: { code: 'NOT_FOUND', message: 'not stubbed' } }, { status: 404 })
    })

    const { runPendingClaim } = await import('../src/pendingClaim')
    const target = await runPendingClaim({ setCuriosity: vi.fn(), setRecords: vi.fn() })

    expect(target).toBeNull()
    expect(JSON.parse(localStorage.getItem(PENDING_KEY) ?? 'null')).toEqual({ shareId: 'share-1', stanceId: 'a' })
  })

  it('环节三：已登录用户打开落地页直接认领，直达话题', async () => {
    localStorage.setItem(TOKEN_KEY, 'test-token')
    const me = { id: 'u1', nickname: '认真思考者', guest: false, username: 'thinker', zhihuLinked: false, interests: ['科技 AI'], settings: { voice: false }, curiosity: 20 }
    stubFetch((url) => {
      if (url.includes('/topic-shares/share-1/claim')) return Response.json({ topic, curiosity: 25 })
      if (url.includes('/topic-shares/share-1')) return Response.json({ topic, createdAt: '2026-11-10T00:00:00.000Z' })
      if (url.endsWith('/api/me')) return Response.json({ user: me })
      if (url.includes('/notes')) return Response.json({ records: [] })
      if (url.includes('/messages')) return Response.json({ messages: [] })
      return Response.json({ error: { code: 'NOT_FOUND', message: 'not stubbed' } }, { status: 404 })
    })
    await renderSharePage()
    const user = userEvent.setup()

    await screen.findByText(topic.title)
    await user.click(screen.getByRole('button', { name: '不建议盲选' }))
    const claimButton = await screen.findByRole('button', { name: /听听不同观点，记下我的看法/ })
    await user.click(claimButton)

    await screen.findByText('话题页占位')
  })
})