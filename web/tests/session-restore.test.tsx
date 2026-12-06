import { render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { setToken, getToken } from '../src/api/client'
import { useStore } from '../src/state/context'
import { StoreProvider } from '../src/state/store'

function SessionStatus() {
  const { hydrated, user, records } = useStore()
  return <p>{hydrated ? `${user?.nickname ?? '需要登录'} · ${records.length} 条` : '恢复中'}</p>
}

function restoreSession() {
  render(<MemoryRouter><StoreProvider><SessionStatus /></StoreProvider></MemoryRouter>)
}

const expired = () => Response.json({ error: { code: 'SESSION_EXPIRED' } }, { status: 401 })

describe('恢复会话', () => {
  it('会话过期时退出恢复状态并清除失效 token', async () => {
    setToken('expired')
    const fetcher = vi.fn(async () => expired())
    vi.stubGlobal('fetch', fetcher)
    restoreSession()
    await screen.findByText('需要登录 · 0 条')
    expect(getToken()).toBeNull()
    expect(fetcher).toHaveBeenCalledTimes(1)
  })

  it('历史响应未返回时也能先显示已恢复的用户', async () => {
    setToken('valid')
    const notes = Promise.withResolvers<Response>()
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.endsWith('/me')) return Response.json({ user: { nickname: '阿青', interests: [], curiosity: 0, settings: {} } })
      if (url.endsWith('/notes')) return notes.promise
      return Response.json({ messages: [] })
    }))
    restoreSession()
    await screen.findByText('阿青 · 0 条')
    notes.resolve(Response.json({ records: [{ topicId: 't-1' }] }))
    await screen.findByText('阿青 · 1 条')
  })

  it('旧会话晚到的 401 不会清除新 token', async () => {
    setToken('old')
    const invalid = Promise.withResolvers<Response>()
    const fetcher = vi.fn(() => invalid.promise)
    vi.stubGlobal('fetch', fetcher)
    const { fetchMe } = await import('../src/api/client')
    const request = fetchMe()
    await waitFor(() => expect(fetcher).toHaveBeenCalledOnce())
    setToken('new')
    invalid.resolve(expired())
    await request
    expect(getToken()).toBe('new')
  })
})
