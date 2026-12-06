// 横切关注点：SSE 解析器（追问链路的流式传输基础）
// 前置状态：API 数据层（VITE_USE_API=1，由 vite.config.ts test.env 注入），fetch 桩承接 SSE 字节流
import { describe, expect, it, vi } from 'vitest'
import { streamChat } from '../src/api/client'
import type { ChatChunk } from '../src/api/client'
import type { Topic } from '../src/types'

const topic = { id: 't-sse' } as Topic

const SEQUENCE: ChatChunk[] = [
  { text: '你好，', done: false },
  { text: '世界！', done: false },
  { text: '', done: true, citations: [{ sourceId: 's1', author: '甲', url: 'https://www.zhihu.com/answer/1' }] },
]

const SSE_TEXT = SEQUENCE.map(c => `data: ${JSON.stringify(c)}\n\n`).join('')

function stubSseFetch(parts: Uint8Array[]) {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(
    new ReadableStream({
      start(controller) {
        for (const part of parts) controller.enqueue(part)
        controller.close()
      },
    }),
    { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
  )))
}

async function collect(): Promise<ChatChunk[]> {
  const chunks: ChatChunk[] = []
  for await (const chunk of streamChat(topic, '怎么开始？')) chunks.push(chunk)
  return chunks
}

const encodeAll = () => new TextEncoder().encode(SSE_TEXT)

describe('SSE 解析器：跨 chunk 半帧处理', () => {
  it('整帧一次性到达：产出序列与输入完全等价', async () => {
    stubSseFetch([encodeAll()])
    expect(await collect()).toEqual(SEQUENCE)
  })

  it('半帧：按 3 字节边界切片（必然切断多字节字符），产出与整帧完全等价', async () => {
    const bytes = encodeAll()
    const parts: Uint8Array[] = []
    for (let i = 0; i < bytes.length; i += 3) parts.push(bytes.slice(i, i + 3))
    stubSseFetch(parts)
    expect(await collect()).toEqual(SEQUENCE)
  })

  it('多帧合并：无空行分隔的紧凑 data 行同样可解析', async () => {
    const compact = SEQUENCE.map(c => `data: ${JSON.stringify(c)}\n`).join('')
    stubSseFetch([new TextEncoder().encode(compact)])
    expect(await collect()).toEqual(SEQUENCE)
  })

  it('心跳行与无法解析的行被忽略，不影响有效帧序列', async () => {
    const withNoise = `data: ${JSON.stringify(SEQUENCE[0])}\n\n: heartbeat\n\ndata: {broken json\n\ndata: ${JSON.stringify(SEQUENCE[1])}\n\ndata: ${JSON.stringify(SEQUENCE[2])}\n\n`
    stubSseFetch([new TextEncoder().encode(withNoise)])
    expect(await collect()).toEqual(SEQUENCE)
  })

  it('连接在完成事件前断开时，不把半截回复标成成功', async () => {
    const truncated = `data: ${JSON.stringify(SEQUENCE[0])}\n\ndata: {"text":`
    stubSseFetch([new TextEncoder().encode(truncated)])
    const stream = streamChat(topic, '怎么开始？')
    expect((await stream.next()).value).toEqual(SEQUENCE[0])
    await expect(stream.next()).rejects.toMatchObject({ code: 'CHAT_INTERRUPTED' })
  })

  it('仍能读取没有终止换行但内容完整的完成事件', async () => {
    stubSseFetch([new TextEncoder().encode(SSE_TEXT.trimEnd())])
    expect(await collect()).toEqual(SEQUENCE)
  })

  it('HTTP 错误响应透传业务错误码', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(
      JSON.stringify({ error: { code: 'CHAT_QUOTA', message: 'quota' } }),
      { status: 429, headers: { 'Content-Type': 'application/json' } },
    )))
    await expect(collect()).rejects.toMatchObject({ code: 'CHAT_QUOTA', status: 429 })
  })
})
describe('阶段帧', () => {
  it('stage 帧不带正文，解析后原样透传且不改变文本序列', async () => {
    const stage = { text: '', done: false, stage: 'answering' }
    const body = `data: ${JSON.stringify(stage)}\n\n` + SSE_TEXT
    stubSseFetch([new TextEncoder().encode(body)])
    const chunks = await collect()
    expect(chunks[0]).toEqual(stage)
    expect(chunks.filter(c => !c.done).map(c => c.text).join('')).toBe('你好，世界！')
  })
})
