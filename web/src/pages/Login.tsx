import { ArrowRight, LoaderCircle } from 'lucide-react'
import { useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { USE_API, authGuest, beginZhihu, friendlyMessage, type AuthProviders, type SessionUser } from '../api/client'
import { AccountForm } from '../components/AccountForm'
import { KanshanWordmark } from '../components/ReadingBrand'
import { usePageTitle } from '../hooks/usePageTitle'
import { runPendingClaim } from '../pendingClaim'
import { useStore } from '../state/context'

type EntryAction = 'zhihu' | 'demo' | 'guest'

const DEMO_INTERESTS = ['科技 AI', '社会观察']

export function Login({ providers }: { providers: AuthProviders }) {
  usePageTitle(USE_API ? '登录' : '演示入口')
  const store = useStore()
  const nav = useNavigate()
  const { state } = useLocation()
  const [pending, setPending] = useState<EntryAction | null>(null)
  const [error, setError] = useState('')
  const [mode, setMode] = useState<'login' | 'register'>('login')
  const { zhihu, zhihuRequired, password } = providers

  const next = async (user?: SessionUser, softInterests = false) => {
    if (softInterests || (user?.interests ?? store.interests).length) {
      const claimed = await runPendingClaim(store)
      if (claimed) {
        nav(`/topic/${claimed}`, { replace: true })
        return
      }
      nav('/', { replace: true })
      return
    }
    nav('/interests', { replace: true })
  }

  const onZhihu = async () => {
    setPending('zhihu')
    setError('')
    try {
      if (USE_API) {
        const returnTo = typeof state?.returnTo === 'string' ? { path: state.returnTo, question: state.question } : undefined
        await beginZhihu(false, undefined, returnTo)
        return
      } else {
        const user = await authGuest('知乎用户 Mia')
        store.login({ nickname: user.nickname, guest: false })
      }
      await next()
    } catch (e) {
      setError(friendlyMessage(e, '登录失败，请重试'))
    } finally {
      setPending(null)
    }
  }

  const onDemo = async () => {
    setPending('demo')
    setError('')
    try {
      if (USE_API) {
        const user = await authGuest('游客')
        store.applySession(user, { newGuest: true })
        await next(user)
        return
      }
      store.login({ nickname: '游客', guest: true })
      await store.setInterests(DEMO_INTERESTS)
      const claimed = await runPendingClaim(store)
      nav(claimed ? `/topic/${claimed}` : '/', { replace: true })
    } catch (e) {
      setError(friendlyMessage(e, '进入失败，请重试'))
    } finally {
      setPending(null)
    }
  }

  const onGuest = async () => {
    setPending('guest')
    setError('')
    try {
      if (USE_API) {
        const user = await authGuest('游客')
        store.applySession(user, { newGuest: true })
        await next(user, true)
        return
      }
      store.login({ nickname: '游客', guest: true })
      await next()
    } catch (e) {
      setError(friendlyMessage(e, '进入失败，请重试'))
    } finally {
      setPending(null)
    }
  }

  return (
    <div className="app app--bare">
      <main className="page page--entry">
        <header className="entry__masthead">
          <Link to="/"><KanshanWordmark /></Link>
          <span>{USE_API ? '每天一个热议话题' : '前端演示版'}</span>
        </header>

        <h1 className="title" id="entry-login-title">{USE_API ? '登录看山有见' : '使用演示版'}</h1>
        <p className="lede">
          {zhihuRequired
            ? '请使用知乎账号授权登录后继续。'
            : USE_API
              ? '你的看法、追问和分享会跟着你走。'
              : '仅使用本地样例数据，不会登录知乎。'}
        </p>

        {error && <p className="notice notice--error" role="alert" style={{ marginBottom: '1rem' }}>{error}</p>}
        {zhihuRequired && !zhihu && <p className="notice notice--error" role="alert" style={{ marginBottom: '1rem' }}>知乎登录暂不可用，请稍后重试。</p>}

        {USE_API ? (
          password && (
            <fieldset disabled={pending !== null}>
              <div className="segments" role="group" aria-label="账号操作方式">
                <button type="button" aria-pressed={mode === 'login'} onClick={() => setMode('login')}>账号登录</button>
                <button type="button" aria-pressed={mode === 'register'} onClick={() => setMode('register')}>注册账号</button>
              </div>
              <AccountForm key={mode} mode={mode} onSuccess={async (user) => { store.applySession(user); await next(user) }} />
            </fieldset>
          )
        ) : (
          <button type="button" className="btn btn--primary btn--block" onClick={() => void onDemo()} disabled={pending !== null}>
            {pending === 'demo' && <LoaderCircle size={18} className="spin" aria-hidden="true" />}
            {pending === 'demo' ? '正在进入…' : '一键体验（演示数据）'}
            {pending !== 'demo' && <ArrowRight size={17} aria-hidden="true" />}
          </button>
        )}

        {((USE_API && password && (zhihu || !zhihuRequired)) || (!USE_API && zhihu)) && <div className="or">或者</div>}

        <div className="stack">
          {zhihu && (
            <button
              type="button"
              className={`btn btn--block ${zhihuRequired ? 'btn--primary' : 'btn--secondary'}`}
              onClick={() => void onZhihu()}
              disabled={pending !== null}
            >
              {pending === 'zhihu' ? <LoaderCircle size={18} className="spin" aria-hidden="true" /> : <span className="zhihu-mark" aria-hidden="true">知</span>}
              {pending === 'zhihu' ? '正在进入…' : USE_API ? '使用知乎登录' : '体验知乎登录（模拟）'}
            </button>
          )}
          {!zhihuRequired && (
            <button type="button" className="btn btn--quiet btn--block" onClick={() => void onGuest()} disabled={pending !== null}>
              {pending === 'guest' && <LoaderCircle size={18} className="spin" aria-hidden="true" />}
              {pending === 'guest' ? '正在进入…' : '先随便看看'}
            </button>
          )}
          {zhihuRequired && (
            <Link to="/" className="btn btn--quiet btn--block">返回首页预览</Link>
          )}
        </div>

        {!zhihuRequired && (
          <p className="fineprint">
            {USE_API
              ? '不登录也可以体验。游客模式下，可在「我的」随时绑定账号并保留当前记录。'
              : '笔记与偏好仅保存在当前浏览器。样例内容和统计均为虚构。'}
          </p>
        )}
      </main>
    </div>
  )
}
