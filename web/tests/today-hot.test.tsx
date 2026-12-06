import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

const hot = ['头条热议', '第二个热议', '第三个热议', '第四个热议'].map((title, index) => ({ id: String(index + 1), title }))

async function renderToday() {
  vi.resetModules()
  vi.stubEnv('VITE_USE_API', '1')
  window.history.replaceState({}, '', '/')
  localStorage.setItem('kanshan-token', 'hot-test-token')
  localStorage.setItem('kanshan-state-v1', JSON.stringify({ user: { nickname: '读者', guest: true }, interests: [], records: [], read: [], chats: {}, settings: { voice: false }, curiosity: 0 }))
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input)
    if (url.endsWith('/auth/providers')) return Response.json({ password: true, zhihu: false, zhihuRequired: false })
    if (url.endsWith('/api/me')) return Response.json({ user: { nickname: '读者', guest: true, interests: [], settings: { voice: false }, curiosity: 0 } })
    if (url.includes('/api/today')) return Response.json({ picks: [{ id: 'demo-new-field', title: '虚构样例', category: '职场成长', heat: '', hook: '虚构', intro: '', answerCount: 0, stances: [], suggestions: [], provenance: 'demo' }], more: [], read: [] })
    if (url.includes('/api/preview/hot')) return Response.json({ items: hot })
    return Response.json({ error: { message: 'not stubbed' } }, { status: 404 })
  }))
  const { default: App } = await import('../src/App')
  render(<App />)
}

describe('线上首页真实热榜', () => {
  it('用真实热议替换公共虚构样例，并进入对应探索', async () => {
    await renderToday()
    expect(await screen.findByRole('heading', { name: '头条热议' })).toBeTruthy()
    expect(screen.queryByText('虚构样例')).toBeNull()
    expect(screen.queryByText('演示样例')).toBeNull()
    expect(screen.getByRole('link', { name: /头条热议/ }).getAttribute('href')).toBe('/explore/hot/1')
    expect(screen.getByText('更多热议')).toBeTruthy()
    expect(screen.getByText('第四个热议')).toBeTruthy()
  })
})
