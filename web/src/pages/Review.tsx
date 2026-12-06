import { Copy, Download, Share2 } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { USE_API, createShare, fetchWeeklyReview, friendlyMessage, track, type WeeklyReview } from '../api/client'
import { findDemoTopic } from '../api/demoTopics'
import { MobileMasthead } from '../components/MobileTopBar'
import { PageHeader } from '../components/PageHeader'
import { SpectrumBar } from '../components/SpectrumBar'
import { usePageTitle } from '../hooks/usePageTitle'
import { useStore } from '../state/context'
import { copyText, isThisWeek, lastDays, sameDay } from '../utils'

function weeklySummary(records: { stanceLabel: string; topicTitle: string }[]) {
  const undecided = records.filter((r) => r.stanceLabel === '还没想好').length
  if (records.length === 0) return '还没有留下想法。先听听不同的声音，遇到有感触的话题再记一笔。'
  if (undecided >= records.length / 2) return '这周，你为不同的看法留出了空间。还没想好，也值得记下来。'
  return `这周，你为 ${records.length} 个话题留下了想法。回头看看，有哪些观点值得再想一想？`
}

export function Review() {
  usePageTitle('本周回顾')
  const { records, read, chats } = useStore()
  const week = records.filter((r) => isThisWeek(r.date))
  const localQuestions = Object.values(chats).flat().filter((m) => m.role === 'user').length
  const [toast, setToast] = useState('')
  const [weekly, setWeekly] = useState<WeeklyReview | null>(null)
  const [weeklyError, setWeeklyError] = useState(false)
  const [reviewLoading, setReviewLoading] = useState(USE_API)
  const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  useEffect(() => () => clearTimeout(toastTimer.current), [])

  const loadWeekly = useCallback(() => {
    setReviewLoading(USE_API)
    setWeeklyError(false)
    track('review_open')
    if (USE_API) {
      fetchWeeklyReview()
        .then((r) => r && setWeekly(r))
        .catch(() => setWeeklyError(true))
        .finally(() => setReviewLoading(false))
    }
  }, [])

  useEffect(() => {
    loadWeekly()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadWeekly])

  const serverSummary = weekly?.summary ?? null
  const summary = serverSummary ?? weeklySummary(week)
  const shareSummary = weekly?.shareSummary ?? summary
  const readCount = USE_API ? (weekly?.stats.reads ?? 0) : read.length
  const questionCount = USE_API ? (weekly?.stats.questions ?? 0) : localQuestions

  const [shareUrl, setShareUrl] = useState('')
  const [createdShare, setCreatedShare] = useState<{ id: string; path: string } | null>(null)
  const [shareBusy, setShareBusy] = useState(false)

  useEffect(() => {
    setCreatedShare(null)
    if (USE_API) {
      setShareUrl('')
      return
    }
    const shareId = btoa(encodeURIComponent(JSON.stringify({ n: '一位好奇的读者', c: week.length, s: shareSummary })))
    setShareUrl(`${location.origin}/s/${encodeURIComponent(shareId)}`)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [week.length, shareSummary])

  const flash = (t: string) => {
    clearTimeout(toastTimer.current)
    setToast(t)
    toastTimer.current = setTimeout(() => setToast(''), 2200)
  }

  const ensureShare = async (): Promise<string> => {
    if (!USE_API) return shareUrl
    if (createdShare) return `${location.origin}${createdShare.path}`
    const created = await createShare(false)
    if (!created) throw new Error('分享创建失败')
    setCreatedShare(created)
    return `${location.origin}${created.path}`
  }

  const share = async () => {
    track('share_clicked')
    setShareBusy(true)
    try {
      const url = await ensureShare()
      if (!url) throw new Error('no-url')
      if (navigator.share) {
        try {
          await navigator.share({ title: '看山有见 · 我的思考小记', url })
        } catch (e) {
          if ((e as { name?: string }).name !== 'AbortError') {
            const copied = await copyText(url)
            flash(copied ? '链接已复制' : '复制失败，请手动复制链接')
          }
        }
      } else {
        const copied = await copyText(url)
        flash(copied ? '链接已复制' : '复制失败，请手动复制链接')
      }
    } catch (e) {
      flash(friendlyMessage(e, '分享失败，请重试'))
    } finally {
      setShareBusy(false)
    }
  }

  const copyLink = async () => {
    track('share_clicked')
    setShareBusy(true)
    try {
      const url = await ensureShare()
      if (!url) throw new Error('no-url')
      const copied = await copyText(url)
      flash(copied ? '链接已复制' : '复制失败，请手动复制链接')
    } catch (e) {
      flash(friendlyMessage(e, '复制失败，请重试'))
    } finally {
      setShareBusy(false)
    }
  }

  const saveImage = async () => {
    const canvas = document.createElement('canvas')
    canvas.width = 900
    canvas.height = 1000
    const ctx = canvas.getContext('2d')!
    const theme = getComputedStyle(document.documentElement)
    const color = (token: string, fallback: string) => theme.getPropertyValue(token).trim() || fallback
    ctx.fillStyle = color('--ui-wash', '#eaf2ff')
    ctx.fillRect(0, 0, 900, 1000)
    ctx.fillStyle = color('--ui-ink', '#1f231f')
    ctx.font = 'bold 40px sans-serif'
    ctx.fillText('看山有见 · 我的思考小记', 70, 100)
    ctx.font = '26px sans-serif'
    ctx.fillText('一位好奇的读者', 70, 165)
    try {
      const img = new Image()
      img.src = '/kanshan.png'
      await img.decode()
      ctx.drawImage(img, 350, 230, 200, 281)
    } catch { /* ignore */ }
    ctx.fillStyle = color('--ui-accent', '#005bd1')
    ctx.font = 'bold 48px sans-serif'
    ctx.fillText(`本周留下了 ${week.length} 条想法`, 70, 600)
    ctx.fillStyle = color('--ui-muted', '#5b6056')
    ctx.font = '25px sans-serif'
    const text = shareSummary
    for (let i = 0; i < text.length; i += 25) ctx.fillText(text.slice(i, i + 25), 70, 675 + Math.floor(i / 25) * 45)
    ctx.font = '20px sans-serif'
    ctx.fillText('看山有见 · 陪你形成自己的看法', 70, 920)
    const link = document.createElement('a')
    link.download = '看山有见-本周思考.png'
    link.href = canvas.toDataURL('image/png')
    link.click()
    flash('思考小记图片已生成')
  }

  const days = lastDays(7)
  const dayCounts = days.map((d) => ({ ...d, count: records.filter((r) => sameDay(r.date, d.key)).length }))
  const maxDayCount = Math.max(1, ...dayCounts.map((d) => d.count))

  return (
    <div className="page page--hastop">
      <MobileMasthead />
      <PageHeader title="本周回顾" meta={`${days[0].full} 至 ${days[days.length - 1].full}`} />

      {reviewLoading && <p className="loading-state" role="status">正在整理最近 7 天的记录…</p>}
      {weeklyError && (
        <p className="notice notice--error" role="alert" style={{ marginBottom: '1rem' }}>
          回顾加载失败，请重试。
          <button type="button" className="btn btn--quiet" onClick={loadWeekly}>重试</button>
        </p>
      )}

      <p className="statement">{summary}</p>

      <div className="figures">
        <div className="figure"><b>{week.length}</b><span>条想法</span></div>
        <div className="figure"><b>{readCount}</b><span>{USE_API ? '个话题读过（近 7 天）' : '个话题读过'}</span></div>
        <div className="figure"><b>{questionCount}</b><span>{USE_API ? '次追问（近 7 天）' : '次追问'}</span></div>
      </div>

      <section className="section" aria-labelledby="days-title">
        <div className="section__head">
          <h2 className="h2" id="days-title">想法留下的日子</h2>
        </div>
        <div
          className="chart"
          role="img"
          aria-label={`近 7 天想法分布：${dayCounts.map((d) => `周${d.weekday} ${d.count} 条`).join('，')}`}
        >
          {dayCounts.map((d) => (
            <div key={d.key} className="bar" data-v={d.count}>
              <b>{d.count}</b>
              <i style={{ height: d.count ? `${Math.max(18, Math.round((d.count / maxDayCount) * 85))}%` : '4px' }} />
              <span>{d.weekday}</span>
            </div>
          ))}
        </div>
      </section>

      <section className="section" aria-labelledby="pos-title">
        <div className="section__head">
          <h2 className="h2" id="pos-title">你在光谱上的位置</h2>
        </div>
        {week.length === 0 ? (
          <p className="muted">有了想记录的看法，它就会出现在这里。</p>
        ) : (
          <div className="rows positions">
            {week.map((r) => {
              const localTopic = findDemoTopic(r.topicId)
              return (
                <Link key={r.topicId} to={`/topic/${r.topicId}`} className="row">
                  <div className="row__body">
                    <h3 className="row__title">{r.topicTitle}</h3>
                    {localTopic && localTopic.stances.length > 0 && (
                      <SpectrumBar stances={localTopic.stances} selectedStanceId={r.stanceId} variant="row" />
                    )}
                    {r.note && <p className="muted">“{r.note}”</p>}
                  </div>
                  <p className="meta">你选了「{r.stanceLabel}」</p>
                </Link>
              )
            })}
          </div>
        )}
      </section>

      <section className="section" aria-labelledby="share-title">
        <div className="section__head">
          <h2 className="h2" id="share-title">分享这周的思考</h2>
          <span className="meta">公开卡片不含话题名、备注或追问原文</span>
        </div>
        <div className="sharecard">
          <p className="sharecard__brand">
            <img src="/kanshan.png" alt="" width={24} height={34} />
            看山有见　本周思考小记
          </p>
          <div>
            <p className="sharecard__big">本周留下了 {week.length} 条想法</p>
            <p className="sharecard__quote">{shareSummary}</p>
          </div>
          <img className="sharecard__art" src="/kanshan.png" alt="" width={120} height={169} />
        </div>
        <div className="actions">
          <button type="button" className="btn btn--primary" onClick={() => void share()} disabled={shareBusy || reviewLoading}>
            <Share2 size={17} aria-hidden="true" />
            {shareBusy ? '正在创建…' : '分享'}
          </button>
          <button type="button" className="btn btn--secondary" onClick={() => void copyLink()} disabled={shareBusy}>
            <Copy size={17} aria-hidden="true" />
            复制链接
          </button>
          <button type="button" className="btn btn--secondary" onClick={() => void saveImage()} disabled={shareBusy}>
            <Download size={17} aria-hidden="true" />
            保存图片
          </button>
        </div>
        <p className="fineprint" style={{ marginTop: '.75rem' }}>
          已创建的链接可在「我的 → 我的分享」随时查看和撤销。
        </p>
      </section>

      {toast && (
        <div className="toast-region" aria-live="polite">
          <div className="toast" role="status">{toast}</div>
        </div>
      )}
    </div>
  )
}
