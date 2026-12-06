import { LoaderCircle } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { completeZhihu, friendlyMessage, takeZhihuLoginReturn, type ZhihuLoginReturn } from '../api/client'
import { KanshanWordmark } from '../components/ReadingBrand'
import { usePageTitle } from '../hooks/usePageTitle'
import { runPendingClaim } from '../pendingClaim'
import { useStore } from '../state/context'

export function ZhihuCallback() {
  usePageTitle('知乎登录')
  const store = useStore()
  const navigate = useNavigate()
  const started = useRef(false)
  const [params] = useState(() => new URLSearchParams(window.location.search))
  const code = params.get('authorization_code') ?? params.get('code')
  const state = params.get('state')
  const invalid = !code || !state || (params.has('code') && params.has('authorization_code') && params.get('code') !== params.get('authorization_code'))
  const [error, setError] = useState('')
  const [returnTo, setReturnTo] = useState<ZhihuLoginReturn | null>(null)

  useEffect(() => {
    if (started.current) return
    started.current = true
    window.history.replaceState({}, '', '/login/zhihu')
    const mode = sessionStorage.getItem('kanshan-oauth-mode')
    sessionStorage.removeItem('kanshan-oauth-mode')
    const destination = takeZhihuLoginReturn()
    setReturnTo(destination)
    if (invalid || !code || !state) return
    void completeZhihu(code, state).then(async (user) => {
      store.applySession(user)
      const claimed = user.interests.length ? await runPendingClaim(store) : null
      const path = mode === 'link' ? '/me' : claimed ? `/topic/${claimed}` : destination?.path ?? (user.interests.length ? '/' : '/interests')
      navigate(path, { replace: true, state: path === '/explore' && destination?.question ? { question: destination.question } : undefined })
    }).catch((cause) => setError(friendlyMessage(cause, '知乎登录失败，请重试')))
  }, [store, navigate, code, state, invalid])

  const displayedError = invalid ? '授权参数缺失或冲突，请重新发起知乎登录' : error

  return (
    <div className="app app--bare">
      <main className="page page--entry">
        <header className="entry__masthead">
          <Link to="/"><KanshanWordmark /></Link>
          <span>知乎授权</span>
        </header>
        <h1 className="title">知乎登录</h1>
        <div className="stack" style={{ marginTop: '1.25rem' }}>
          {displayedError ? (
            <>
              <p className="notice notice--error" role="alert">{displayedError}</p>
              <Link
                className="btn btn--primary btn--block"
                to="/login"
                state={returnTo ? { returnTo: returnTo.path, question: returnTo.question } : undefined}
              >
                返回登录
              </Link>
            </>
          ) : (
            <p className="loading-state" role="status">
              <LoaderCircle size={20} className="spin" aria-hidden="true" />
              正在验证知乎授权…
            </p>
          )}
        </div>
      </main>
    </div>
  )
}
