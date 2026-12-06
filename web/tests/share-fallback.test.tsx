// 所属路径：分享降级
// 前置状态：mock 数据层默认无网络；链接创建失败用例使用 API 模式与 fetch 桩
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Topic } from '../src/types'

const copyTextMock = vi.hoisted(() => vi.fn())

vi.mock('../src/utils', async () => {
  const actual = await vi.importActual<typeof import('../src/utils')>('../src/utils')
  return { ...actual, copyText: copyTextMock }
})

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

let shareMock: ReturnType<typeof vi.fn>
let originalShare: PropertyDescriptor | undefined

beforeEach(() => {
  originalShare = Object.getOwnPropertyDescriptor(navigator, 'share')
  shareMock = vi.fn()
  Object.defineProperty(navigator, 'share', { configurable: true, writable: true, value: shareMock })
  copyTextMock.mockReset()
  copyTextMock.mockResolvedValue(true)
  vi.stubEnv('VITE_USE_API', '0')
})

afterEach(() => {
  if (originalShare) Object.defineProperty(navigator, 'share', originalShare)
  else delete (navigator as { share?: unknown }).share
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

async function renderTopic(useApi = false) {
  vi.resetModules()
  vi.stubEnv('VITE_USE_API', useApi ? '1' : '0')
  const [{ TopicDetail }, { StoreProvider }] = await Promise.all([
    import('../src/pages/TopicDetail'),
    import('../src/state/store'),
  ])
  render(
    <MemoryRouter initialEntries={['/topic/t-ai-cs']}>
      <StoreProvider>
        <Routes><Route path="/topic/:id" element={<TopicDetail />} /></Routes>
      </StoreProvider>
    </MemoryRouter>,
  )
  await screen.findByText(topic.title)
}

async function renderReview(useApi = false) {
  vi.resetModules()
  vi.stubEnv('VITE_USE_API', useApi ? '1' : '0')
  const [{ Review }, { StoreProvider }] = await Promise.all([
    import('../src/pages/Review'),
    import('../src/state/store'),
  ])
  render(
    <MemoryRouter initialEntries={['/review']}>
      <StoreProvider>
        <Routes><Route path="/review" element={<Review />} /></Routes>
      </StoreProvider>
    </MemoryRouter>,
  )
  await screen.findByRole('button', { name: '分享' })
}

function stubFailureFetch() {
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input)
    if (url.includes('/topics/t-ai-cs/card')) return Response.json(topic)
    if (url.includes('/topics/t-ai-cs/messages')) return Response.json({ messages: [], nextCursor: null })
    if (url.includes('/topics/t-ai-cs/read')) return Response.json({ curiosity: 0 })
    if (url.includes('/review/weekly')) return Response.json(null)
    if (url.includes('/topics/t-ai-cs/share') || url.endsWith('/share')) throw new TypeError('share endpoint unavailable')
    return Response.json({ error: { code: 'NOT_FOUND', message: 'not stubbed' } }, { status: 404 })
  }))
}

function rejectWith(name: string) {
  shareMock.mockRejectedValue(Object.assign(new Error(name), { name }))
}

async function waitForShareIdle(buttonName: string) {
  await waitFor(() => expect(shareMock).toHaveBeenCalled())
  await waitFor(() => expect((screen.getByRole('button', { name: buttonName }) as HTMLButtonElement).disabled).toBe(false))
}

function abortError() {
  return Object.assign(new Error('share cancelled'), { name: 'AbortError' })
}

