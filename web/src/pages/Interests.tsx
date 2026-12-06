import { Check, LoaderCircle } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { USE_API, fetchMeta, friendlyMessage } from '../api/client'
import { INTERESTS } from '../api/mockData'
import { MobileMasthead } from '../components/MobileTopBar'
import { PageHeader } from '../components/PageHeader'
import { usePageTitle } from '../hooks/usePageTitle'
import { runPendingClaim } from '../pendingClaim'
import { useStore } from '../state/context'

export function Interests() {
  usePageTitle('编辑兴趣')
  const store = useStore()
  const nav = useNavigate()
  const [picked, setPicked] = useState<string[]>(store.interests)
  const [interestOptions, setInterestOptions] = useState<string[]>(INTERESTS)
  const editing = store.interests.length > 0

  useEffect(() => {
    if (!USE_API) return
    let cancelled = false
    fetchMeta().then((meta) => { if (!cancelled) setInterestOptions(meta.interests) }).catch(() => {})
    return () => { cancelled = true }
  }, [])

  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const toggle = (t: string) => setPicked((p) => (p.includes(t) ? p.filter((x) => x !== t) : [...p, t]))

  const done = async () => {
    setSaving(true)
    setError('')
    try {
      await store.setInterests(picked)
      if (!editing) {
        const claimed = await runPendingClaim(store)
        if (claimed) {
          nav(`/topic/${claimed}`, { replace: true })
          return
        }
      }
      nav(editing ? '/me' : '/', { replace: true })
    } catch (cause) {
      setError(friendlyMessage(cause, '保存兴趣失败，请重试'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="page page--hastop">
      <MobileMasthead />
      <PageHeader
        title="选择感兴趣的领域"
        subtitle={USE_API
          ? '至少选 2 个方向，用于让追问更贴近你的关注点。首页保持实时热榜顺序。'
          : '选 2 到 4 个方向，随时可以修改。'}
        meta={`已选择 ${picked.length} 个领域`}
      />

      <div className="chips interests__list" role="group" aria-label="可选的兴趣领域">
        {interestOptions.map((t) => {
          const active = picked.includes(t)
          return (
            <button
              key={t}
              type="button"
              className="chip chip--lg"
              onClick={() => toggle(t)}
              aria-pressed={active}
            >
              {active && <Check size={16} aria-hidden="true" />}
              {t}
            </button>
          )
        })}
      </div>

      {error && <p className="notice notice--error" role="alert" style={{ marginTop: '1rem' }}>{error}</p>}

      <div className="sticky-actions">
        <button
          type="button"
          className="btn btn--primary btn--block"
          disabled={picked.length < 2 || saving}
          onClick={() => void done()}
        >
          {saving && <LoaderCircle size={18} className="spin" aria-hidden="true" />}
          {saving
            ? '正在保存…'
            : picked.length < 2
              ? `再选 ${2 - picked.length} 个感兴趣的领域`
              : editing
                ? `保存这 ${picked.length} 个兴趣`
                : USE_API
                  ? '保存并看看热议'
                  : '看看感兴趣的话题'}
        </button>
        {!saving && (
          <Link className="btn btn--quiet btn--block" to={editing ? '/me' : '/'}>
            {editing ? '暂不修改' : '先看今日话题'}
          </Link>
        )}
      </div>
    </div>
  )
}
