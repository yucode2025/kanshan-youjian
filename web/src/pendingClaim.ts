import { USE_API, claimTopicShare, clearPendingClaim, decodeTopicShare, fetchNotes, readPendingClaim } from './api/client'
import { restoreDemoShare } from './api/demoTopics'
import type { StanceRecord } from './types'

interface Sync {
  setCuriosity: (n: number) => void
  setRecords: (records: StanceRecord[]) => void
  saveStance: (rec: Omit<StanceRecord, 'date'>) => Promise<void>
}

/**
 * 分享落地页预表态的承接：登录（或选完兴趣）后调用。
 * 认领成功返回应跳转的话题 id；没有暂存或失败时返回 null，调用方走默认导航。
 */
export async function runPendingClaim(sync: Sync): Promise<string | null> {
  const pending = readPendingClaim()
  if (!pending) return null
  if (!USE_API) return claimMock(pending, sync)
  try {
    const res = await claimTopicShare(pending.shareId, pending.stanceId)
    clearPendingClaim()
    sync.setCuriosity(res.curiosity)
    const notes = await fetchNotes().catch(() => null)
    if (notes) sync.setRecords(notes)
    return res.topic.id
  } catch {
    // 认领失败时保留暂存，用户下次登录或完成兴趣选择后可继续恢复。
    return null
  }
}

async function claimMock(pending: { shareId: string; stanceId?: string }, sync: Sync): Promise<string | null> {
  const card = decodeTopicShare(pending.shareId)
  const topic = card ? restoreDemoShare(card) : undefined
  clearPendingClaim()
  if (!topic) return null
  // mock 分享卡只携带立场名称，预表态以名称回传。
  const stance = topic.stances.find((s) => s.id === pending.stanceId || s.label === pending.stanceId)
  const undecided = pending.stanceId === 'undecided' || pending.stanceId === '__none'
  if (stance || undecided) {
    await sync.saveStance({
      topicId: topic.id,
      topicTitle: topic.title,
      stanceId: stance?.id ?? 'undecided',
      stanceLabel: stance?.label ?? '还没想好',
      note: '',
      axis: stance?.axis ?? 'undecided',
    })
  }
  return topic.id
}
