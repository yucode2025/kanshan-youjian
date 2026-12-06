import { ChevronRight, LoaderCircle, Search } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import { USE_API, exploreHotQuestion, exploreQuestion, fetchHot, fetchPreviewHot, friendlyMessage, track, type PreviewHeadline } from '../api/client'
import { Kanshan } from '../components/Kanshan'
import { MobileMasthead } from '../components/MobileTopBar'
import { TopicOrigin } from '../components/ReadingBrand'
import { usePageTitle } from '../hooks/usePageTitle'
import type { Topic } from '../types'

const EXAMPLES = ['年轻人该回老家还是留在大城市？', '考研二战值得吗？', '自由职业真的自由吗？', '35 岁转行来得及吗？']
  .map((title) => ({ id: title, title }))

/** 问看山：输入任意问题，现场生成观点光谱（真实知乎来源）。 */
export function Explore({ preview = false }: { preview?: boolean }) {
  const { hotId } = useParams()
  const { state, key } = useLocation()
  const initialQuestion = !preview && typeof state?.question === 'string' ? state.question.trim() : ''
  return <ExplorePage key={hotId ?? (initialQuestion ? key : 'manual')} preview={preview} hotId={hotId} initialQuestion={initialQuestion} />
}

function ExplorePage({ preview, hotId, initialQuestion }: { preview: boolean; hotId?: string; initialQuestion: string }) {
  usePageTitle('问看山')
  const startsSearching = Boolean(hotId || initialQuestion)
  const [question, setQuestion] = useState(initialQuestion)
  const [busy, setBusy] = useState(startsSearching)
  const [startedAt, setStartedAt] = useState(() => startsSearching ? Date.now() : 0)
  const [elapsed, setElapsed] = useState(0)
  const [error, setError] = useState('')
  const [crisisText, setCrisisText] = useState('')
  const [result, setResult] = useState<Topic | null>(null)
  const [hot, setHot] = useState<PreviewHeadline[] | null>(null)
  const [hotFailed, setHotFailed] = useState(false)
  const questionRef = useRef<HTMLInputElement>(null)
  const resultTitleRef = useRef<HTMLHeadingElement>(null)
  const busyRef = useRef(startsSearching)
  const abortRef = useRef<AbortController | null>(null)
  const nav = useNavigate()

  const openTopic = useCallback((topic: Topic) => {
    nav(`/topic/${topic.id}`, { state: { topic } })
  }, [nav])

  useEffect(() => {
    let active = true
    const loadHot = USE_API ? fetchPreviewHot() : fetchHot(10)
    loadHot
      .then((items) => {
        if (!active) return
        setHot(items)
        setHotFailed(items.length === 0)
        if (hotId) setQuestion((current) => current || items.find((item) => item.id === hotId)?.title || '')
      })
      .catch(() => {
        if (!active) return
        setHot([])
        setHotFailed(true)
      })
    return () => { active = false }
  }, [hotId])

  useEffect(() => {
    if (result) resultTitleRef.current?.focus()
    else if (error || crisisText) questionRef.current?.focus()
  }, [result, error, crisisText])

  const cancelSearch = () => {
    abortRef.current?.abort()
    abortRef.current = null
    busyRef.current = false
    setBusy(false)
    if (hotId) nav('/explore', { replace: true })
  }

  const ask = async (q: string) => {
    const questionText = q.trim()
    if (!questionText || busyRef.current) return
    if (preview) {
      nav('/login', { state: { returnTo: '/explore', question: questionText } })
      return
    }
    const controller = new AbortController()
    abortRef.current = controller
    busyRef.current = true
    setQuestion(questionText)
    setBusy(true)
    setStartedAt(Date.now())
    setElapsed(0)
    setError('')
    setCrisisText('')
    setResult(null)
    void track('question_sent', { props: { kind: 'explore' } })
    try {
      const res = await exploreQuestion(questionText, controller.signal)
      if (controller.signal.aborted) return
      if (res.crisis || !res.topic) {
        setCrisisText(res.content ?? '你现在的感受很重要。如果你可能马上伤害自己，请先联系身边信任的人或拨打当地急救电话。')
        return
      }
      openTopic(res.topic)
    } catch (e) {
      if (!controller.signal.aborted) setError(friendlyMessage(e, '生成失败，请换个问题或稍后再试'))
    } finally {
      if (abortRef.current === controller) abortRef.current = null
      busyRef.current = false
      setBusy(false)
    }
  }

  useEffect(() => {
    if (!hotId && !initialQuestion) return
    const controller = new AbortController()
    abortRef.current = controller
    const { signal } = controller
    const request = hotId ? exploreHotQuestion(hotId, signal) : exploreQuestion(initialQuestion, signal)
    void request.then((res) => {
      if (signal.aborted) return
      if (res.crisis || !res.topic) {
        setCrisisText(res.content ?? '你现在的感受很重要。如果你可能马上伤害自己，请先联系身边信任的人或拨打当地急救电话。')
        return
      }
      openTopic(res.topic)
    }).catch((e) => {
      if (!signal.aborted) setError(friendlyMessage(e, '生成失败，请换个问题或稍后再试'))
    }).finally(() => {
      if (signal.aborted) return
      if (abortRef.current === controller) abortRef.current = null
      busyRef.current = false
      setBusy(false)
    })
    void track('question_sent', { props: { kind: 'explore' } })
    return () => controller.abort()
  }, [hotId, initialQuestion, openTopic])

  useEffect(() => {
    if (!busy) return
    const timer = window.setInterval(() => setElapsed(Math.floor((Date.now() - startedAt) / 1000)), 1000)
    return () => window.clearInterval(timer)
  }, [busy, startedAt])

  const showPrompts = !busy && !result && !crisisText
  const hotPrompts = hot?.slice(0, 6) ?? []
  const loadingStage = !USE_API ? '正在载入演示结果…' : elapsed < 6 ? '正在检索知乎讨论' : elapsed < 18 ? '正在阅读不同回答' : '正在整理观点与来源'
  const loadingDetail = !USE_API ? '马上就好。' : elapsed < 6 ? '先看看大家正在怎样讨论这个问题。' : elapsed < 18 ? '不只看赞同与反对，也留意各自的理由。' : '把不同角度放在一起，来源也会一并保留。'

  return (
    <div className="page page--hastop">
      <MobileMasthead hideSearch={preview} />

      <header className="explore__hero">
        <h1 className="title">问看山</h1>
        <p className="lede" id="explore-question-hint">
          {USE_API ? '把一个正在争论的问题交给看山。它会把不同的观点和出处摆出来，不替你下结论。' : '演示模式使用本地样例，不会检索知乎。'}
        </p>

        <form className="stack" aria-labelledby="explore-question-label" onSubmit={(e) => { e.preventDefault(); void ask(question) }}>
          <label className="explore__label" id="explore-question-label" htmlFor="explore-question">你的问题</label>
          <div className="search">
            <div className="search__box">
              <Search size={18} className="search__icon" aria-hidden="true" />
              <input
                id="explore-question"
                ref={questionRef}
                className="input"
                aria-describedby="explore-question-hint"
                placeholder="比如：年轻人该回老家还是留在大城市？"
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                maxLength={200}
                disabled={busy}
              />
            </div>
            <button className="btn btn--primary" type="submit" disabled={busy || !question.trim()}>
              {busy && <LoaderCircle size={17} className="spin" aria-hidden="true" />}
              {busy ? '整理中…' : preview ? '登录后查找观点' : '查找观点'}
            </button>
          </div>
          {!preview && (
            <div>
              <Link to="/search" className="btn btn--quiet">
                搜索已有话题
                <ChevronRight size={16} aria-hidden="true" />
              </Link>
            </div>
          )}
        </form>
      </header>

      {busy && (
        <section className="working" role="status" aria-live="polite">
          <div className="working__mascot">
            <Kanshan mood="thinking" size={68} />
          </div>
          <h2 className="working__title">{loadingStage}</h2>
          <p className="working__step">{loadingDetail}</p>
          <div className="working__steps" aria-hidden="true">
            {['检索讨论', '阅读回答', '整理观点'].map((label, index) => (
              <span key={label} className={elapsed >= [0, 6, 18][index] ? 'active' : ''}>{label}</span>
            ))}
          </div>
          <div className="working__bar" aria-hidden="true"><i /></div>
          <div style={{ gridColumn: 2, marginTop: '.4rem' }}>
            <button type="button" className="btn btn--secondary" onClick={cancelSearch}>先不等了</button>
          </div>
        </section>
      )}

      {error && <p className="notice notice--error" role="alert" style={{ marginTop: '1rem' }}>{error}</p>}
      {crisisText && <p className="notice notice--memory" role="alert" style={{ marginTop: '1rem' }}>{crisisText}</p>}

      {result && (
        <section className="section" aria-labelledby="explore-result-title">
          <h2 className="h2" id="explore-result-title" ref={resultTitleRef} tabIndex={-1}>{result.title}</h2>
          <p className="meta" style={{ marginTop: '.5rem' }}>
            <TopicOrigin provenance={result.provenance} />
            <span>{result.stances.length} 个观点</span>
            {result.provenance === 'zhihu' && result.answerCount > 0 && <span>参考 {result.answerCount.toLocaleString('zh-CN')} 条回答</span>}
          </p>
          {result.hook && <p className="lede" style={{ marginTop: '.75rem' }}>{result.hook}</p>}
          <div className="actions" style={{ marginTop: '1rem' }}>
            <Link className="btn btn--primary" to={`/topic/${result.id}`} state={{ topic: result }}>
              查看观点与来源
              <ChevronRight size={16} aria-hidden="true" />
            </Link>
          </div>
        </section>
      )}

      {showPrompts && (
        <>
          {hotPrompts.length > 0 && (
            <section className="section" aria-labelledby="explore-hot">
              <div className="section__head">
                <h2 className="h2" id="explore-hot">{USE_API ? '知乎热议' : '演示话题'}</h2>
              </div>
              <ul className="rows explore__hot-list" role="list">
                {hotPrompts.map((item) => (
                  <li key={item.id}>
                    <Link className="row" to={`/explore/hot/${encodeURIComponent(item.id)}`}>
                      <span className="row__title">{item.title}</span>
                      <ChevronRight className="row__trailing" size={18} aria-hidden="true" />
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section className="section" aria-labelledby="explore-examples">
            <div className="section__head">
              <h2 className="h2" id="explore-examples">提问示例</h2>
              {hotFailed && USE_API && <span className="meta">知乎热榜暂不可用</span>}
            </div>
            <div className="chips">
              {EXAMPLES.map((item) => (
                <button key={item.id} className="chip" type="button" onClick={() => void ask(item.title)}>
                  {item.title}
                </button>
              ))}
            </div>
          </section>
        </>
      )}
    </div>
  )
}
