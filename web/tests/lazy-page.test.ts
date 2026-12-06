import { describe, expect, it, vi } from 'vitest'
import { loadPage } from '../src/lazy'

describe('发布后的懒加载页面', () => {
  it('旧页面遇到失效资源时只刷新一次', async () => {
    const reload = vi.fn()
    void loadPage(() => Promise.reject(new TypeError('Failed to fetch dynamically imported module')), reload)
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce())
    expect(sessionStorage.getItem('kanshan-chunk-reload')).toBe('1')
    await expect(loadPage(() => Promise.reject(new TypeError('Failed to fetch dynamically imported module')), reload)).rejects.toThrow()
    expect(reload).toHaveBeenCalledOnce()
  })

  it('页面恢复后清除防重复标记', async () => {
    sessionStorage.setItem('kanshan-chunk-reload', '1')
    await expect(loadPage(() => Promise.resolve({ default: () => null }))).resolves.toBeTruthy()
    expect(sessionStorage.getItem('kanshan-chunk-reload')).toBeNull()
  })
})
