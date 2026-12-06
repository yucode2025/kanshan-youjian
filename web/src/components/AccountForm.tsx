import { useState } from 'react'
import { accountAuth, changePassword, friendlyMessage, type SessionUser } from '../api/client'

export function AccountForm({
  mode,
  onSuccess,
}: {
  mode: 'login' | 'register' | 'password'
  onSuccess: (user: SessionUser) => void | Promise<void>
}) {
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [current, setCurrent] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  return (
    <form
      className="form"
      onSubmit={async (event) => {
        event.preventDefault()
        setBusy(true)
        setError('')
        try {
          const user = mode === 'password'
            ? await changePassword(current, password)
            : await accountAuth(mode, username, password)
          setPassword('')
          setCurrent('')
          await onSuccess(user)
        } catch (cause) {
          setError(friendlyMessage(cause, '账号操作失败，请重试'))
        } finally {
          setBusy(false)
        }
      }}
    >
      {mode !== 'password' && (
        <label className="field">
          <span className="field__label">账号</span>
          <input
            className="input"
            autoComplete="username"
            autoCapitalize="off"
            spellCheck={false}
            value={username}
            onChange={(e) => {
              e.target.setCustomValidity('')
              setUsername(e.target.value)
            }}
            onInvalid={(e) => e.currentTarget.setCustomValidity('请输入 3–40 位字母、数字或下划线')}
            required
            pattern="[a-zA-Z0-9_]{3,40}"
            minLength={3}
            maxLength={40}
            placeholder="3–40 位字母、数字或下划线"
            disabled={busy}
          />
        </label>
      )}
      {mode === 'password' && (
        <label className="field">
          <span className="field__label">当前密码</span>
          <input
            className="input"
            type="password"
            autoComplete="current-password"
            value={current}
            onChange={(e) => setCurrent(e.target.value)}
            required
            maxLength={128}
            disabled={busy}
          />
        </label>
      )}
      <label className="field">
        <span className="field__label">{mode === 'password' ? '新密码' : '密码'}</span>
        <input
          className="input"
          type="password"
          autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
          minLength={mode === 'login' ? 1 : 10}
          maxLength={128}
          placeholder={mode === 'login' ? '输入密码' : '至少 10 个字符'}
          disabled={busy}
        />
      </label>
      {error && <p role="alert" className="notice notice--error">{error}</p>}
      <button className="btn btn--primary btn--block" disabled={busy} type="submit">
        {busy ? '正在处理…' : mode === 'login' ? '登录并恢复数据' : mode === 'password' ? '修改密码' : '注册并保存当前记录'}
      </button>
      {mode === 'register' && (
        <p className="fineprint">注册会保留当前游客的笔记和追问。请保存好账号密码，之后可在其他设备登录。</p>
      )}
    </form>
  )
}
