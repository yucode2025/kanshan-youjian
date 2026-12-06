import { ArrowRight, Check, ChevronRight, Flame, Info, LogIn, Search, SlidersHorizontal } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { fetchHot, fetchPreviewHot, friendlyMessage, getToday, track, USE_API, type PreviewHeadline } from '../api/client'
import { findDemoTopic } from '../api/demoTopics'
import { MobileMasthead } from '../components/MobileTopBar'
import { TopicOrigin } from '../components/ReadingBrand'
import { SpectrumBar } from '../components/SpectrumBar'
import { usePageTitle } from '../hooks/usePageTitle'
import { useStore } from '../state/context'
import type { StanceRecord, Topic } from '../types'
import { relativeDayLabel, todayLabel } from '../utils'

const INTERESTS_NUDGE_KEY = 'kanshan-interests-nudge'
const RESUME_HINT_KEY = 'kanshan:hint:resume'
const feedTime = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })

function FeatureTopic({ topic, record }: { topic: Topic; record?: StanceRecord }) {
  return (
    <Link to={`/topic/${topic.id}`} state={{ topic }} className="feature__link edition-feature">
      <div className="meta">
        <TopicOrigin provenance={topic.provenance} />
        {topic.category && <span className="tag">{topic.category}</span>}
        {topic.provenance === 'zhihu' && topic.heat && <span>{topic.heat}</span>}
        {topic.stances.length > 0 && (
          <span className="meta__note">
            {topic.answerCount > 0 ? `参考 ${topic.answerCount.toLocaleString('zh-CN')} 条回答，` : ''}
            整理出 {topic.stances.length} 种观点
          </span>
        )}
        {record && <span className="pill pill--done"><Check size={12} aria-hidden="true" />记过看法</span>}
      </div>
      <h3 className="display">{topic.title}</h3>
      {(record || topic.hook) && (
        <p className="lede">{record ? `你的看法：「${record.stanceLabel}」${record.note ? ` — ${record.note}` : ''}` : topic.hook}</p>
      )}
      <span className="feature__cta">
        {record ? '回看观点' : '查看观点'}
        <ArrowRight size={17} aria-hidden="true" />
      </span>
    </Link>
  )
}

function FeatureHot({ item, preview }: { item: PreviewHeadline; preview: boolean }) {
  return (
    <Link to={`/explore/hot/${encodeURIComponent(item.id)}`} className="feature__link edition-feature">
      <div className="meta">
        <TopicOrigin provenance="zhihu" />
        <span className="tag tag--rank"><Flame size={13} aria-hidden="true" />热榜第 1 位</span>
      </div>
      <h3 className="display">{item.title}</h3>
      <span className="feature__cta">
        {preview ? '登录后查看观点' : '查看观点'}
        <ArrowRight size={17} aria-hidden="true" />
      </span>
    </Link>
  )
}

