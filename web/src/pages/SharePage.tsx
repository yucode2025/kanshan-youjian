import { ArrowRight, LoaderCircle } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { USE_API, fetchShare, friendlyMessage } from '../api/client'
import { Kanshan } from '../components/Kanshan'
import { KanshanWordmark } from '../components/ReadingBrand'
import { usePageTitle } from '../hooks/usePageTitle'

interface Payload {
  n: string
  c: number
  l?: string
  s: string
}

function decode(id: string): Payload | null {
  try {
    const value = JSON.parse(decodeURIComponent(atob(id)))
    if (!value || typeof value.n !== 'string' || typeof value.c !== 'number' || typeof value.s !== 'string') return null
    return value
  } catch {
    return null
  }
}

/** 思考小记分享落地页。 */
export function SharePage() {
  const { id = '' } = useParams()
  return <ShareContent key={id} id={id} />
}

function ShareContent({ id }: { id: string }) {
  usePageTitle('思考小记分享')
  const [p, setP] = useState<Payload | null>(null)
  const [loading, setLoading] = useState(USE_API)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!USE_API) return
    let cancelled = false
    fetchShare(id)
      .then((d) => {
        if (!cancelled) setP({ n: d.nickname, c: d.count, l: '', s: d.summary })
      })
      .catch((e) => {
        if (!cancelled) setError(friendlyMessage(e, '分享卡不存在或已被撤销'))
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => { cancelled = true }
  }, [id])

  const display = USE_API ? p : decode(id)

  return (
    <div className="app app--bare">
      <main className="page page--share entry-page">
        <header className="entry__masthead">
          <Link to="/"><KanshanWordmark /></Link>
          <span>一周思考小记</span>
        </header>

        {loading ? (
          <p className="loading-state" role="status">
            <LoaderCircle size={20} className="spin" aria-hidden="true" />
            正在打开分享卡…
          </p>
        ) : display ? (
          <article className="stack">
            <h1 className="title">{display.n}的思考小记</h1>
            <div className="sharecard">
              <p className="sharecard__brand">
                <img src="/kanshan.png" alt="" width={24} height={34} />
                看山有见　本周思考小记
              </p>
              <div>
                <p className="sharecard__big">本周留下了 {display.c} 条想法</p>
                {display.s && <p className="sharecard__quote">{display.s}</p>}
              </div>
              <img className="sharecard__art" src="/kanshan.png" alt="" width={120} height={169} />
            </div>
            <div className="actions">
              <Link to="/login" className="btn btn--primary btn--block">
                浏览看山有见
                <ArrowRight size={17} aria-hidden="true" />
              </Link>
            </div>
          </article>
        ) : (
          <div className="empty-state empty-state--center">
            <Kanshan mood="surprised" size={84} />
            <h1 className="title">分享暂不可用</h1>
            <p className="muted">{error || '这张卡片找不到了。'}</p>
            <Link to="/login" className="btn btn--primary">
              浏览看山有见
              <ArrowRight size={17} aria-hidden="true" />
            </Link>
          </div>
        )}
      </main>
    </div>
  )
}
