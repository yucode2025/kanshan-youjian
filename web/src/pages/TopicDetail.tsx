import { ArrowUp, Check, ChevronDown, ChevronLeft, Download, LoaderCircle, Pencil, Share2, Square, Volume2, VolumeX } from 'lucide-react'
import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { Link, useLocation, useNavigate, useNavigationType, useParams } from 'react-router-dom'
import { USE_API, createTopicShare, deleteTopicShare, encodeTopicShare, fetchMessages, friendlyMessage, getTopic, streamChat, track } from '../api/client'
import { CitedText } from '../components/CitedText'
import { hasInlineCitation } from '../components/citations'
import { Kanshan, KanshanSays } from '../components/Kanshan'
import { MobileTopicBar } from '../components/MobileTopBar'
import { TopicOrigin } from '../components/ReadingBrand'
import { SpectrumBar } from '../components/SpectrumBar'
import { ZhihuAnswer } from '../components/ZhihuAnswer'
import { usePageTitle } from '../hooks/usePageTitle'
import { useStore } from '../state/context'
import type { Mood, Topic } from '../types'
import { copyText, newId, relativeDayLabel, stanceAxisClass, stanceHex, wrapText } from '../utils'
import { chatErrorText } from './chatError'

export function TopicDetail() {
  const { id = '' } = useParams()
  return <TopicDetailPage key={id} id={id} />
}

