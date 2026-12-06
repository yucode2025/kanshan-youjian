// 所属路径：我的追问
// 前置状态：mock 数据层（VITE_USE_API=0，localStorage 预置聊天记录，全程无网络）
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'

const STORAGE_KEY = 'kanshan-reader-v1'
const topicId = 't-ai-cs'

describe('追问配对', () => {
  it('前一题失败时不会把后一题的回复配给它', async () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      user: { nickname: '测试', guest: true },
      interests: ['科技 AI', '社会观察'],
      records: [], read: [], curiosity: 0,
      settings: { voice: false },
      chats: {
        [topicId]: [
          { id: 'q1', role: 'user', content: '第一题', date: '2026-11-20T01:00:00.000Z' },
          { id: 'r1', role: 'kanshan', content: '', error: { code: 'ERROR', message: '失败' }, date: '2026-11-20T01:00:01.000Z' },
          { id: 'q2', role: 'user', content: '第二题', date: '2026-11-20T01:01:00.000Z' },
          { id: 'r2', role: 'kanshan', content: '第二题的回答', date: '2026-11-20T01:01:01.000Z' },
        ],
      },
    }))
    vi.resetModules()
    vi.stubEnv('VITE_USE_API', '0')
    const { StoreProvider } = await import('../src/state/store')
    const { Questions } = await import('../src/pages/Questions')

    render(
      <MemoryRouter>
        <StoreProvider>
          <Questions />
        </StoreProvider>
      </MemoryRouter>,
    )

    const first = screen.getByText('第一题').closest('.note-row') as HTMLElement
    const second = screen.getByText('第二题').closest('.note-row') as HTMLElement
    expect(first.textContent).not.toContain('第二题的回答')
    expect(second.textContent).toContain('第二题的回答')
  })
})
