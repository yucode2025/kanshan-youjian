import { ArrowRight, LoaderCircle } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { USE_API, authGuest, claimTopicShare, clearPendingClaim, decodeTopicShare, fetchNotes, fetchTopicShare, friendlyMessage, stashPendingClaim } from '../api/client'
import { Kanshan } from '../components/Kanshan'
import { KanshanWordmark, TopicOrigin } from '../components/ReadingBrand'
import { SpectrumBar } from '../components/SpectrumBar'
import { usePageTitle } from '../hooks/usePageTitle'
import { runPendingClaim } from '../pendingClaim'
import { useStore } from '../state/context'
import type { Stance, StanceRecord, Topic } from '../types'

/** 单题分享落地页：预览题目与观点光谱，凭直觉预表态后一步进入话题并认领。 */
export function TopicSharePage() {
  const { id = '' } = useParams()
  return <TopicShareContent key={id} id={id} />
}

function TopicShareContent({ id }: { id: string }) {
  const nav = useNavigate()
  const store = useStore()
  const [picked, setPicked] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const mockCard = useMemo(() => (USE_API ? null : decodeTopicShare(id)), [id])
  const [shared, setShared] = useState<Topic | null>(null)
  const [loading, setLoading] = useState(USE_API)

  useEffect(() => {
    if (!USE_API) return
    let cancelled = false
    fetchTopicShare(id)
      .then((d) => { if (!cancelled) setShared(d.topic) })
      .catch((e) => { if (!cancelled) setError(friendlyMessage(e, '这张分享卡找不到了或已过期')) })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [id])

  const card = USE_API ? shared : mockCard
  usePageTitle(card ? card.title : '话题分享')

  const syncAfterClaim = async (curiosity: number) => {
    store.setCuriosity(curiosity)
    const notes = await fetchNotes().catch(() => null)
    if (notes) store.setRecords(notes as StanceRecord[])
  }

  const claimNow = async () => {
    setBusy(true)
    setError('')
    try {
      const res = await claimTopicShare(id, picked || undefined)
      clearPendingClaim()
      await syncAfterClaim(res.curiosity)
      nav(`/topic/${res.topic.id}`)
    } catch (e) {
      setError(friendlyMessage(e, '打开失败，请重试'))
      setBusy(false)
    }
  }

  const enterAsGuest = async () => {
    setBusy(true)
    setError('')
    stashPendingClaim(id, picked || undefined)
    try {
      const user = await authGuest()
      store.applySession(user, { newGuest: true })
    } catch {
      nav('/login')
      return
    }
    const target = await runPendingClaim(store)
    if (target) nav(`/topic/${target}`)
    else {
      setError('打开失败，请重试')
      setBusy(false)
    }
  }

  const options: Stance[] = USE_API
    ? (shared?.stances ?? [])
    : (mockCard?.stanceLabels.map((label) => ({ id: label, label, claim: '', evidence: '', share: 1, sources: [] })) ?? [])
  const undecided = USE_API ? 'undecided' : '__none'
  const pickedLabel = options.find((option) => option.id === picked)?.label
  const feedback = picked === undecided ? '已选「还没想好」。' : pickedLabel ? `已选「${pickedLabel}」。` : ''
  const stashSelection = () => stashPendingClaim(id, picked || undefined)

  return (
    <div className="app app--bare">
      <main className="page page--share entry-page">
        <header className="entry__masthead">
          <Link to="/"><KanshanWordmark /></Link>
          <span>朋友分享了一个话题</span>
        </header>

        {loading ? (
          <p className="loading-state" role="status">
            <LoaderCircle className="spin" size={20} aria-hidden="true" />
            正在打开话题分享…
          </p>
        ) : !card ? (
          <div className="empty-state empty-state--center">
            <Kanshan mood="surprised" size={84} />
            <h1 className="title">分享暂不可用</h1>
            <p className="muted">{error || '这张分享卡找不到了。'}</p>
            <Link to="/login" className="btn btn--primary">
              去看山有见
              <ArrowRight size={17} aria-hidden="true" />
            </Link>
          </div>
        ) : (
          <>
            <article aria-labelledby="share-topic-title">
              <div className="meta">
                <TopicOrigin provenance={shared?.provenance} />
                {card.category && <span className="tag">{card.category}</span>}
                {shared?.provenance === 'zhihu' && shared.heat && <span>{shared.heat}</span>}
              </div>
              <h1 className="display" id="share-topic-title">{card.title}</h1>
              {card.hook && <p className="lede">{card.hook}</p>}
            </article>

            {options.length > 0 && (
              <section className="section" aria-labelledby="share-views-title">
                <div className="section__head">
                  <h2 className="h2" id="share-views-title">大家在怎么想</h2>
                </div>
                <SpectrumBar
                  stances={options}
                  variant="lg"
                  showLegend
                  showPercent={Boolean(USE_API && shared && shared.answerCount > 0)}
                />
              </section>
            )}

            <section className="section" aria-labelledby="share-mine-title">
              <h2 className="h2" id="share-mine-title">你会站在哪一边？</h2>
              <p className="meta" style={{ marginBottom: '.85rem' }}>选填，不选也可以直接打开话题。</p>
              <fieldset disabled={busy}>
                <legend className="sr-only">你的看法（选填）</legend>
                <div className="choices">
                  {[...options, { id: undecided, label: '还没想好' }].map((option) => (
                    <button
                      key={option.id}
                      className="choice"
                      type="button"
                      aria-pressed={picked === option.id}
                      onClick={() => setPicked(option.id)}
                    >
                      <span className="choice__dot" aria-hidden="true" />
                      {option.label}
                    </button>
                  ))}
                </div>
              </fieldset>

              {feedback && <p className="meta" role="status" style={{ marginBottom: '.75rem' }}>{feedback}</p>}
              {error && <p className="notice notice--error" role="alert" style={{ marginBottom: '.75rem' }}>{error}</p>}

              <div className="actions entry-topic-actions">
                {!USE_API ? (
                  <Link to="/login" className="btn btn--primary btn--block primary" onClick={stashSelection}>
                    进入看山有见，记录我的看法
                    <ArrowRight size={17} aria-hidden="true" />
                  </Link>
                ) : (
                  <>
                    <button
                      type="button"
                      className="btn btn--primary btn--block primary"
                      onClick={() => void (store.user ? claimNow() : enterAsGuest())}
                      disabled={busy}
                    >
                      {busy && <LoaderCircle size={18} className="spin" aria-hidden="true" />}
                      {busy ? '正在打开…' : store.user ? '听听不同观点，记下我的看法' : '进入看山有见，记录我的看法'}
                      {!busy && <ArrowRight size={17} aria-hidden="true" />}
                    </button>
                    {!store.user && !busy && (
                      <Link to="/login" className="btn btn--quiet btn--block" onClick={stashSelection}>
                        已有账号，登录后继续
                      </Link>
                    )}
                  </>
                )}
              </div>
            </section>

            <p className="fineprint">
              {shared?.provenance === 'zhihu'
                ? '观点权重基于本次检索样本，不代表全体知乎用户支持率。进入后可以看到每条观点的出处。'
                : '演示样例 · 观点权重不代表真实统计。'}
            </p>
          </>
        )}
      </main>
    </div>
  )
}