export function Today({ preview = false }: { preview?: boolean }) {
  usePageTitle('今日话题')
  const { interests, read, records, setRead } = useStore()
  const [data, setData] = useState<Awaited<ReturnType<typeof getToday>> | null>(null)
  const [error, setError] = useState('')
  const [reloadKey, setReloadKey] = useState(0)
  const [hot, setHot] = useState<PreviewHeadline[] | null>(null)
  const [hotFailed, setHotFailed] = useState(false)
  const [nudgeOpen, setNudgeOpen] = useState(() => sessionStorage.getItem(INTERESTS_NUDGE_KEY) !== '1')
  const [resumeHintOpen, setResumeHintOpen] = useState(() => {
    try { return localStorage.getItem(RESUME_HINT_KEY) !== '1' } catch { return true }
  })

  const hideNudge = () => {
    sessionStorage.setItem(INTERESTS_NUDGE_KEY, '1')
    setNudgeOpen(false)
  }

  const hideResumeHint = () => {
    try { localStorage.setItem(RESUME_HINT_KEY, '1') } catch { /* 隐私模式忽略 */ }
    setResumeHintOpen(false)
  }

  useEffect(() => {
    if (preview) return
    let cancelled = false
    getToday(interests)
      .then((d) => {
        if (cancelled) return
        setError('')
        setData(d)
        if (d.read) setRead(d.read)
      })
      .catch((e) => {
        if (cancelled) return
        setError(friendlyMessage(e, '加载今日推荐失败'))
        setData({ picks: [], more: [] })
      })
    return () => { cancelled = true }
  }, [interests, setRead, reloadKey, preview])

  useEffect(() => {
    let cancelled = false
    const loadHot = USE_API ? fetchPreviewHot() : fetchHot(8)
    loadHot
      .then((items) => {
        if (cancelled) return
        setHot(items)
        setHotFailed(items.length === 0)
      })
      .catch(() => {
        if (cancelled) return
        setHot([])
        setHotFailed(true)
      })
    return () => { cancelled = true }
  }, [reloadKey])

  const updatedAt = data?.contentUpdatedAt ? new Date(data.contentUpdatedAt) : null
  const updatedTime = updatedAt && !Number.isNaN(updatedAt.getTime()) ? ` ${feedTime.format(updatedAt)}` : ''
  const expressed = data?.picks.filter((t) => records.some((r) => r.topicId === t.id)).length ?? 0
  const feature = USE_API ? undefined : data?.picks.find((t) => !records.some((r) => r.topicId === t.id)) ?? data?.picks[0]
  const related = USE_API ? [] : data?.picks.filter((t) => t.id !== feature?.id) ?? []
  const more = USE_API ? [] : data?.more ?? []
  const hotFeature = hot?.[0]
  const hotRelated = USE_API ? (hot?.slice(1, 3) ?? []) : []
  const hotAside = USE_API ? (hot?.slice(3, 8) ?? []) : (hot?.slice(0, 5) ?? [])

  const knownTopics = new Map<string, Topic>()
  data?.picks.forEach((t) => knownTopics.set(t.id, t))
  data?.more.forEach((t) => knownTopics.set(t.id, t))

  const latestMemory = !preview && records.length > 0 ? records[0] : undefined
  const resumeRecords = !preview ? records.slice(0, 3) : []
  const showInterestNudge = !preview && !interests.length && nudgeOpen

  useEffect(() => {
    if (preview || expressed !== 3) return
    const key = `kanshan-card-complete:${new Date().toDateString()}`
    if (localStorage.getItem(key)) return
    localStorage.setItem(key, '1')
    void track('card_complete')
  }, [expressed, preview])

  return (
    <div className="page page--wide page--hastop">
      <MobileMasthead hideSearch={preview} />

      <header className="masthead">
        <div>
          <p className="masthead__date">
            <span>{todayLabel()}</span>
            <span className="live">
              <i className="live__dot" aria-hidden="true" />
              {USE_API ? '知乎实时热榜' : data?.contentDate ? `更新于 ${data.contentDate}${updatedTime}` : '每天，换一个角度看问题'}
            </span>
          </p>
          <h1>今日话题</h1>
        </div>
        {preview ? (
          <Link to="/login" className="btn btn--secondary">
            <LogIn size={16} aria-hidden="true" />
            使用知乎登录
          </Link>
        ) : (
          <Link to="/search" className="btn btn--secondary only-desktop">
            <Search size={16} aria-hidden="true" />
            搜索话题
          </Link>
        )}
      </header>

      <section className="feature" aria-labelledby="edition-feature-heading">
        <h2 className="sr-only" id="edition-feature-heading">{USE_API ? '今日热议' : '今日精选'}</h2>
        {USE_API && hotFeature ? (
          <FeatureHot item={hotFeature} preview={preview} />
        ) : (USE_API ? hot === null : !data) ? (
          <p className="loading-state" role="status">正在加载今日话题…</p>
        ) : feature ? (
          <FeatureTopic topic={feature} record={records.find((r) => r.topicId === feature.id)} />
        ) : (
          <div className="empty-state">
            {USE_API ? (
              <p className="notice notice--error" role="alert">知乎热榜暂时走丢了，稍后再来看看。</p>
            ) : error ? (
              <p className="notice notice--error" role="alert">{error}</p>
            ) : (
              <p className="muted">今天还没有推荐话题。</p>
            )}
            {USE_API || error ? (
              <button type="button" className="btn btn--secondary" onClick={() => { setError(''); setData(null); setHot(null); setReloadKey((k) => k + 1) }}>
                重新加载
              </button>
            ) : (
              <Link className="btn btn--primary" to="/explore">去问看山</Link>
            )}
          </div>
        )}
        {(USE_API ? hotFeature : feature) && (
          <img className="feature__illustration" src="/ridge-study.svg" alt="" width={720} height={450} fetchPriority="low" />
        )}
      </section>

      {latestMemory && (
        <aside className="memory" aria-labelledby="memory-title">
          <h2 className="memory__kicker" id="memory-title">
            <img src="/kanshan.png" alt="" width={24} height={34} />
            看山记得
          </h2>
          <p className="memory__text">
            {relativeDayLabel(latestMemory.date)}，你在「{latestMemory.topicTitle}」里选了「{latestMemory.stanceLabel}」
            {latestMemory.previousStanceLabel && latestMemory.previousStanceLabel !== latestMemory.stanceLabel
              ? `（此前是「${latestMemory.previousStanceLabel}」）`
              : ''}
            。
          </p>
          {latestMemory.note && <blockquote className="memory__quote">{latestMemory.note}</blockquote>}
          <Link className="btn btn--quiet" to={USE_API || findDemoTopic(latestMemory.topicId) ? `/topic/${latestMemory.topicId}` : '/notes'}>
            回到这个话题
            <ChevronRight size={16} aria-hidden="true" />
          </Link>
        </aside>
      )}

      <div className="edition">
        <div className="edition__main">
          {resumeRecords.length > 0 && (
            <section className="section" aria-labelledby="resume-title">
              <div className="section__head">
                <h2 className="h2" id="resume-title">继续想</h2>
                <span className="meta">你记过想法的 {records.length} 个话题</span>
              </div>
              {resumeHintOpen && (
                <p className="hint">
                  <Info size={16} aria-hidden="true" />
                  <span>记过想法的话题会留在这里，看山帮你记得，方便回来接着想。</span>
                  <button type="button" className="hint__close" onClick={hideResumeHint}>知道了</button>
                </p>
              )}
              <div className="rows">
                {resumeRecords.map((rec) => {
                  const topic = knownTopics.get(rec.topicId) ?? findDemoTopic(rec.topicId)
                  const href = USE_API || topic ? `/topic/${rec.topicId}` : '/notes'
                  return (
                    <Link key={rec.topicId} to={href} state={topic ? { topic } : undefined} className="row">
                      <div className="row__body">
                        <h3 className="row__title">{rec.topicTitle}</h3>
                        {topic && topic.stances.length > 0 && (
                          <SpectrumBar stances={topic.stances} selectedStanceId={rec.stanceId} variant="row" />
                        )}
                        <p className="meta">
                          <span>你选了「{rec.stanceLabel}」</span>
                          <span>{relativeDayLabel(rec.date)}</span>
                        </p>
                      </div>
                      <span className="row__trailing"><ChevronRight size={18} aria-hidden="true" /></span>
                    </Link>
                  )
                })}
              </div>
            </section>
          )}

          {hotRelated.length > 0 && (
            <section className="section" aria-labelledby="hot-related-title">
              <div className="section__head">
                <h2 className="h2" id="hot-related-title">继续探索</h2>
                <span className="meta">同一世界，不同视角</span>
              </div>
              <div className="rows">
                {hotRelated.map((item) => (
                  <Link key={item.id} to={`/explore/hot/${encodeURIComponent(item.id)}`} className="row">
                    <div className="row__body">
                      <h3 className="row__title">{item.title}</h3>
                      <p className="muted">看看不同观点与原文依据</p>
                      <p className="meta"><TopicOrigin provenance="zhihu" /><span>知乎热榜</span></p>
                    </div>
                    <span className="row__trailing"><ChevronRight size={18} aria-hidden="true" /></span>
                  </Link>
                ))}
              </div>
            </section>
          )}

          {(related.length > 0 || more.length > 0) && (
            <section className="section" aria-labelledby="picks-title">
              <div className="section__head">
                <h2 className="h2" id="picks-title">其他精选</h2>
                <span className="meta">{interests.length ? '按你的兴趣挑选' : '同一世界，不同视角'}</span>
              </div>
              <div className="rows">
                {[...related, ...more].map((topic) => {
                  const rec = records.find((r) => r.topicId === topic.id)
                  const seen = read.includes(topic.id)
                  return (
                    <Link key={topic.id} to={`/topic/${topic.id}`} state={{ topic }} className="row">
                      <div className="row__body">
                        <h3 className="row__title">{topic.title}</h3>
                        {topic.hook && <p className="muted">{topic.hook}</p>}
                        <p className="meta">
                          {topic.category && <span className="tag">{topic.category}</span>}
                          {topic.provenance === 'zhihu' && topic.heat && <span>{topic.heat}</span>}
                          {topic.stances.length > 0 && <span>{topic.stances.length} 种观点</span>}
                          {rec ? <span className="pill pill--done"><Check size={12} aria-hidden="true" />记过看法</span> : seen ? <span>已读</span> : null}
                        </p>
                      </div>
                      <span className="row__trailing"><ChevronRight size={18} aria-hidden="true" /></span>
                    </Link>
                  )
                })}
              </div>
            </section>
          )}
        </div>

        <aside className="edition__aside" aria-label="热榜与偏好">
          <section aria-labelledby="edition-hot-heading">
            <div className="section__head">
              <h2 className="aside-title" id="edition-hot-heading">{USE_API ? '更多热议' : '此刻热榜'}</h2>
              <span className="meta">
                <span className="live"><i className="live__dot" aria-hidden="true" />{USE_API ? '实时' : '样例'}</span>
              </span>
            </div>
            {hot === null ? (
              <p className="loading-state" role="status">看山正在找今天的热议…</p>
            ) : hotAside.length > 0 ? (
              <ol className="hotlist">
                {hotAside.map((item, index) => (
                  <li key={item.id}>
                    <Link className="hotlist__item" to={`/explore/hot/${encodeURIComponent(item.id)}`}>
                      <b className="hotlist__rank">{USE_API ? index + 4 : index + 1}</b>
                      <span className="hotlist__body">
                        <span className="hotlist__title">{item.title}</span>
                        <span className="hotlist__meta"><span>点开整理不同观点</span></span>
                      </span>
                      <ChevronRight size={16} aria-hidden="true" />
                    </Link>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="fineprint" role="status">{hotFailed && USE_API ? '热榜暂时走丢了，稍后再来看看。' : '前面就是此刻的热议。'}</p>
            )}
            <Link to="/explore" className="btn btn--quiet hotlist__more">
              看整份热榜
              <ChevronRight size={16} aria-hidden="true" />
            </Link>
          </section>

          {showInterestNudge && (
            <section className="nudge-card" aria-labelledby="edition-interests-heading">
              <div className="meta">
                <SlidersHorizontal size={16} aria-hidden="true" />
                <h2 className="aside-title" id="edition-interests-heading">推荐偏好</h2>
              </div>
              <p>选几个感兴趣的领域，让看山的追问更贴近你；首页保持实时热榜顺序。</p>
              <div className="actions">
                <Link className="btn btn--secondary" to="/interests" aria-label="选兴趣">选择兴趣</Link>
                <button type="button" className="btn btn--quiet" onClick={hideNudge}>先不用</button>
              </div>
            </section>
          )}
        </aside>
      </div>
    </div>
  )
}