function TopicDetailPage({ id }: { id: string }) {
  const nav = useNavigate()
  const location = useLocation()
  const navigationType = useNavigationType()
  const store = useStore()
  const preview = (location.state as { topic?: Topic } | null)?.topic
  const stateTopic = preview?.id === id && (!USE_API || navigationType !== 'POP') ? preview : undefined
  const [topic, setTopic] = useState<Topic | null | undefined>(stateTopic ?? undefined)
  const [error, setError] = useState('')
  const [toast, setToast] = useState('')
  const [shareBusy, setShareBusy] = useState(false)
  const [createdShare, setCreatedShare] = useState<{ id: string; url: string } | null>(null)
  const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  usePageTitle(topic ? topic.title : '话题详情')

  useEffect(() => () => clearTimeout(toastTimer.current), [])

  const flash = useCallback((t: string) => {
    clearTimeout(toastTimer.current)
    setToast(t)
    toastTimer.current = setTimeout(() => setToast(''), 3000)
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    const load = stateTopic ? Promise.resolve(stateTopic) : getTopic(id, controller.signal)
    load
      .then((t) => {
        if (controller.signal.aborted) return
        setTopic(t ?? null)
        if (t) {
          void store.markRead(t.id).catch(() => {})
          track('topic_open', { topicId: t.id })
        }
      })
      .catch((e) => {
        if (controller.signal.aborted) return
        setError(friendlyMessage(e, '加载话题失败'))
        setTopic(null)
      })
    return () => controller.abort()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, stateTopic])

  if (topic === undefined) {
    return (
      <div className="page page--reading center-col" role="status">
        <LoaderCircle className="spin" size={24} aria-hidden="true" />
        <p className="muted">正在打开话题…</p>
      </div>
    )
  }

  if (topic === null) {
    return (
      <div className="page page--reading">
        <section className="empty-state" aria-labelledby="missing-topic-title">
          <h1 className="title" id="missing-topic-title">暂时无法打开这篇话题</h1>
          <KanshanSays mood="surprised" size={44}>{error || '回首页看看其他讨论吧。'}</KanshanSays>
          <Link to="/" className="btn btn--primary">回到今日话题</Link>
        </section>
      </div>
    )
  }

  const my = store.records.find((r) => r.topicId === topic.id)

  const goBack = () => {
    if (window.history.state?.idx > 0 || navigationType === 'PUSH') nav(-1)
    else nav('/', { replace: true })
  }

  const savePoster = async () => {
    const canvas = document.createElement('canvas')
    canvas.width = 900
    canvas.height = 1100
    const ctx = canvas.getContext('2d')
    if (!ctx) return flash('当前浏览器无法生成海报')
    const theme = getComputedStyle(document.documentElement)
    const paper = theme.getPropertyValue('--ui-paper').trim() || '#faf9f6'
    const ink = theme.getPropertyValue('--ui-ink').trim() || '#1f231f'
    const accent = theme.getPropertyValue('--ui-accent').trim() || '#005bd1'
    const muted = theme.getPropertyValue('--ui-muted').trim() || '#5b6056'
    const serif = theme.getPropertyValue('--ui-serif').trim() || 'serif'
    ctx.fillStyle = paper
    ctx.fillRect(0, 0, 900, 1100)
    ctx.fillStyle = accent
    ctx.font = '24px system-ui, sans-serif'
    ctx.fillText('看山有见  /  话题阅读', 70, 70)
    ctx.fillStyle = ink
    ctx.font = `bold 36px ${serif}`
    const lines = wrapText(ctx, topic.title, 760).slice(0, 3)
    lines.forEach((line, i) => ctx.fillText(line, 70, 138 + i * 52))
    let y = 138 + lines.length * 52 + 60
    ctx.font = '24px system-ui, sans-serif'
    ctx.fillStyle = muted
    ctx.fillText('观点光谱 · 本次样本的相对覆盖', 70, y)
    y += 30
    const segments = topic.stances.map((s) => Math.round((s.share / 100) * 760))
    topic.stances.forEach((_, i) => {
      ctx.fillStyle = stanceHex(i)
      ctx.fillRect(70 + segments.slice(0, i).reduce((sum, w) => sum + w, 0), y, segments[i], 36)
    })
    y += 80
    ctx.font = '26px sans-serif'
    topic.stances.forEach((s, i) => {
      ctx.fillStyle = stanceHex(i)
      ctx.fillRect(70, y + i * 48 - 18, 14, 14)
      ctx.fillStyle = ink
      ctx.fillText(`${s.label} · ${s.share}%`, 100, y + i * 48, 690)
    })
    if (my) {
      ctx.fillStyle = accent
      ctx.font = 'bold 26px system-ui, sans-serif'
      ctx.fillText(`我此刻的看法：${my.stanceLabel}`, 70, y + topic.stances.length * 48 + 30, 520)
    }
    try {
      const img = new Image()
      img.src = '/kanshan.png'
      await img.decode()
      ctx.drawImage(img, 600, 740, 230, 323)
    } catch {
      /* 海报仍可保存，缺少看山形象 */
    }
    ctx.fillStyle = muted
    ctx.font = '20px system-ui, sans-serif'
    ctx.fillText('看山有见 · 看懂热议，记下自己的看法', 70, 1040)
    const link = document.createElement('a')
    link.download = `看山有见-${topic.id}.png`
    link.href = canvas.toDataURL('image/png')
    link.click()
    flash('话题海报已保存')
  }

  const share = async () => {
    setShareBusy(true)
    try {
      const text = my
        ? `关于「${topic.title}」，我目前的看法是「${my.stanceLabel}」。也想听听你怎么想。`
        : `「${topic.title}」这个话题值得一起聊聊，你怎么看？`
      let url: string
      if (USE_API) {
        const created = await createTopicShare(topic.id)
        url = `${window.location.origin}${created.path}?utm_source=share&utm_medium=topic_card`
        setCreatedShare({ id: created.id, url })
      } else {
        url = `${window.location.origin}/t/${encodeURIComponent(encodeTopicShare(topic))}?utm_source=share&utm_medium=topic_card`
        setCreatedShare(null)
      }
      if (navigator.share) {
        try {
          await navigator.share({ title: topic.title, text, url })
        } catch (err) {
          if ((err as { name?: string }).name !== 'AbortError') {
            const copied = await copyText(`${text}\n${url}`)
            flash(copied ? '邀请链接已复制' : '复制失败，请手动复制链接')
          }
        }
      } else {
        const copied = await copyText(`${text}\n${url}`)
        flash(copied ? '邀请链接已复制' : '复制失败，请手动复制链接')
      }
      void track('share_clicked', { topicId: topic.id, props: { kind: 'topic' } })
    } catch (err) {
      flash(friendlyMessage(err, '分享失败，请重试'))
    } finally {
      setShareBusy(false)
    }
  }

  const revoke = async () => {
    if (!createdShare) return
    setShareBusy(true)
    try {
      await deleteTopicShare(createdShare.id)
      setCreatedShare(null)
      flash('分享已撤销，原链接现在无法打开')
    } catch (err) {
      flash(friendlyMessage(err, '撤销失败，请稍后重试'))
    } finally {
      setShareBusy(false)
    }
  }

  return (
    <article className="page page--reading page--hastop reading-topic" aria-labelledby="reading-topic-title">
      <MobileTopicBar title={topic.title} onBack={goBack} onShare={() => void share()} shareBusy={shareBusy} />

      <div className="topic__toolbar">
        <button type="button" className="btn btn--quiet only-desktop" onClick={goBack}>
          <ChevronLeft size={18} aria-hidden="true" />
          返回
        </button>
        <div className="reading-share">
          <div className="reading-share-controls">
            <button type="button" className="btn btn--secondary" onClick={() => void share()} disabled={shareBusy}>
              {shareBusy ? <LoaderCircle size={16} className="spin" aria-hidden="true" /> : <Share2 size={16} aria-hidden="true" />}
              {my ? '邀请朋友聊聊' : '分享这个话题'}
            </button>
            <button type="button" className="icon-btn icon-btn--outline" onClick={() => void savePoster()} aria-label="保存话题海报" title="保存话题海报">
              <Download size={18} aria-hidden="true" />
            </button>
          </div>
          {createdShare && (
            <button type="button" className="btn btn--quiet" onClick={() => void revoke()} disabled={shareBusy}>
              撤销这次分享
            </button>
          )}
        </div>
      </div>

      <header className="topic__hero">
        <div className="meta">
          <TopicOrigin provenance={topic.provenance} />
          {topic.category && <span className="tag">{topic.category}</span>}
          {topic.provenance === 'zhihu' && topic.heat && <span>{topic.heat}</span>}
          {topic.provenance === 'zhihu' && topic.answerCount > 0 && <span>参考 {topic.answerCount.toLocaleString('zh-CN')} 条回答</span>}
          {topic.provenance !== 'zhihu' && <span className="meta__note">回答和作者为演示样例，不代表真实知乎讨论。</span>}
        </div>
        <h1 className="display" id="reading-topic-title">{topic.title}</h1>
        {topic.hook && <p className="lede">{topic.hook}</p>}
      </header>

      <div className="topic">
        <div className="topic__main">
          <Intro topic={topic} />
          <Spectrum topic={topic} />
          <StancePicker topic={topic} />
        </div>
        <Chat topic={topic} />
      </div>

      {toast && (
        <div className="toast-region" aria-live="polite">
          <p className="toast reading-toast" role="status">{toast}</p>
        </div>
      )}
    </article>
  )
}

