// 所属路径：探索流
// 前置状态：API 数据层（VITE_USE_API=1），fetch 桩承接 /explore 与 /hot
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useParams } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import type { Topic } from '../src/types'

const generatedTopic: Topic = {
  id: 'explore-abc123',
  title: '自由职业真的自由吗？',
  category: '自由探索',
  heat: '实时生成',
  hook: '自由职业的时间自主与收入不确定，是同一枚硬币的两面。',
  intro: '基于知乎相关讨论的实时整理。',
  answerCount: 8,
  suggestions: ['自由职业怎么定价？'],
  provenance: 'zhihu',
  stances: [
    {
      id: 'a', label: '更自由', claim: '时间支配权显著提升。', evidence: '多位自由职业者提到……', share: 55,
      sources: [{ id: 's1', author: '独立开发者', votes: 3200, excerpt: '自己安排节奏。', url: 'https://www.zhihu.com/answer/11' }],
    },
    {
      id: 'b', label: '更焦虑', claim: '收入波动带来持续不安全感。', evidence: '不少回答提到……', share: 45,
      sources: [{ id: 's2', author: '前大厂员工', votes: 2100, excerpt: '没有底薪的日子不好过。', url: 'https://www.zhihu.com/answer/12' }],
    },
  ],
}

function stubFetch(handler: (url: string) => Response) {
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => handler(String(input))))
}

async function renderExplore(path = '/') {
  vi.resetModules()
  vi.stubEnv('VITE_USE_API', '1')
  const { Explore } = await import('../src/pages/Explore')
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/" element={<Explore />} />
        <Route path="/explore/hot/:hotId" element={<Explore />} />
        <Route path="/topic/:id" element={<TopicDestination />} />
      </Routes>
    </MemoryRouter>,
  )
}

function TopicDestination() {
  const { id } = useParams()
  return <h1>话题详情：{id}</h1>
}

describe('探索流', () => {
  it('自由提问 → 生成观点光谱卡片', async () => {
    stubFetch((url) => {
      if (url.includes('/explore')) return Response.json({ topic: generatedTopic, generatedAt: '2026-11-10T00:00:00.000Z' })
      if (url.includes('/hot')) return Response.json({ items: [] })
      return Response.json({ error: { code: 'NOT_FOUND', message: 'not stubbed' } }, { status: 404 })
    })
    await renderExplore()
    const user = userEvent.setup()

    const input = await screen.findByPlaceholderText('比如：年轻人该回老家还是留在大城市？')
    await user.type(input, '自由职业真的自由吗？')
    await user.click(screen.getByRole('button', { name: /查找观点/ }))

    await screen.findByRole('heading', { name: '话题详情：explore-abc123' })
  })

  it('首页热榜 → 带入问题并开始整理；加载中有看山与阶段提示', async () => {
    let resolveExplore: ((value: Response) => void) | undefined
    stubFetch((url) => {
      if (url.includes('/explore')) return new Promise<Response>((resolve) => { resolveExplore = resolve }) as unknown as Response
      if (url.includes('/hot')) return Response.json({ items: [{ id: '12345', title: '实时热点问题' }] })
      return Response.json({ error: { code: 'NOT_FOUND', message: 'not stubbed' } }, { status: 404 })
    })
    await renderExplore('/explore/hot/12345')

    expect(await screen.findByRole('heading', { name: '正在检索知乎讨论' })).toBeTruthy()
    expect(screen.getByAltText('看山')).toBeTruthy()
    expect(await screen.findByDisplayValue('实时热点问题')).toBeTruthy()
    resolveExplore?.(Response.json({ topic: generatedTopic, generatedAt: '2026-11-10T00:00:00.000Z' }))
    expect(await screen.findByRole('heading', { name: '话题详情：explore-abc123' })).toBeTruthy()
  })

  it('危机表达 → 展示安全回复，不生成观点光谱', async () => {
    stubFetch((url) => {
      if (url.includes('/explore')) return Response.json({ topic: null, crisis: true, content: '请马上联系身边信任的人，或拨打 12356 心理援助热线。', generatedAt: '2026-11-14T00:00:00.000Z' })
      if (url.includes('/hot')) return Response.json({ items: [] })
      return Response.json({ error: { code: 'NOT_FOUND', message: 'not stubbed' } }, { status: 404 })
    })
    await renderExplore()
    const user = userEvent.setup()
    const input = await screen.findByPlaceholderText('比如：年轻人该回老家还是留在大城市？')
    await user.type(input, '活着没意思')
    await user.click(screen.getByRole('button', { name: /查找观点/ }))

    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('12356')
    expect(screen.queryByText(/个观点/)).toBeNull()
  })

  it('资料不足/上游失败 → 展示可重试的错误提示，输入恢复可用', async () => {
    stubFetch((url) => {
      if (url.includes('/explore')) return Response.json({ error: { code: 'MODEL_RESPONSE_FAILED', message: '模型响应暂不可用' } }, { status: 502 })
      if (url.includes('/hot')) return Response.json({ items: [] })
      return Response.json({ error: { code: 'NOT_FOUND', message: 'not stubbed' } }, { status: 404 })
    })
    await renderExplore()
    const user = userEvent.setup()

    const input = (await screen.findByPlaceholderText('比如：年轻人该回老家还是留在大城市？')) as HTMLInputElement
    await user.type(input, '一个资料很少的问题')
    await user.click(screen.getByRole('button', { name: /查找观点/ }))

    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('回答生成失败，请重试')
    expect(input.disabled).toBe(false)
    expect((screen.getByRole('button', { name: /查找观点/ }) as HTMLButtonElement).disabled).toBe(false)
  })
})
