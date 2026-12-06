// 所属路径：陪伴体验
// 前置状态：mock 数据层（VITE_USE_API=0，localStorage 预置会话，全程无网络）
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import type { StanceRecord, User } from '../src/types'

const STORAGE_KEY = 'kanshan-reader-v1'
const user: User = { nickname: '认真思考者', guest: false, username: 'thinker' } as User

function seed(records: StanceRecord[] = []) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify({
    user,
    interests: ['科技 AI', '求学深造'],
    records, read: [], chats: {}, curiosity: 0,
    settings: { voice: false },
  }))
}

async function renderAt(path: string, element: 'topic' | 'shell') {
  vi.resetModules()
  vi.stubEnv('VITE_USE_API', '0')
  const { StoreProvider } = await import('../src/state/store')
  if (element === 'topic') {
    const { TopicDetail } = await import('../src/pages/TopicDetail')
    render(
      <MemoryRouter initialEntries={[path]}>
        <StoreProvider>
          <Routes><Route path="/topic/:id" element={<TopicDetail />} /></Routes>
        </StoreProvider>
      </MemoryRouter>,
    )
    return
  }
  const { TabBar } = await import('../src/components/TabBar')
  render(
    <MemoryRouter initialEntries={[path]}>
      <StoreProvider>
        <TabBar />
      </StoreProvider>
    </MemoryRouter>,
  )
}

describe('陪伴体验', () => {
  it('底部导航收敛为 4 个入口，“我的思考”在笔记、回顾、追问页高亮', async () => {
    seed()
    await renderAt('/notes', 'shell')
    const labels = screen.getAllByRole('link').map((a) => a.textContent)
    expect(labels).toEqual(['今日', '问看山', '我的思考', '我的'])
    expect(screen.getByRole('link', { name: '我的思考' }).className).toContain('active')
  })

  it('表态后光谱下方给出与之分歧最大的观点对照', async () => {
    seed([{ topicId: 't-ai-cs', topicTitle: 'AI 都能写代码了，现在读计算机专业还值得吗？', stanceId: 'a', stanceLabel: '依然值得', note: '', date: new Date().toISOString(), axis: 'for' }])
    await renderAt('/topic/t-ai-cs', 'topic')
    await screen.findByText('AI 都能写代码了，现在读计算机专业还值得吗？')
    await waitFor(() => expect(screen.getByText(/你的直觉接近「依然值得」/)).toBeTruthy())
    expect(screen.getByText(/与它分歧最大的是「不建议盲选」/)).toBeTruthy()
  })

  it('未表态时不展示对照提示', async () => {
    seed()
    await renderAt('/topic/t-ai-cs', 'topic')
    await screen.findByText('AI 都能写代码了，现在读计算机专业还值得吗？')
    expect(screen.queryByText(/你的直觉接近/)).toBeNull()
  })

  it('追问输入框为空时发送按钮禁用，输入后可以发送', async () => {
    seed()
    await renderAt('/topic/t-ai-cs', 'topic')
    await screen.findByText('AI 都能写代码了，现在读计算机专业还值得吗？')
    const user_ = userEvent.setup()
    const send = screen.getByRole('button', { name: '发送' }) as HTMLButtonElement
    expect(send.disabled).toBe(true)
    await user_.type(screen.getByPlaceholderText('输入你的问题'), '还有别的看法吗')
    expect(send.disabled).toBe(false)
  })
})
