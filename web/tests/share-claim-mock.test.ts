// 所属路径：分享认领流（mock 承接）
// 前置状态：mock 数据层（VITE_USE_API=0），localStorage 预置暂存的分享预表态，全程无网络
import { describe, expect, it, vi } from 'vitest'
import { encodeTopicShare } from '../src/api/client'
import { TOPICS } from '../src/api/mockData'

const PENDING_KEY = 'kanshan-pending-claim'

describe('分享认领流（mock 承接）', () => {
  it('访客暂存的预表态在登录后写入本地笔记，并跳转到分享的话题', async () => {
    vi.resetModules()
    vi.stubEnv('VITE_USE_API', '0')
    const { runPendingClaim } = await import('../src/pendingClaim')
    const topic = TOPICS.find((t) => t.id === 't-ai-cs')!
    const shareId = encodeTopicShare(topic)
    localStorage.setItem(PENDING_KEY, JSON.stringify({ shareId, stanceId: '依然值得' }))

    const saved: Array<{ topicId: string; stanceLabel: string }> = []
    const claimed = await runPendingClaim({
      setCuriosity: () => {},
      setRecords: () => {},
      saveStance: async (rec) => { saved.push({ topicId: rec.topicId, stanceLabel: rec.stanceLabel }) },
    })

    expect(claimed).toBe('t-ai-cs')
    expect(saved).toEqual([{ topicId: 't-ai-cs', stanceLabel: '依然值得' }])
    expect(localStorage.getItem(PENDING_KEY)).toBeNull()
  })

  it('选择还没想好时写入未表态记录', async () => {
    vi.resetModules()
    vi.stubEnv('VITE_USE_API', '0')
    const { runPendingClaim } = await import('../src/pendingClaim')
    const topic = TOPICS.find((t) => t.id === 't-ai-cs')!
    localStorage.setItem(PENDING_KEY, JSON.stringify({ shareId: encodeTopicShare(topic), stanceId: '__none' }))

    const saved: Array<{ stanceLabel: string; stanceId: string }> = []
    await runPendingClaim({
      setCuriosity: () => {},
      setRecords: () => {},
      saveStance: async (rec) => { saved.push({ stanceLabel: rec.stanceLabel, stanceId: rec.stanceId }) },
    })

    expect(saved).toEqual([{ stanceLabel: '还没想好', stanceId: 'undecided' }])
  })
})