describe('话题页分享降级', () => {
  it('系统分享被取消时不复制、不提示，仍保留分享反馈路径', async () => {
    shareMock.mockRejectedValue(abortError())
    await renderTopic()
    fireEvent.click(screen.getByRole('button', { name: '分享这个话题' }))
    await waitForShareIdle('分享这个话题')
    expect(copyTextMock).not.toHaveBeenCalled()
    expect(screen.queryByText('邀请链接已复制')).toBeNull()
    expect(screen.queryByText('复制失败，请手动复制链接')).toBeNull()
  })

  it('系统分享普通失败时复制一次话题文案与同一链接，并提示复制成功', async () => {
    rejectWith('NotAllowedError')
    copyTextMock.mockResolvedValue(true)
    await renderTopic()
    fireEvent.click(screen.getByRole('button', { name: '分享这个话题' }))
    await waitForShareIdle('分享这个话题')
    await screen.findByText('邀请链接已复制')
    const share = shareMock.mock.calls[0][0] as { url: string }
    const text = `「${topic.title}」这个话题值得一起聊聊，你怎么看？`
    expect(copyTextMock).toHaveBeenCalledTimes(1)
    expect(copyTextMock).toHaveBeenCalledWith(`${text}\n${share.url}`)
    expect(screen.queryByText('复制失败，请手动复制链接')).toBeNull()
  })

  it('系统分享失败且复制失败时提示手动复制，不显示虚假成功', async () => {
    rejectWith('NotAllowedError')
    copyTextMock.mockResolvedValue(false)
    await renderTopic()
    fireEvent.click(screen.getByRole('button', { name: '分享这个话题' }))
    await waitForShareIdle('分享这个话题')
    await screen.findByText('复制失败，请手动复制链接')
    expect(copyTextMock).toHaveBeenCalledTimes(1)
    expect(screen.queryByText('邀请链接已复制')).toBeNull()
  })

  it('没有系统分享能力时沿用复制分支', async () => {
    Object.defineProperty(navigator, 'share', { configurable: true, writable: true, value: undefined })
    await renderTopic()
    fireEvent.click(screen.getByRole('button', { name: '分享这个话题' }))
    await waitFor(() => expect(copyTextMock).toHaveBeenCalledTimes(1))
    await screen.findByText('邀请链接已复制')
    const copied = copyTextMock.mock.calls[0][0] as string
    expect(copied).toContain('/t/')
    expect(copied).toContain('utm_source=share')
  })

  it('链接创建失败时不调用系统分享或复制', async () => {
    stubFailureFetch()
    shareMock.mockRejectedValue(new Error('should not be called'))
    await renderTopic(true)
    fireEvent.click(screen.getByRole('button', { name: '分享这个话题' }))
    await screen.findByText('网络异常，请检查连接后重试')
    expect(shareMock).not.toHaveBeenCalled()
    expect(copyTextMock).not.toHaveBeenCalled()
  })
})

describe('回顾页分享降级', () => {
  it('系统分享被取消时不复制、不提示', async () => {
    shareMock.mockRejectedValue(abortError())
    await renderReview()
    fireEvent.click(screen.getByRole('button', { name: '分享' }))
    await waitForShareIdle('分享')
    expect(copyTextMock).not.toHaveBeenCalled()
    expect(screen.queryByText('链接已复制')).toBeNull()
    expect(screen.queryByText('复制失败，请手动复制链接')).toBeNull()
  })

  it('系统分享普通失败时复制同一回顾链接一次，并提示复制成功', async () => {
    rejectWith('NotAllowedError')
    copyTextMock.mockResolvedValue(true)
    await renderReview()
    fireEvent.click(screen.getByRole('button', { name: '分享' }))
    await waitForShareIdle('分享')
    await screen.findByText('链接已复制')
    const share = shareMock.mock.calls[0][0] as { url: string }
    expect(copyTextMock).toHaveBeenCalledTimes(1)
    expect(copyTextMock).toHaveBeenCalledWith(share.url)
    expect(screen.queryByText('复制失败，请手动复制链接')).toBeNull()
  })

  it('系统分享失败且复制失败时提示手动复制，不显示虚假成功', async () => {
    rejectWith('NotAllowedError')
    copyTextMock.mockResolvedValue(false)
    await renderReview()
    fireEvent.click(screen.getByRole('button', { name: '分享' }))
    await waitForShareIdle('分享')
    await screen.findByText('复制失败，请手动复制链接')
    expect(copyTextMock).toHaveBeenCalledTimes(1)
    expect(screen.queryByText('链接已复制')).toBeNull()
  })

  it('没有系统分享能力时沿用复制分支', async () => {
    Object.defineProperty(navigator, 'share', { configurable: true, writable: true, value: undefined })
    await renderReview()
    fireEvent.click(screen.getByRole('button', { name: '分享' }))
    await waitFor(() => expect(copyTextMock).toHaveBeenCalledTimes(1))
    await screen.findByText('链接已复制')
    const copied = copyTextMock.mock.calls[0][0] as string
    expect(copied).toContain('/s/')
  })

  it('链接创建失败时不调用系统分享或复制', async () => {
    stubFailureFetch()
    shareMock.mockRejectedValue(new Error('should not be called'))
    await renderReview(true)
    fireEvent.click(screen.getByRole('button', { name: '分享' }))
    await screen.findByText('网络异常，请检查连接后重试')
    expect(shareMock).not.toHaveBeenCalled()
    expect(copyTextMock).not.toHaveBeenCalled()
  })
})
