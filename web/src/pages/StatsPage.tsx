import { Flame } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { USE_API, fetchMyStats, type MyStats } from '../api/client'
import { MobileMasthead } from '../components/MobileTopBar'
import { PageHeader } from '../components/PageHeader'
import { usePageTitle } from '../hooks/usePageTitle'
import { useStore } from '../state/context'
import { lastDays, sameDay } from '../utils'

const FUNNEL_LABELS: Record<string, string> = {
  topicOpen: '读过话题',
  stanceSaved: '记下看法',
  questionSent: '追问看山',
  shareClicked: '分享交流',
}

/** 展示当前用户的阅读、表达与追问足迹。 */
export function StatsPage() {
  usePageTitle('思考足迹')
  const { records, read, chats } = useStore()
  const [stats, setStats] = useState<MyStats | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(USE_API)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (!USE_API) return
    let active = true
    fetchMyStats()
      .then((data) => { if (active) setStats(data) })
      .catch(() => { if (active) setError('加载数据失败') })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [attempt])

  const retry = () => {
    setLoading(true)
    setError('')
    setAttempt((n) => n + 1)
  }

  const allDates = [
    ...records.map((r) => r.date),
    ...Object.values(chats).flat().filter((m) => m.role === 'user').map((m) => m.date ?? ''),
  ].filter(Boolean)

  const days30 = lastDays(30)
  const dayLevels = days30.map((d) => {
    const count = allDates.filter((iso) => sameDay(iso, d.key)).length
    const level = count === 0 ? 0 : count === 1 ? 1 : count === 2 ? 2 : 3
    return { ...d, count, level }
  })

  let streak = 0
  for (let i = dayLevels.length - 1; i >= 0; i -= 1) {
    if (dayLevels[i].count > 0) streak += 1
    else if (i < dayLevels.length - 1) break
  }
  const activeDays = dayLevels.filter((d) => d.count > 0).length
  const localQuestions = Object.values(chats).flat().filter((m) => m.role === 'user').length

  const funnel = stats?.funnel
  const steps = funnel
    ? (['topicOpen', 'stanceSaved', 'questionSent', 'shareClicked'] as const).map((key) => ({
        key,
        label: FUNNEL_LABELS[key],
        value: funnel[key],
      }))
    : [
        { key: 'topicOpen', label: '读过话题', value: read.length },
        { key: 'stanceSaved', label: '记下看法', value: records.length },
        { key: 'questionSent', label: '追问看山', value: localQuestions },
      ]
  const maxVal = Math.max(1, ...steps.map((s) => s.value))

  return (
    <div className="page page--hastop">
      <MobileMasthead />
      <PageHeader title="思考足迹" subtitle="近 30 天的阅读、表达与交流。只有你自己能看到。" />

      {error && (
        <p className="notice notice--error" role="alert" style={{ marginBottom: '1rem' }}>
          {error}
          <button type="button" className="btn btn--quiet" onClick={retry}>重试</button>
        </p>
      )}

      {loading && !error ? (
        <p className="loading-state" role="status">正在加载数据…</p>
      ) : (
        <>
          <div className="figures streak" role="group" aria-label="这个月的节奏">
            <div className="figure">
              <b><Flame size={22} className="streak__flame" aria-hidden="true" />{streak} 天</b>
              <span>连续来看话题</span>
            </div>
            <div className="figure">
              <b>{activeDays} 天</b>
              <span>近 30 天想过话题</span>
            </div>
            <div className="figure">
              <b>{records.length} 条</b>
              <span>记下的看法</span>
            </div>
          </div>

          <section className="section" aria-labelledby="funnel-title">
            <div className="section__head">
              <h2 className="h2" id="funnel-title">从读到记</h2>
              <span className="meta">{USE_API ? '近 30 天' : '当前设备演示统计'}</span>
            </div>
            <div
              className="funnel"
              role="img"
              aria-label={`从读到记：${steps.map((s) => `${s.label} ${s.value}`).join('，')}`}
            >
              {steps.map((s) => (
                <div key={s.key} className="funnel__row">
                  <span>{s.label}</span>
                  <div className="funnel__track">
                    <i style={{ width: `${s.value > 0 ? Math.max(6, Math.round((s.value / maxVal) * 100)) : 0}%` }} />
                  </div>
                  <b>{s.value}</b>
                </div>
              ))}
            </div>
          </section>

          <section className="section" aria-labelledby="heat-title">
            <div className="section__head">
              <h2 className="h2" id="heat-title">最近 30 天</h2>
              <span className="meta">{days30[0].full} 至 {days30[days30.length - 1].full}</span>
            </div>
            <div
              className="heat"
              role="img"
              aria-label={`最近 30 天里，有 ${activeDays} 天留下记录，共 ${records.length} 条看法，最近连续 ${streak} 天`}
            >
              {dayLevels.map((d) => (
                <i key={d.key} data-l={d.level} title={`${d.full}：${d.count} 条记录`} />
              ))}
            </div>
            <div className="heat-legend" aria-hidden="true">
              <span>少</span>
              <i />
              <i data-l="1" />
              <i data-l="2" />
              <i data-l="3" />
              <span>多</span>
            </div>
          </section>

          {!USE_API && (
            <p className="fineprint" style={{ marginTop: '1.5rem' }}>
              当前为本地演示模式，不会上报行为数据。<Link to="/" className="btn btn--quiet">回到今日话题</Link>
            </p>
          )}
        </>
      )}
    </div>
  )
}
