import { Check, ChevronRight, LoaderCircle, Search, SearchX } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { searchTopics } from '../api/client'
import { MobileMasthead } from '../components/MobileTopBar'
import { PageHeader } from '../components/PageHeader'
import { usePageTitle } from '../hooks/usePageTitle'
import { useStore } from '../state/context'
import type { Topic } from '../types'

const EXAMPLES = ['AI', '副业', '租房', '熬夜', '香港', '转行', '定居']

export function SearchPage() {
  usePageTitle('搜索话题')
  const [params, setParams] = useSearchParams()
  const q = params.get('q') ?? ''
  const [draft, setDraft] = useState<{ q: string; text: string }>({ q, text: q })
  const input = draft.q === q ? draft.text : q
  const { records } = useStore()
  const [res, setRes] = useState<{ key: string; list: Topic[]; error: boolean } | null>(null)
  const [attempt, setAttempt] = useState(0)
  const seq = useRef(0)

  useEffect(() => {
    if (!q.trim()) return
    const my = ++seq.current
    searchTopics(q)
      .then((list) => {
        if (seq.current === my) setRes({ key: q, list, error: false })
      })
      .catch(() => {
        if (seq.current === my) setRes({ key: q, list: [], error: true })
      })
  }, [q, attempt])

  const loading = !!q.trim() && res?.key !== q
  const results = res?.key === q ? res.list : null
  const error = res?.key === q && res.error

  return (
    <div className="page page--hastop">
      <MobileMasthead hideSearch />

      <PageHeader title="搜索话题">
        <form
          className="search"
          role="search"
          onSubmit={(e) => {
            e.preventDefault()
            setParams(input.trim() ? { q: input.trim() } : {})
          }}
        >
          <div className="search__box">
            <Search size={18} className="search__icon" aria-hidden="true" />
            <input
              className="input"
              type="search"
              aria-label="话题关键词"
              placeholder="搜索话题、关键词…"
              value={input}
              onChange={(e) => setDraft({ q, text: e.target.value })}
              maxLength={50}
            />
          </div>
          <button className="btn btn--primary" type="submit" disabled={!input.trim()}>
            搜索
          </button>
        </form>
      </PageHeader>

      {!q.trim() && (
        <section className="section" aria-labelledby="search-examples-title">
          <div className="section__head">
            <h2 className="h2" id="search-examples-title">搜索示例</h2>
          </div>
          <div className="chips">
            {EXAMPLES.map((k) => (
              <button key={k} type="button" className="chip" onClick={() => setParams({ q: k })}>
                {k}
              </button>
            ))}
          </div>
        </section>
      )}

      {loading && (
        <p className="loading-state" role="status">
          <LoaderCircle className="spin" size={20} aria-hidden="true" />
          正在搜索…
        </p>
      )}

      {q.trim() && results !== null && !loading && (
        <>
          {error ? (
            <p className="notice notice--error" role="alert">
              搜索暂时不可用，请稍后再试。
              <button type="button" className="btn btn--quiet" onClick={() => setAttempt((n) => n + 1)}>重新搜索</button>
            </p>
          ) : (
            <p className="meta" role="status" style={{ marginBottom: '.75rem' }}>
              找到 {results.length} 个和「{q}」有关的话题
            </p>
          )}
          {!error && results.length === 0 ? (
            <div className="empty-state">
              <SearchX size={36} className="muted" aria-hidden="true" />
              <p className="muted">没有找到「{q}」相关的话题，换个关键词试试，或直接问看山？</p>
              <Link to="/explore" className="btn btn--primary">去问看山</Link>
            </div>
          ) : !error ? (
            <div className="rows">
              {results.map((t) => {
                const rec = records.find((r) => r.topicId === t.id)
                return (
                  <Link key={t.id} to={`/topic/${t.id}`} state={{ topic: t }} className="row">
                    <div className="row__body">
                      <h2 className="row__title">{t.title}</h2>
                      {t.hook && <p className="muted">{t.hook}</p>}
                      <p className="meta">
                        {t.category && <span className="tag">{t.category}</span>}
                        {t.provenance === 'zhihu' && t.heat && <span>{t.heat}</span>}
                        {t.stances.length > 0 && <span>{t.stances.length} 种观点</span>}
                        {rec && <span className="pill pill--done"><Check size={12} aria-hidden="true" />记过看法</span>}
                      </p>
                    </div>
                    <span className="row__trailing"><ChevronRight size={18} aria-hidden="true" /></span>
                  </Link>
                )
              })}
            </div>
          ) : null}
        </>
      )}
    </div>
  )
}
