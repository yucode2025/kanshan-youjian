import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { ShareManager } from '../src/components/ShareManager'

describe('历史分享管理', () => {
  it('加载分享并可撤销，确认框说明不会删除笔记', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.endsWith('/me/shares')) return Response.json({ shares: [{ id: 'r1', kind: 'review', title: '我的思考小记', path: '/s/r1', createdAt: '2026-12-01T00:00:00Z', expiresAt: '2027-03-01T00:00:00Z', expired: false }], topicShares: [{ id: 't1', kind: 'topic', title: '一个真实热议', path: '/t/t1', views: 3, createdAt: '2026-12-02T00:00:00Z', expiresAt: '2027-03-01T00:00:00Z', expired: false }] })
      if (url.endsWith('/topic-shares/t1') && init?.method === 'DELETE') return Response.json({ ok: true })
      return Response.json({ error: { code: 'NOT_FOUND', message: 'not stubbed' } }, { status: 404 })
    }))
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    render(<ShareManager />)
    expect(await screen.findByText('一个真实热议')).toBeTruthy()
    expect(screen.getByText(/3 次查看/)).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: '撤销分享：一个真实热议' }))
    expect(await screen.findByRole('status')).toHaveProperty('textContent', '分享已撤销，原链接已失效。')
    expect(screen.queryByText('一个真实热议')).toBeNull()
    expect(window.confirm).toHaveBeenCalledWith(expect.stringContaining('话题和笔记不会删除'))
  })
})
