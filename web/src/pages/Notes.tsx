import { ChevronRight } from 'lucide-react'
import { Link } from 'react-router-dom'
import { USE_API } from '../api/client'
import { findDemoTopic } from '../api/demoTopics'
import { MobileMasthead } from '../components/MobileTopBar'
import { PageHeader } from '../components/PageHeader'
import { SpectrumBar } from '../components/SpectrumBar'
import { usePageTitle } from '../hooks/usePageTitle'
import { useStore } from '../state/context'
import { axisClassFor, axisLabel, dayWithWeekday } from '../utils'

export function Notes() {
  usePageTitle('观点笔记')
  const { records } = useStore()

  const groups = records.reduce<Record<string, typeof records>>((acc, r) => {
    const k = dayWithWeekday(r.date)
    ;(acc[k] ??= []).push(r)
    return acc
  }, {})

  const counts = { for: 0, mixed: 0, against: 0, undecided: 0 }
  records.forEach((r) => {
    if (r.axis && r.axis in counts) counts[r.axis] += 1
  })
  const classified = counts.for + counts.mixed + counts.against + counts.undecided
  const segments = [
    { key: 'for', label: '支持', cls: 'ax-for', count: counts.for },
    { key: 'mixed', label: '看情况', cls: 'ax-mixed', count: counts.mixed },
    { key: 'against', label: '反对', cls: 'ax-against', count: counts.against },
    { key: 'undecided', label: '还没想好', cls: 'ax-undecided', count: counts.undecided },
  ]

  return (
    <div className="page page--hastop">
      <MobileMasthead />
      <PageHeader
        title="观点笔记"
        subtitle="你记下的每一条看法，连同当时的光谱。点开可以接着想。"
        meta={`共 ${records.length} 条看法`}
      />

      {classified > 0 && (
        <section className="lean" aria-labelledby="lean-title">
          <h2 className="h2" id="lean-title">你的倾向</h2>
          <div
            className="spectrum spectrum--lg"
            role="img"
            aria-label={`${classified} 条看法里，支持 ${counts.for} 条，看情况 ${counts.mixed} 条，反对 ${counts.against} 条${counts.undecided ? `，还没想好 ${counts.undecided} 条` : ''}`}
          >
            {segments.map((s) => s.count > 0 && (
              <i key={s.key} className={s.cls} style={{ width: `${(s.count / classified) * 100}%` }} />
            ))}
          </div>
          <div className="legend">
            {segments.filter((s) => s.key !== 'undecided' || s.count > 0).map((s) => (
              <span key={s.key}>
                <i className={s.cls} aria-hidden="true" />
                {s.label} <b>{s.count}</b>
              </span>
            ))}
          </div>
        </section>
      )}

      {records.length === 0 ? (
        <div className="empty-state">
          <p className="muted">还没有观点笔记。先去看看今天的热议吧。</p>
          <Link to="/" className="btn btn--primary">看看今日话题</Link>
        </div>
      ) : (
        Object.entries(groups).map(([day, list], gi) => (
          <section key={day} className="day" aria-labelledby={`day-${gi}`}>
            <h2 className="day__label" id={`day-${gi}`}>{day}</h2>
            {list.map((r) => {
              const localTopic = findDemoTopic(r.topicId)
              const live = USE_API || Boolean(localTopic)
              const axCls = axisClassFor(r.axis)
              const axText = axisLabel(r.axis)
              const body = (
                <>
                  <span className={`note__bar ${axCls}`} aria-hidden="true" />
                  <div className="note__body">
                    <h3 className="note__topic">{r.topicTitle}</h3>
                    <p className="note__text">
                      {r.note ? r.note : `没有补充，只选了「${r.stanceLabel}」。`}
                    </p>
                    {localTopic && localTopic.stances.length > 0 && (
                      <SpectrumBar stances={localTopic.stances} selectedStanceId={r.stanceId} variant="row" />
                    )}
                    <p className="note__foot">
                      <span className="pill"><i className={axCls} aria-hidden="true" />{r.stanceLabel}</span>
                      {axText && <span className="meta">{axText}</span>}
                    </p>
                  </div>
                  {live && <span className="row__trailing"><ChevronRight size={18} aria-hidden="true" /></span>}
                </>
              )
              return live ? (
                <Link key={r.topicId} to={`/topic/${r.topicId}`} className="note note-row">
                  {body}
                </Link>
              ) : (
                <div key={r.topicId} className="note note-row">
                  {body}
                </div>
              )
            })}
          </section>
        ))
      )}
    </div>
  )
}