function Intro({ topic }: { topic: Topic }) {
  const { settings } = useStore()
  const [speaking, setSpeaking] = useState(false)

  useEffect(() => () => {
    if ('speechSynthesis' in window) speechSynthesis.cancel()
  }, [])

  const toggleSpeak = () => {
    if (!('speechSynthesis' in window)) return
    if (speaking) {
      speechSynthesis.cancel()
      setSpeaking(false)
      return
    }
    const u = new SpeechSynthesisUtterance(`${topic.hook}${topic.intro}`)
    u.lang = 'zh-CN'
    u.onend = () => setSpeaking(false)
    u.onerror = () => setSpeaking(false)
    speechSynthesis.cancel()
    setSpeaking(true)
    speechSynthesis.speak(u)
  }

  return (
    <section className="section" aria-labelledby="reading-intro-title">
      <div className="section__head">
        <h2 className="h2" id="reading-intro-title">话题背景</h2>
        {settings.voice && 'speechSynthesis' in window && (
          <button
            type="button"
            className="btn btn--quiet"
            onClick={toggleSpeak}
            aria-label={speaking ? '停止朗读' : '朗读话题解读'}
          >
            {speaking ? <VolumeX size={17} aria-hidden="true" /> : <Volume2 size={17} aria-hidden="true" />}
            {speaking ? '停止朗读' : '朗读'}
          </button>
        )}
      </div>
      <div className="prose">
        <p>{topic.intro}</p>
      </div>
    </section>
  )
}

