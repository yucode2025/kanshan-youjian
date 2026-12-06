import { BarChart3, CalendarDays, ChevronRight, MessageCircle, NotebookPen } from 'lucide-react'
import { Link } from 'react-router-dom'
import { MobileMasthead } from '../components/MobileTopBar'
import { PageHeader } from '../components/PageHeader'
import { usePageTitle } from '../hooks/usePageTitle'
import { useStore } from '../state/context'
import { isThisWeek, relativeDayLabel } from '../utils'

export function Thinking() {
  usePageTitle('我的思考')
  const { records, chats, read } = useStore()
  const questions = Object.values(chats).flat().filter((m) => m.role === 'user').length
  const week = records.filter((r) => isThisWeek(r.date)).length
  const latest = records[0]

  const collections = [
    {
      to: '/notes',
      title: '观点笔记',
      icon: NotebookPen,
      meta: [
        `${records.length} 条看法`,
        latest ? `最近记于 ${relativeDayLabel(latest.date)}` : '遇到有感触的话题再记一笔',
      ],
    },
    {
      to: '/questions',
      title: '我的追问',
      icon: MessageCircle,
      meta: [`${questions} 次提问`, '带着出处回答'],
    },
    {
      to: '/review',
      title: '本周回顾',
      icon: CalendarDays,
      meta: [`这周留下 ${week} 条想法`],
    },
    {
      to: '/stats',
      title: '思考足迹',
      icon: BarChart3,
      meta: [`已读 ${read.length} 个话题`],
    },
  ]

  return (
    <div className="page page--hastop">
      <MobileMasthead />
      <PageHeader title="我的思考" subtitle="你记下的看法、问过的问题，和这一周的回顾，都在这里。" />

      {latest && (
        <aside className="memory" aria-labelledby="thinking-memory-title">
          <p className="memory__kicker" id="thinking-memory-title">
            <img src="/kanshan.png" alt="" width={24} height={34} />
            看山记得
          </p>
          <p className="memory__text">
            {relativeDayLabel(latest.date)}，你在「{latest.topicTitle}」里选了「{latest.stanceLabel}」
            {latest.note ? `，写下“${latest.note.replace(/[。！!？?]$/, '')}”` : ''}。现在还这么想吗？
          </p>
          <Link className="btn btn--quiet" to="/review">
            看本周回顾
            <ChevronRight size={16} aria-hidden="true" />
          </Link>
        </aside>
      )}

      <nav aria-label="思考记录">
        <div className="rows entries">
          {collections.map(({ to, title, icon: Icon, meta }) => (
            <Link key={to} to={to} className="row row--entry">
              <span className="tile" aria-hidden="true"><Icon size={20} strokeWidth={1.8} /></span>
              <div className="row__body">
                <h2 className="row__title">{title}</h2>
                <p className="meta">
                  {meta.map((item) => <span key={item}>{item}</span>)}
                </p>
              </div>
              <span className="row__trailing"><ChevronRight size={18} aria-hidden="true" /></span>
            </Link>
          ))}
        </div>
      </nav>

      {records.length === 0 && (
        <p className="fineprint" style={{ marginTop: '1.25rem' }}>
          还没有观点笔记。<Link to="/" className="btn btn--quiet">浏览今日话题</Link>
        </p>
      )}
    </div>
  )
}
