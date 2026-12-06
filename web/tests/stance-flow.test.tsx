// 所属路径：表态流
// 前置状态：游客 / 已登录 × mock 数据层（VITE_USE_API=0，localStorage 预置会话，全程无网络）
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import type { User } from '../src/types'

const STORAGE_KEY = 'kanshan-reader-v1'

function seedSession(user: User) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify({
    user,
    interests: ['科技 AI', '求学深造'],
    records: [], read: [], chats: {}, curiosity: 0,
    settings: { voice: false },
  }))
}

async function renderTopic(path = '/topic/t-ai-cs') {
  vi.resetModules()
  vi.stubEnv('VITE_USE_API', '0')
  const [{ TopicDetail }, { StoreProvider }] = await Promise.all([
    import('../src/pages/TopicDetail'),
    import('../src/state/store'),
  ])
  render(
    <MemoryRouter initialEntries={[path]}>
      <StoreProvider>
        <Routes>
          <Route path="/topic/:id" element={<TopicDetail />} />
        </Routes>
      </StoreProvider>
    </MemoryRouter>,
  )
}

describe.each([
  { label: '游客', user: { nickname: '路过的读者', guest: true } as User },
  { label: '已登录', user: { nickname: '认真思考者', guest: false, username: 'thinker' } as User },
])('表态流（$label 前置）', ({ user }) => {
  it('浏览话题 → 选择立场并记下笔记 → 界面进入已保存视图，好奇值与记录持久化', async () => {
    seedSession(user)
    await renderTopic()
    const user_ = userEvent.setup()

    await screen.findByText('AI 都能写代码了，现在读计算机专业还值得吗？')
    const viewpoints = screen.getByRole('heading', { name: '讨论中的观点' })
    const noteForm = screen.getByRole('heading', { name: '记录看法' })
    expect(viewpoints.compareDocumentPosition(noteForm) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()

    await user_.click(screen.getByRole('radio', { name: '依然值得' }))
    await user_.type(screen.getByLabelText('备注（选填）'), 'AI 是工具，基础更重要')
    await user_.click(screen.getByRole('button', { name: '记下我的看法' }))

    await screen.findByText(/已保存到观点笔记/)
    screen.getByText(/AI 是工具，基础更重要/)

    // store 300ms 防抖后持久化到 localStorage：记录存在且好奇值增加（markRead +2，表态 +5）
    await waitFor(() => {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}')
      expect(saved.records).toHaveLength(1)
      expect(saved.records[0]).toMatchObject({ topicId: 't-ai-cs', stanceId: 'a', note: 'AI 是工具，基础更重要' })
      expect(saved.curiosity).toBeGreaterThan(0)
    })
  })
})