function Spectrum({ topic }: { topic: Topic }) {
  const { records } = useStore()
  const my = records.find((r) => r.topicId === topic.id)
  const [open, setOpen] = useState<string | null>(my?.stanceId ?? null)
  const spectrumId = useId()
  const mine = my ? topic.stances.findIndex((s) => s.id === my.stanceId) : -1
  const others = topic.stances.map((s, i) => ({ s, i })).filter(({ i }) => i !== mine)
  const opposite = mine >= 0
    ? others.filter(({ s }) => s.axis && topic.stances[mine].axis && s.axis !== topic.stances[mine].axis && s.axis !== 'mixed')
      .sort((a, b) => b.s.share - a.s.share)[0]
    : undefined
  const contrast = opposite ?? others.sort((a, b) => b.s.share - a.s.share)[0]
  const hasSample = topic.answerCount > 0 && topic.stances.length > 0

  return (
    <section className="section" id="spectrum" aria-labelledby="reading-spectrum-title" tabIndex={-1}>
      <div className="section__head">
        <h2 className="h2" id="reading-spectrum-title">讨论中的观点</h2>
        <span className="meta">
          {hasSample
            ? (topic.provenance === 'zhihu' ? `百分比是 AI 根据本次检索的 ${topic.answerCount.toLocaleString('zh-CN')} 条回答估算的观点相对权重。` : '百分比来自演示样例。')
            : (topic.provenance === 'zhihu' ? '暂无可展示的样本权重' : `演示样例共 ${topic.stances.length} 种看法`)}
        </span>
      </div>

      {hasSample && (
        <SpectrumBar
          stances={topic.stances}
          selectedStanceId={my?.stanceId}
          variant="lg"
          showNeedle
          showLegend
          showPercent
        />
      )}

      {mine >= 0 && contrast && (
        <p className="notice notice--memory" role="status" style={{ marginTop: '1rem' }}>
          你的直觉接近「{topic.stances[mine].label}」。
          {opposite ? `与它分歧最大的是「${opposite.s.label}」，` : `可以对照一下「${contrast.s.label}」，`}先看看它的依据。
        </p>
      )}

      <div className="stances">
        {topic.stances.map((s, i) => {
          const isOpen = open === s.id
          const detailId = `${spectrumId}-${i}`
          const isMine = my?.stanceId === s.id
          return (
            <section key={s.id} className="stance">
              <h3>
                <button
                  type="button"
                  className="stance__head"
                  onClick={() => setOpen(isOpen ? null : s.id)}
                  aria-expanded={isOpen}
                  aria-controls={detailId}
                >
                  <span className={`stance__dot ${stanceAxisClass(topic.stances, i)}`} aria-hidden="true" />
                  <span className="stance__summary">
                    <span className="stance__label">
                      {s.label}
                      {isMine && <span className="pill pill--done">你的选择</span>}
                    </span>
                    {!isOpen && <span className="stance__claim-preview">{s.claim}</span>}
                  </span>
                  {hasSample && <span className="stance__pct">{s.share}%</span>}
                  <ChevronDown size={16} className="stance__chev" aria-hidden="true" />
                </button>
              </h3>
              <div className="stance__body" id={detailId} hidden={!isOpen}>
                {isOpen && (
                  <>
                    <p className="stance__claim">{s.claim}</p>
                    <p className="stance__evidence">
                      <b>依据：</b>
                      <CitedText text={s.evidence} citations={s.sources.map((source) => ({ sourceId: source.id, author: source.author, url: source.url }))} />
                    </p>
                    <div className="sources" aria-label="出处">
                      {s.sources.map((source) => <ZhihuAnswer key={source.id} source={source} isZhihu={topic.provenance === 'zhihu'} />)}
                    </div>
                  </>
                )}
              </div>
            </section>
          )
        })}
      </div>
    </section>
  )
}

