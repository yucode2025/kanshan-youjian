// 所属路径：聊天错误展示
// 前置状态：API 形状的模块桩（不访问网络）；streamChat 全部为异步生成器桩
import { StrictMode } from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChatChunk } from '../src/api/client'
import type { Topic } from '../src/types'
import { chatErrorText } from '../src/pages/chatError'

const streamChatMock = vi.hoisted(() => vi.fn())
const fetchMessagesMock = vi.hoisted(() => vi.fn())
const getTopicMock = vi.hoisted(() => vi.fn())
const markReadMock = vi.hoisted(() => vi.fn())

vi.mock('../src/api/client', async () => {
  const actual = await vi.importActual<typeof import('../src/api/client')>('../src/api/client')
  return { ...actual, USE_API: true, streamChat: streamChatMock, fetchMessages: fetchMessagesMock, getTopic: getTopicMock, markRead: markReadMock }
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

function stubTerminalStream(chunks: ChatChunk[]) {
  streamChatMock.mockImplementation(async function* () {
    for (const chunk of chunks) yield chunk
  })
}

function stubThrowingStream(error: unknown) {
  streamChatMock.mockImplementation(async function* () {
    yield* []
    throw error
  })
}

function stubAbortableStream() {
  streamChatMock.mockImplementation(async function* (_topic: Topic, _question: string, signal: AbortSignal) {
    yield { text: '部分正文', done: false }
    await new Promise((_, reject) => {
      const abort = () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))
      if (signal.aborted) abort()
      else signal.addEventListener('abort', abort, { once: true })
    })
  })
}

let originalScrollIntoView: PropertyDescriptor | undefined

beforeEach(() => {
  vi.stubEnv('VITE_USE_API', '1')
  originalScrollIntoView = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollIntoView')
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, writable: true, value: vi.fn() })
  streamChatMock.mockReset()
  fetchMessagesMock.mockReset().mockResolvedValue({ messages: [], nextCursor: null })
  getTopicMock.mockReset().mockResolvedValue(topic)
  markReadMock.mockReset().mockResolvedValue({ curiosity: 0 })
})

