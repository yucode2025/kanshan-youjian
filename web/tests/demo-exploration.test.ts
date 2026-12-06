import { describe, expect, it, vi } from 'vitest'

async function boot() {
  vi.resetModules()
  vi.stubEnv('VITE_USE_API', '0')
  return import('../src/api/client')
}

describe('演示自由探索闭环', () => {
  it('用不同 ID 独立存储问题，刷新后仍能打开且不调用网络', async () => {
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    const api = await boot()
    const first = (await api.exploreQuestion('怎么主持读书会？')).topic!
    const second = (await api.exploreQuestion('怎么记讨论笔记？')).topic!
    expect(first.id).not.toBe(second.id)
    expect(first.id).not.toContain('读书会')
    expect((await (await boot()).getTopic(first.id))?.title).toBe(first.title)
    expect(fetch).not.toHaveBeenCalled()
  })

  it('清空存储后能认领探索分享并保留预表态，不采纳链接里的任意来源', async () => {
    const api = await boot()
    const first = (await api.exploreQuestion('读书会怎么选题？')).topic!
    const shareId = api.encodeTopicShare(first)
    localStorage.clear()
    const clean = await boot()
    const encoded = clean.decodeTopicShare(shareId)!
    expect(encoded.templateId).toBeTruthy()
    expect(await clean.getTopic(first.id)).toBeUndefined()
    clean.stashPendingClaim(btoa(encodeURIComponent(JSON.stringify({ ...encoded, sources: [{ url: 'https://untrusted.example' }] }))), '__none')
    const { runPendingClaim } = await import('../src/pendingClaim')
    const saveStance = vi.fn().mockResolvedValue(undefined)
    await expect(runPendingClaim({ setCuriosity: vi.fn(), setRecords: vi.fn(), saveStance })).resolves.toBe(first.id)
    expect(saveStance).toHaveBeenCalledWith(expect.objectContaining({ topicId: first.id, stanceLabel: '还没想好' }))
    const restored = await clean.getTopic(first.id)
    expect(restored?.title).toBe(first.title)
    expect(restored?.stances.flatMap(s => s.sources).every(source => new URL(source.url).hostname === 'www.zhihu.com')).toBe(true)
  })
})
