import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { TOPICS } from '../src/api/mockData'
import type { StanceRecord } from '../src/types'

async function viewToday(records: StanceRecord[] = []) {
  vi.resetModules()
  vi.stubEnv('VITE_USE_API', '0')
  window.history.replaceState({}, '', '/')
  localStorage.setItem('kanshan-reader-v1', JSON.stringify({
    user: { nickname: '读者', guest: true }, interests: [], records, read: [], chats: {},
    settings: { voice: false }, curiosity: 0,
  }))
  const { default: App } = await import('../src/App')
  render(<App />)
  return screen.findByRole('region', { name: '今日精选' })
}

const previousRecord = (topic: (typeof TOPICS)[number]): StanceRecord => ({
  topicId: topic.id, topicTitle: topic.title, stanceId: 'undecided', stanceLabel: '还没想好',
  note: '', date: new Date().toISOString(), axis: 'undecided',
})

describe('工作区与今日话题', () => {
  it('只突出一条精选；切到搜索后共享主区域获得焦点，并标记所属导航入口', async () => {
    const selected = await viewToday()
    const feature = await within(selected).findByRole('link', { name: /查看观点/ })
    expect(feature.getAttribute('href')).toBe(`/topic/${TOPICS[0].id}`)
    expect(within(selected).getAllByRole('link')).toHaveLength(1)
    expect(screen.queryByText(/前端演示 · 授权/)).toBeNull()
    expect(within(feature).getByText('演示样例')).toBeTruthy()
    const main = screen.getByRole('main')
    expect(screen.getByRole('link', { name: '跳到主要内容' }).getAttribute('href')).toBe(`#${main.id}`)
    const nav = screen.getByRole('navigation', { name: '主导航' })
    expect(within(nav).getByRole('link', { name: '今日' }).getAttribute('aria-current')).toBe('page')

    await userEvent.click(screen.getByRole('link', { name: '搜索话题' }))
    await screen.findByRole('heading', { name: '搜索话题' })
    expect(document.activeElement).toBe(main)
    expect(screen.getByRole('main')).toBe(main)
    expect(within(nav).getByRole('link', { name: '问看山' }).getAttribute('aria-current')).toBe('location')
    expect(window.scrollTo).toHaveBeenCalledTimes(1)
  })

  it('已记下某个话题时突出尚未记录的内容', async () => {
    const first = await viewToday([previousRecord(TOPICS[0])])
    expect((await within(first).findByRole('link', { name: /查看观点/ })).getAttribute('href')).not.toBe(`/topic/${TOPICS[0].id}`)
  })

  it('没有尚未记录的推荐时，可回到今日第一条精选', async () => {
    const selected = await viewToday(TOPICS.map(previousRecord))
    expect((await within(selected).findByRole('link', { name: /回看观点/ })).getAttribute('href')).toBe(`/topic/${TOPICS[0].id}`)
  })
})