afterEach(() => {
  if (originalScrollIntoView) Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', originalScrollIntoView)
  else delete (HTMLElement.prototype as { scrollIntoView?: unknown }).scrollIntoView
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

async function renderTopic({ strict = false }: { strict?: boolean } = {}) {
  vi.resetModules()
  const [{ TopicDetail }, { StoreProvider }] = await Promise.all([
    import('../src/pages/TopicDetail'),
    import('../src/state/store'),
  ])
  const tree = (
    <MemoryRouter initialEntries={['/topic/t-ai-cs']}>
      <StoreProvider>
        <Routes><Route path="/topic/:id" element={<TopicDetail />} /></Routes>
      </StoreProvider>
    </MemoryRouter>
  )
  render(strict ? <StrictMode>{tree}</StrictMode> : tree)
  await screen.findByText(topic.title)
}

function send(question: string) {
  const input = screen.getByPlaceholderText('输入你的问题')
  fireEvent.change(input, { target: { value: question } })
  fireEvent.click(screen.getByRole('button', { name: '发送' }))
  return input as HTMLInputElement
}

describe('chatErrorText 映射', () => {
  it.each([
    ['MODEL_NOT_CONFIGURED', '演示环境暂未开通人工智能回答'],
    ['MODEL_RESPONSE_FAILED', '回答生成失败，请重试'],
    ['CHAT_QUOTA', '今日追问次数已用完，明天再来吧'],
    ['CHAT_BUSY', '上一条还在回复中，请稍等'],
    ['NETWORK_ERROR', '网络异常，请检查连接后重试'],
    ['SESSION_EXPIRED', '登录已过期，请重新登录'],
    ['UNAUTHORIZED', '登录已过期，请重新登录'],
    ['TOPIC_NOT_FOUND', '话题不存在或已下线'],
    ['INVALID_INPUT', '输入内容不符合要求'],
    ['', '回复失败，请重试'],
    ['UNKNOWN_CODE', '回复失败，请重试'],
  ])('%s 返回固定文案', (code, text) => {
    expect(chatErrorText(code)).toBe(text)
  })
})

describe('聊天错误单处展示', () => {
  it('终端错误事件只在当前气泡显示一次映射文案，保留正文并隐藏引用', async () => {
    stubTerminalStream([
      { text: '部分正文', done: false },
      {
        text: '',
        done: true,
        citations: [{ sourceId: 's1', author: '后端老兵', url: 'https://www.zhihu.com/answer/1' }],
        error: { code: 'MODEL_NOT_CONFIGURED', message: 'LLM_BASE_URL=https://internal.example.com/v1' },
      },
    ])
    await renderTopic()
    const question = '这个专业还值得读吗？'
    const input = send(question)

    expect(await screen.findAllByText('演示环境暂未开通人工智能回答')).toHaveLength(1)
    expect(document.querySelectorAll('.chat-error-inline')).toHaveLength(1)
    expect(document.querySelector('.chat-error')).toBeNull()
    expect(screen.getByText('部分正文')).toBeTruthy()
    expect(document.querySelector('.citations')).toBeNull()
    expect(document.body.textContent).not.toContain('LLM_BASE_URL')
    await waitFor(() => expect(input.value).toBe(question))
  })

  it('请求异常路径保留 ApiError 错误码并只在当前气泡展示一次', async () => {
    const error = Object.assign(new Error('LLM_BASE_URL=https://internal.example.com/v1'), { code: 'MODEL_NOT_CONFIGURED' })
    stubThrowingStream(error)
    await renderTopic()
    send('为什么总说要终身学习？')

    expect(await screen.findAllByText('演示环境暂未开通人工智能回答')).toHaveLength(1)
    expect(document.querySelectorAll('.chat-error-inline')).toHaveLength(1)
    expect(document.querySelector('.chat-error')).toBeNull()
    expect(document.body.textContent).not.toContain('LLM_BASE_URL')
  })

  it('未知错误码只显示通用文案，不泄露原始 URL 或堆栈', async () => {
    const error = Object.assign(new Error('stack: https://internal.example.com/v1'), { code: 'UPSTREAM_WEIRD' })
    stubThrowingStream(error)
    await renderTopic()
    send('一个未知错误')

    expect(await screen.findAllByText('回复失败，请重试')).toHaveLength(1)
    expect(document.querySelectorAll('.chat-error-inline')).toHaveLength(1)
    expect(document.querySelector('.chat-error')).toBeNull()
    expect(document.body.textContent).not.toContain('internal.example.com')
    expect(document.body.textContent).not.toContain('stack:')
  })

  it('StrictMode 双执行 effect 后仍会结束 busy 并恢复问题', async () => {
    stubThrowingStream(Object.assign(new Error('upstream down'), { code: 'MODEL_RESPONSE_FAILED' }))
    await renderTopic({ strict: true })
    const question = 'StrictMode 下失败也要能继续问'
    const input = send(question)

    expect(await screen.findAllByText('回答生成失败，请重试')).toHaveLength(1)
    const button = screen.getByRole('button', { name: '发送' }) as HTMLButtonElement
    await waitFor(() => expect(button.querySelector('.spin')).toBeNull())
    expect(input.value).toBe(question)
  })

  it('abort 不制造错误气泡', async () => {
    const controller = new AbortController()
    vi.stubGlobal('AbortController', class { constructor() { return controller } })
    stubAbortableStream()
    await renderTopic()
    send('先问一半再取消')
    await screen.findByText('部分正文')
    const button = screen.getByRole('button', { name: '发送' }) as HTMLButtonElement
    controller.abort()
    await waitFor(() => expect(button.querySelector('.spin')).toBeNull())
    expect(screen.getByText('部分正文')).toBeTruthy()
    expect(document.querySelector('.chat-error-inline')).toBeNull()
    expect(document.querySelector('.chat-error')).toBeNull()
    expect(screen.queryByText('回复失败，请重试')).toBeNull()
  })

  it('历史加载错误与当前回复错误独立展示', async () => {
    vi.stubEnv('VITE_USE_API', '1')
    fetchMessagesMock.mockRejectedValue(new Error('history failed'))
    stubTerminalStream([
      { text: '', done: true, error: { code: 'MODEL_RESPONSE_FAILED', message: 'upstream down' } },
    ])
    await renderTopic()

    await screen.findByText('历史消息加载失败')
    send('历史失败后继续提问')
    expect(await screen.findAllByText('回答生成失败，请重试')).toHaveLength(1)
    expect(screen.getByText('历史消息加载失败')).toBeTruthy()
    expect(document.querySelectorAll('.chat-error-inline')).toHaveLength(1)
    expect(document.querySelector('.chat-error')).toBeNull()
  })
})