function StancePicker({ topic }: { topic: Topic }) {
  const { records, saveStance } = useStore()
  const existing = records.find((r) => r.topicId === topic.id)
  const [editing, setEditing] = useState(!existing)
  const [pick, setPick] = useState(existing?.stanceId ?? '')
  const [note, setNote] = useState(existing?.note ?? '')
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState('')
  const headingRef = useRef<HTMLHeadingElement>(null)
  const focusOnChange = useRef(false)

  useEffect(() => {
    if (focusOnChange.current) {
      focusOnChange.current = false
      headingRef.current?.focus()
    }
  }, [editing])

  const options = [...topic.stances.map((s) => ({ id: s.id, label: s.label })), { id: 'undecided', label: '还没想好' }]

  const onOptionKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const keys = ['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp', 'Home', 'End']
    if (!keys.includes(event.key)) return
    event.preventDefault()
    const current = Math.max(options.findIndex((o) => o.id === pick), 0)
    const next = event.key === 'Home'
      ? 0
      : event.key === 'End'
        ? options.length - 1
        : event.key === 'ArrowRight' || event.key === 'ArrowDown'
          ? (current + 1) % options.length
          : (current - 1 + options.length) % options.length
    setPick(options[next].id)
    event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]')[next]?.focus()
  }

  const save = async () => {
    const label = options.find((o) => o.id === pick)?.label ?? ''
    const axis = pick === 'undecided' ? 'undecided' : (topic.stances.find((s) => s.id === pick)?.axis ?? undefined)
    setSaving(true)
    setSaveError('')
    try {
      await saveStance({ topicId: topic.id, topicTitle: topic.title, stanceId: pick, stanceLabel: label, note: note.trim(), axis })
      track('stance_saved', { topicId: topic.id, props: { stanceId: pick } })
      focusOnChange.current = true
      setEditing(false)
    } catch (error) {
      setSaveError(friendlyMessage(error, '保存失败，请重试；你的草稿仍保留在输入框中'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <section className="section" aria-labelledby="reading-stance-title">
      <div className="section__head">
        <h2 className="h2" id="reading-stance-title" ref={headingRef} tabIndex={-1}>记录看法</h2>
        <Link className="btn btn--quiet" to="/notes">全部笔记</Link>
      </div>

      {!editing && existing ? (
        <div className="stack">
          <div className="saved reading-saved">
            <div className="saved__lead">
              <Check size={19} className="saved__check" aria-hidden="true" />
              <div>
                <p>此刻的看法：<b>{existing.stanceLabel}</b></p>
                {existing.previousStanceLabel && existing.previousStanceLabel !== existing.stanceLabel && (
                  <p className="saved__moved">从「{existing.previousStanceLabel}」改为「{existing.stanceLabel}」。</p>
                )}
                {existing.note && <p className="saved__note">“{existing.note}”</p>}
                <p className="fineprint" role="status">已保存到观点笔记 · {relativeDayLabel(existing.date)}</p>
              </div>
            </div>
            <button
              type="button"
              className="icon-btn"
              onClick={() => { focusOnChange.current = true; setEditing(true) }}
              aria-label="修改看法"
              title="修改看法"
            >
              <Pencil size={17} aria-hidden="true" />
            </button>
          </div>
          <div className="actions">
            <a className="btn btn--quiet" href="#spectrum">查看其他观点</a>
            <a className="btn btn--quiet" href="#chat">继续追问</a>
          </div>
        </div>
      ) : (
        <div className="form">
          <p className="muted" id="reading-stance-hint">选一个接近你的看法。你也可以选「还没想好」。</p>
          <div className="choices" role="radiogroup" aria-label="此刻的看法" aria-describedby="reading-stance-hint" onKeyDown={onOptionKeyDown}>
            {options.map((o, i) => (
              <button
                key={o.id}
                type="button"
                className="choice"
                role="radio"
                aria-checked={pick === o.id}
                tabIndex={pick === o.id || (!pick && i === 0) ? 0 : -1}
                onClick={() => setPick(o.id)}
              >
                <span className="choice__dot" aria-hidden="true" />
                {o.label}
              </button>
            ))}
          </div>
          <div className="field">
            <label className="field__label" htmlFor="reading-stance-note">备注（选填）</label>
            <textarea
              id="reading-stance-note"
              className="textarea"
              rows={2}
              maxLength={500}
              placeholder="记下一点理由、疑问或感受（选填，最多 500 字）"
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </div>
          {saveError && <p className="notice notice--error" role="alert">{saveError}</p>}
          <div className="actions">
            <button type="button" className="btn btn--primary" disabled={!pick || saving} onClick={() => void save()}>
              {saving ? <LoaderCircle size={17} className="spin" aria-hidden="true" /> : <Check size={17} aria-hidden="true" />}
              {saving ? '正在保存…' : '记下我的看法'}
            </button>
            {existing && (
              <button type="button" className="btn btn--quiet" onClick={() => setEditing(false)}>取消</button>
            )}
          </div>
        </div>
      )}
    </section>
  )
}

function Chat({ topic }: { topic: Topic }) {
  const store = useStore()
  const { setChats, removeChats } = store
  const messages = store.chats[topic.id] ?? []
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [doneAnnouncement, setDoneAnnouncement] = useState('')
  const [historyLoading, setHistoryLoading] = useState(false)
  const [historyLoadingMore, setHistoryLoadingMore] = useState(false)
  const [historyError, setHistoryError] = useState('')
  const [nextCursor, setNextCursor] = useState<string | null>(null)
  const transcriptRef = useRef<HTMLDivElement>(null)
  const followReplyRef = useRef(true)
  const loadedHistoryRef = useRef('')
  const chatAbortRef = useRef<AbortController | null>(null)
  const mountedRef = useRef(true)
  const myStance = store.records.find((r) => r.topicId === topic.id)

  const loadInitialHistory = useCallback(async () => {
    if (!USE_API || loadedHistoryRef.current === topic.id) return
    loadedHistoryRef.current = topic.id
    setHistoryLoading(true)
    setHistoryError('')
    try {
      const page = await fetchMessages(topic.id)
      if (!mountedRef.current) return
      setChats(topic.id, page.messages)
      setNextCursor(page.nextCursor)
    } catch {
      setHistoryError('历史消息加载失败')
    } finally {
      setHistoryLoading(false)
    }
  }, [topic.id, setChats])

  useEffect(() => {
    let cancelled = false
    queueMicrotask(() => { if (!cancelled) void loadInitialHistory() })
    return () => { cancelled = true }
  }, [loadInitialHistory])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      chatAbortRef.current?.abort()
    }
  }, [])

  const loadMoreHistory = async () => {
    if (!nextCursor || historyLoadingMore) return
    setHistoryLoadingMore(true)
    setHistoryError('')
    try {
      const page = await fetchMessages(topic.id, nextCursor)
      if (!mountedRef.current) return
      setChats(topic.id, page.messages)
      setNextCursor(page.nextCursor)
    } catch {
      setHistoryError('更早消息加载失败')
    } finally {
      setHistoryLoadingMore(false)
    }
  }

  const challengeChips: string[] = []
  if (myStance && myStance.stanceId !== 'undecided') {
    const myAxis = topic.stances.find((s) => s.id === myStance.stanceId)?.axis
    const opposite = topic.stances.find((s) => s.axis && myAxis && s.axis !== myAxis && s.axis !== 'mixed')
    if (opposite) challengeChips.push(`替「${opposite.label}」说几句话`)
    challengeChips.push('我的看法还有哪些值得再想想的地方？')
  }

  const lastMessage = messages.at(-1)
  useEffect(() => {
    const transcript = transcriptRef.current
    if (transcript && lastMessage?.role === 'kanshan' && followReplyRef.current) {
      transcript.scrollTop = transcript.scrollHeight
    }
  }, [lastMessage])

  const stopChat = () => {
    chatAbortRef.current?.abort()
    chatAbortRef.current = null
    setBusy(false)
    setDoneAnnouncement('已停止生成回答')
  }

  const ask = async (q: string) => {
    const question = q.trim()
    if (!question || chatAbortRef.current) return
    followReplyRef.current = true
    setInput('')
    setDoneAnnouncement('')
    setBusy(true)
    const abort = new AbortController()
    chatAbortRef.current = abort
    const userId = newId()
    store.appendChat(topic.id, { id: userId, role: 'user', content: question })
    track('question_sent', { topicId: topic.id })
    const replyId = newId()
    store.appendChat(topic.id, { id: replyId, role: 'kanshan', content: '' })
    let text = ''
    let failed = false
    try {
      for await (const chunk of streamChat(topic, question, abort.signal)) {
        if (abort.signal.aborted) return
        text += chunk.text
        if (chunk.done) {
          failed = Boolean(chunk.error)
          if (chunk.userMessageId) store.updateChat(topic.id, userId, { id: chunk.userMessageId })
          store.updateChat(topic.id, replyId, {
            id: chunk.messageId ?? replyId,
            content: text,
            citations: chunk.citations,
            safety: chunk.safety,
            stage: undefined,
            error: chunk.error && { code: chunk.error.code, message: chatErrorText(chunk.error.code) },
          })
          if (!failed) setDoneAnnouncement('看山回复完成')
        } else {
          store.updateChat(topic.id, replyId, chunk.stage ? { stage: chunk.stage } : { content: text })
        }
        if (chunk.curiosity !== undefined) store.setCuriosity(chunk.curiosity)
      }
    } catch (e) {
      if (abort.signal.aborted) return
      failed = true
      const code = e && typeof e === 'object' && 'code' in e && typeof (e as { code?: unknown }).code === 'string'
        ? (e as { code: string }).code
        : e instanceof Error ? e.name : 'ERROR'
      store.updateChat(topic.id, replyId, { content: text, error: { code, message: chatErrorText(code) } })
    } finally {
      if (abort.signal.aborted && !mountedRef.current) removeChats(topic.id, [userId, replyId])
      if (chatAbortRef.current === abort) chatAbortRef.current = null
      if (mountedRef.current) {
        setBusy(false)
        if (failed) setInput((draft) => draft || question)
      }
    }
  }

  const moodFor = (i: number, safety?: boolean): Mood => (safety ? 'thinking' : busy && i === messages.length - 1 ? 'thinking' : 'happy')

  return (
    <aside className="companion card" id="chat" aria-labelledby="reading-chat-title" tabIndex={-1}>
      <div className="chat">
        <div className="chat__head">
          <Kanshan size={36} decorative />
          <h2 className="chat__title" id="reading-chat-title">追问看山</h2>
        </div>
        <p className="chat__intro">
          {!USE_API ? '这里显示模拟回答。' : topic.provenance === 'zhihu' ? '哪一点没说清？我会带着出处回答。' : '这是演示话题，AI 回答不附真实引用。'}
        </p>

        {USE_API && historyLoading && <p className="fineprint" role="status">正在加载对话记录…</p>}
        {USE_API && !historyLoading && historyError && (
          <div className="notice notice--error" role="alert">
            {historyError}
            <button type="button" className="btn btn--quiet" onClick={() => { loadedHistoryRef.current = ''; setNextCursor(null); void loadInitialHistory() }}>重试</button>
          </div>
        )}
        {USE_API && !historyLoading && nextCursor && (
          <button type="button" className="btn btn--quiet" onClick={() => void loadMoreHistory()} disabled={historyLoadingMore}>
            {historyLoadingMore ? '正在加载更早消息…' : '加载更早消息'}
          </button>
        )}

        {(challengeChips.length > 0 || topic.suggestions.length > 0) && (
          <div className="chips" role="group" aria-label="追问建议">
            {challengeChips.map((s) => (
              <button key={s} type="button" className="chip chip--challenge" disabled={busy} onClick={() => void ask(s)}>{s}</button>
            ))}
            {topic.suggestions.map((s) => (
              <button key={s} type="button" className="chip" disabled={busy} onClick={() => void ask(s)}>{s}</button>
            ))}
          </div>
        )}

        {messages.length > 0 && (
          <div
            className="chat__transcript reading-transcript"
            ref={transcriptRef}
            role="region"
            aria-label="对话记录"
            tabIndex={0}
            onScroll={(e) => {
              const { scrollHeight, scrollTop, clientHeight } = e.currentTarget
              followReplyRef.current = scrollHeight - scrollTop - clientHeight < 56
            }}
          >
            {messages.map((m, i) =>
              m.role === 'user' ? (
                <div key={m.id} className="msg msg--user reading-user-message">
                  <div className="msg__body">{m.content}</div>
                </div>
              ) : (
                <KanshanSays key={m.id} mood={m.error ? 'surprised' : moodFor(i, m.safety)} size={28}>
                  {m.content ? (
                    <CitedText text={m.content} citations={m.citations} />
                  ) : m.error ? null : m.stage ? (
                    <span className="muted">正在整理回答…</span>
                  ) : (
                    <LoaderCircle size={16} className="spin" aria-hidden="true" />
                  )}
                  {m.error && <span className="chat-error-inline" role="alert">{chatErrorText(m.error.code)}</span>}
                  {m.citations && !m.error && m.citations.some((citation) => !hasInlineCitation(m.content, m.citations ?? [], citation.sourceId)) && (
                    <span className="citations">
                      {m.citations.map((c, ci) => !hasInlineCitation(m.content, m.citations ?? [], c.sourceId) && (
                        <a key={c.sourceId} href={c.url} target="_blank" rel="noopener noreferrer">[{ci + 1}] @{c.author}</a>
                      ))}
                    </span>
                  )}
                </KanshanSays>
              ),
            )}
          </div>
        )}

        <form className="stack" onSubmit={(e) => { e.preventDefault(); void ask(input) }}>
          <label className="field__label" htmlFor="ask-input">你的追问</label>
          <div className="composer">
            <input
              id="ask-input"
              className="input"
              placeholder="输入你的问题"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              maxLength={200}
            />
            <button
              className="send reading-send"
              type="submit"
              disabled={busy || !input.trim()}
              aria-label="发送"
              title="发送"
            >
              {busy ? <LoaderCircle size={17} className="spin" aria-hidden="true" /> : <ArrowUp size={18} aria-hidden="true" />}
            </button>
          </div>
          {busy && (
            <div className="meta">
              <span role="status">看山正在回复…</span>
              <button type="button" className="btn btn--quiet" onClick={stopChat}>
                <Square size={14} aria-hidden="true" />
                停止生成
              </button>
            </div>
          )}
          {doneAnnouncement && <span className="sr-only" role="status">{doneAnnouncement}</span>}
        </form>
      </div>
    </aside>
  )
}
