import { ChevronRight, ShieldCheck, Trash2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { USE_API, ApiError, authProviders, beginZhihu, deleteAccount, fetchUserExport, friendlyMessage, getToken, logoutRemote } from '../api/client'
import { AccountForm } from '../components/AccountForm'
import { MobileMasthead } from '../components/MobileTopBar'
import { PageHeader } from '../components/PageHeader'
import { ShareManager } from '../components/ShareManager'
import { usePageTitle } from '../hooks/usePageTitle'
import { useStore } from '../state/context'

export function Me() {
  usePageTitle('我的')
  const store = useStore()
  const nav = useNavigate()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [zhihu, setZhihu] = useState(false)
  const [linkPassword, setLinkPassword] = useState('')
  const [accountOpen, setAccountOpen] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false)
  const cancelDeleteRef = useRef<HTMLButtonElement>(null)
  const openDeleteRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!USE_API) return
    void authProviders().then((p) => setZhihu(p.zhihu)).catch(() => {})
  }, [])

  useEffect(() => {
    if (confirmDeleteOpen) cancelDeleteRef.current?.focus()
  }, [confirmDeleteOpen])

  const message = (cause: unknown, fallback: string) => (cause instanceof ApiError ? friendlyMessage(cause, fallback) : cause instanceof Error ? cause.message : fallback)

  const exportData = async () => {
    if (exporting) return
    setExporting(true)
    setError('')
    setNotice('')
    try {
      const payload = USE_API ? await fetchUserExport() : {
        exportedAt: new Date().toISOString(),
        user: store.user,
        interests: store.interests,
        records: store.records,
        read: store.read,
        chats: store.chats,
      }
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `看山有见-我的数据-${new Date().toISOString().slice(0, 10)}.json`
      document.body.append(a)
      a.click()
      a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
      setNotice(USE_API ? '已导出服务端保存的完整个人数据。' : '已导出本机演示数据。')
    } catch (cause) {
      setError(message(cause, '导出失败，请稍后重试'))
    } finally {
      setExporting(false)
    }
  }

  const onToggleVoice = async () => {
    setError('')
    setBusy(true)
    try {
      await store.toggleVoice()
    } catch (cause) {
      setError(message(cause, '设置保存失败'))
    } finally {
      setBusy(false)
    }
  }

  const onLogout = async () => {
    setBusy(true)
    try {
      await logoutRemote()
      store.logout()
      nav('/', { replace: true })
    } catch (cause) {
      if (!getToken()) { store.logout(); nav('/login', { replace: true }); return }
      setError(message(cause, '退出失败，请重试'))
      setBusy(false)
    }
  }

  const onDeleteConfirm = async () => {
    setBusy(true)
    setError('')
    try {
      await deleteAccount()
      store.logout()
      nav('/login', { replace: true })
    } catch (e) {
      setError(friendlyMessage(e, '注销失败，请重试'))
      setBusy(false)
    }
  }

  const closeDeleteConfirm = () => {
    setConfirmDeleteOpen(false)
    queueMicrotask(() => openDeleteRef.current?.focus())
  }

  const questionCount = Object.values(store.chats).flat().filter((m) => m.role === 'user').length
  const accountStatus = USE_API
    ? store.user?.guest
      ? '游客身份 · 绑定账号后可跨设备恢复'
      : store.user?.username
        ? `${store.user.username} · 数据已同步`
        : '知乎账号 · 数据已同步'
    : store.user?.guest
      ? '游客身份 · 数据只保存在这台设备'
      : '知乎授权演示 · 非真实登录'

  return (
    <div className="page page--hastop">
      <MobileMasthead />
      <PageHeader title="我的" />

      <section className="profile entry-me-profile" aria-label="当前身份">
        <img className="profile__avatar" src="/kanshan.png" alt="" width={64} height={64} />
        <div>
          <p className="title profile__name">{store.user?.nickname}</p>
          <p className="meta"><span>{accountStatus}</span></p>
        </div>
        {!USE_API && store.user?.guest && (
          <Link className="btn btn--secondary profile__action" to="/login">切换身份</Link>
        )}
      </section>

      {notice && <p className="notice notice--success" role="status" style={{ marginBottom: '1rem' }}>{notice}</p>}
      {error && <p className="notice notice--error" role="alert" style={{ marginBottom: '1rem' }}>{error}</p>}

      <section className="group" aria-labelledby="g-voice">
        <h2 className="group__title" id="g-voice">看山的声音</h2>
        <div className="setting">
          <div className="setting__copy">
            <p className="setting__name">朗读话题背景</p>
            <p className="setting__desc">在话题页提供语音朗读按钮，可以随时停止</p>
          </div>
          <button
            type="button"
            className="switch"
            role="switch"
            aria-checked={store.settings.voice}
            aria-label="朗读话题背景"
            disabled={busy}
            onClick={() => void onToggleVoice()}
          />
        </div>
      </section>

      <section className="group" aria-labelledby="g-interests">
        <div className="group__head">
          <h2 className="group__title" id="g-interests">我的兴趣</h2>
          <Link className="btn btn--quiet" to="/interests">编辑兴趣</Link>
        </div>
        {store.interests.length > 0 ? (
          <div className="chips">
            {store.interests.map((t) => <span key={t} className="tag">{t}</span>)}
          </div>
        ) : (
          <p className="group__note">还没选兴趣。兴趣用于个性化你的追问语境；首页保持知乎实时热榜顺序。</p>
        )}
      </section>

      {USE_API && (
        <section className="group" aria-labelledby="entry-me-account">
          <h2 className="group__title" id="entry-me-account">账号与恢复</h2>
          {store.user?.guest ? (
            <div className="entry-me-panel stack">
              <p className="group__note">绑定账号后，当前笔记、追问和兴趣会保留，并可在其他设备登录恢复。</p>
              <AccountForm mode="register" onSuccess={(user) => { store.applySession(user); setNotice('账号已绑定，当前记录已保留。') }} />
            </div>
          ) : store.user?.username ? (
            <div className="entry-me-panel stack">
              <button
                type="button"
                className="setting"
                aria-expanded={accountOpen}
                aria-controls="entry-account-password"
                onClick={() => setAccountOpen(!accountOpen)}
              >
                <span className="setting__name">{accountOpen ? '收起修改密码' : '修改密码'}</span>
                <ChevronRight size={17} className="setting__chev" aria-hidden="true" />
              </button>
              <div id="entry-account-password" hidden={!accountOpen}>
                {accountOpen && (
                  <AccountForm
                    mode="password"
                    onSuccess={(user) => {
                      store.applySession(user)
                      setAccountOpen(false)
                      setNotice('密码已修改，其他设备的旧会话已退出。')
                    }}
                  />
                )}
              </div>
            </div>
          ) : null}
          {!store.user?.guest && store.user?.zhihuLinked && (
            <p className="meta" style={{ marginTop: '.75rem', color: 'var(--success)' }}>
              <ShieldCheck size={17} aria-hidden="true" /> 已绑定知乎身份
            </p>
          )}
          {!store.user?.guest && !store.user?.zhihuLinked && zhihu && (
            <form
              className="form entry-me-panel"
              style={{ marginTop: '.75rem' }}
              onSubmit={async (event) => {
                event.preventDefault()
                setBusy(true)
                setError('')
                try { await beginZhihu(true, linkPassword) } catch (cause) { setError(message(cause, '发起绑定失败')); setBusy(false) }
              }}
            >
              {store.user?.username && (
                <label className="field">
                  <span className="field__label">验证当前密码</span>
                  <input className="input" type="password" autoComplete="current-password" required value={linkPassword} onChange={(event) => setLinkPassword(event.target.value)} />
                </label>
              )}
              <button className="btn btn--secondary" disabled={busy} type="submit">绑定知乎账号</button>
            </form>
          )}
        </section>
      )}

      {USE_API && <ShareManager />}

      <section className="group" aria-labelledby="g-account">
        <h2 className="group__title" id="g-account">账号与数据</h2>
        <Link className="setting" to="/stats">
          <span className="setting__copy">
            <span className="setting__name">我的思考足迹</span>
            <span className="setting__desc">近 30 天的阅读、表达与节奏</span>
          </span>
          <ChevronRight size={17} className="setting__chev" aria-hidden="true" />
        </Link>
        <button type="button" className="setting" onClick={() => void exportData()} disabled={exporting}>
          <span className="setting__copy">
            <span className="setting__name">{exporting ? '正在整理完整数据…' : '导出我的数据'}</span>
            <span className="setting__desc">JSON 文件，包含笔记和追问</span>
          </span>
          <ChevronRight size={17} className="setting__chev" aria-hidden="true" />
        </button>
        <button type="button" className="setting" onClick={() => void onLogout()} disabled={busy}>
          <span className="setting__name">退出登录{USE_API ? '' : '并清除本地记忆'}</span>
          <ChevronRight size={17} className="setting__chev" aria-hidden="true" />
        </button>
        <p className="fineprint" style={{ marginTop: '.5rem' }}>
          {USE_API ? '首页为知乎实时热榜；观点由 AI 根据当次检索摘要整理，请打开原文核对。' : '当前内容为模拟样例，来源链接仅用于搜索探索。'}
        </p>
      </section>

      {USE_API && (
        <section className="group group--danger" aria-labelledby="g-delete">
          <h2 className="group__title" id="g-delete">注销账号</h2>
          <p className="group__note">
            会删除你的 {store.records.length} 条笔记、{questionCount} 个追问和分享记录，且无法恢复。
          </p>
          {!confirmDeleteOpen ? (
            <button
              ref={openDeleteRef}
              type="button"
              className="btn btn--danger"
              disabled={busy}
              onClick={() => setConfirmDeleteOpen(true)}
            >
              <Trash2 size={17} aria-hidden="true" />
              注销账号
            </button>
          ) : (
            <div className="confirm" role="group" aria-labelledby="confirm-delete-title" aria-describedby="confirm-delete-text">
              <div>
                <p className="confirm__title" id="confirm-delete-title">确定要注销吗？</p>
                <p className="confirm__text" id="confirm-delete-text">
                  点「确认注销」后会立刻删除你的 {store.records.length} 条笔记、{questionCount} 个追问和分享记录，无法找回。
                </p>
              </div>
              <div className="confirm__actions">
                <button ref={cancelDeleteRef} type="button" className="btn btn--secondary" disabled={busy} onClick={closeDeleteConfirm}>
                  再想想
                </button>
                <button type="button" className="btn btn--solid-danger" disabled={busy} onClick={() => void onDeleteConfirm()}>
                  <Trash2 size={16} aria-hidden="true" />
                  {busy ? '正在注销…' : '确认注销'}
                </button>
              </div>
            </div>
          )}
        </section>
      )}
    </div>
  )
}
