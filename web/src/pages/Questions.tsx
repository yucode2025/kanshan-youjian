import { ChevronRight, MessageCircle } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { USE_API } from '../api/client'
import { findDemoTopic } from '../api/demoTopics'
import { CitedText } from '../components/CitedText'
import { KanshanSays } from '../components/Kanshan'
import { MobileMasthead } from '../components/MobileTopBar'
import { PageHeader } from '../components/PageHeader'
import { usePageTitle } from '../hooks/usePageTitle'
import { useStore } from '../state/context'
import type { Citation } from '../types'
import { formatDate } from '../utils'

interface QaEntry {
  topicId: string
  topicTitle: string
  question: string
  answer: string
  citations?: Citation[]
  date: string
  live: boolean
}

/** 汇总所有话题下的追问记录，按时间倒序排列。 */
export function Questions() {
  usePageTitle('我的追问')
  const { chats, records, loadMessageHistory } = useStore()
  const [historyStatus, setHistoryStatus] = useState<'loading' | 'ready' | 'error'>(USE_API ? 'loading' : 'ready')
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (!USE_API) return
    let active = true
    void loadMessageHistory()
      .then(() => { if (active) setHistoryStatus('ready') })
      .catch(() => { if (active) setHistoryStatus('error') })
    return () => { active = false }
  }, [loadMessageHistory, attempt])

  const titles = new Map(records.map((record) => [record.topicId, record.topicTitle]))
  const entries: QaEntry[] = Object.entries(chats).flatMap(([topicId, msgs]) => {
    const localTopic = findDemoTopic(topicId)
    const title = titles.get(topicId) ?? localTopic?.title ?? (USE_API ? '历史话题' : '已下线的话题')
    const live = USE_API || Boolean(localTopic)
    const out: QaEntry[] = []
    let current: QaEntry | undefined
    for (const message of msgs) {
      if (message.role === 'user') {
        current = { topicId, topicTitle: title, question: message.content, answer: '', date: message.date ?? '', live }
        out.push(current)
      } else if (current && !current.answer && message.role === 'kanshan' && message.content) {
        current.answer = message.content
        current.citations = message.citations
      }
    }
    return out
  })
  entries.sort((a, b) => (b.date || '').localeCompare(a.date || ''))

  return (
    <div className="page page--hastop">
      <MobileMasthead />
      <PageHeader
        title="我的追问"
        subtitle="你问过的，和看山带着出处给出的回答。"
        meta={historyStatus === 'ready' ? `共 ${entries.length} 条追问` : undefined}
      />

      {historyStatus === 'loading' && <p className="loading-state" role="status">正在加载追问记录…</p>}
      {historyStatus === 'error' && (
        <p className="notice notice--error" role="alert">
          追问记录暂时未加载。
          <button type="button" className="btn btn--quiet" onClick={() => { setHistoryStatus('loading'); setAttempt((n) => n + 1) }}>重试</button>
        </p>
      )}

      {historyStatus === 'ready' && entries.length === 0 ? (
        <div className="empty-state">
          <KanshanSays mood="curious" size={44}>读到好奇或不太认同的地方，可以和看山聊聊。你的追问会收在这里。</KanshanSays>
          <Link to="/" className="btn btn--primary">看看今日话题</Link>
        </div>
      ) : (
        entries.map((e, i) => (
          <article key={`${e.topicId}-${i}`} className="qa note-row" aria-labelledby={`qa-${i}`}>
            <h2 className="qa__topic" id={`qa-${i}`}>
              <MessageCircle size={17} aria-hidden="true" />
              <span>{e.topicTitle}</span>
            </h2>
            <div className="msg msg--user">
              <div className="msg__body">{e.question}</div>
            </div>
            {e.answer && (
              <KanshanSays mood="happy" size={28}>
                <CitedText text={e.answer} citations={e.citations} />
              </KanshanSays>
            )}
            <div className="qa__foot">
              <span className="meta">{e.date ? formatDate(e.date) : '最近追问'}</span>
              {e.live && (
                <Link to={`/topic/${e.topicId}`} className="btn btn--quiet note-row">
                  回到这个话题
                  <ChevronRight size={16} aria-hidden="true" />
                </Link>
              )}
            </div>
          </article>
        ))
      )}
    </div>
  )
}
