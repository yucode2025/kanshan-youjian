import { Copy, LoaderCircle, Trash2 } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { deleteShare, deleteTopicShare, fetchMyShares, friendlyMessage, type ManagedShare } from '../api/client'
import { copyText, formatDate } from '../utils'

export function ShareManager() {
  const [items, setItems] = useState<ManagedShare[] | null>(null)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const load = useCallback(() => {
    void fetchMyShares()
      .then((shares) => { setItems(shares); setError('') })
      .catch((cause) => { setError(friendlyMessage(cause, '分享记录加载失败，请重试')); setItems([]) })
  }, [])
  useEffect(load, [load])

  const copy = async (path: string) => {
    setNotice(await copyText(`${location.origin}${path}`) ? '链接已复制' : '复制失败，请手动复制')
  }

  const revoke = async (item: ManagedShare) => {
    if (!window.confirm(`撤销「${item.title}」的分享链接？对方将无法继续查看这张分享卡，话题和笔记不会删除。`)) return
    setBusy(item.id)
    setError('')
    setNotice('')
    try {
      await (item.kind === 'topic' ? deleteTopicShare(item.id) : deleteShare(item.id))
      setItems((current) => current?.filter((entry) => entry.id !== item.id) ?? [])
      setNotice('分享已撤销，原链接已失效。')
    } catch (cause) {
      setError(friendlyMessage(cause, '撤销失败，请重试'))
    } finally {
      setBusy('')
    }
  }

  return (
    <section className="group" aria-labelledby="entry-me-shares">
      <h2 className="group__title" id="entry-me-shares">我的分享</h2>
      <p className="group__note">分享卡 90 天后失效，撤销不影响原话题和笔记。</p>
      {error && (
        <p className="notice notice--error" role="alert">
          {error}
          <button type="button" className="btn btn--quiet" onClick={() => void load()}>重试</button>
        </p>
      )}
      {notice && <p className="notice notice--success" role="status">{notice}</p>}
      {items === null ? (
        <p className="loading-state" role="status">
          <LoaderCircle className="spin" size={16} aria-hidden="true" />
          正在加载分享记录…
        </p>
      ) : items.length === 0 ? (
        <p className="fineprint">还没有分享。打开话题或本周回顾，就能生成分享卡。</p>
      ) : (
        <ul className="share-list">
          {items.map((item) => (
            <li key={`${item.kind}-${item.id}`}>
              <div className="share-list__copy">
                <strong>{item.title}</strong>
                <span>
                  {item.kind === 'topic' ? `话题分享 · ${item.views ?? 0} 次查看` : '思考小记'} · {formatDate(item.createdAt)}
                  {item.expired ? ' · 已过期' : ''}
                </span>
              </div>
              <div className="share-list__actions">
                {!item.expired && (
                  <button
                    type="button"
                    className="icon-btn"
                    onClick={() => void copy(item.path)}
                    aria-label={`复制分享：${item.title}`}
                    title="复制链接"
                  >
                    <Copy size={16} aria-hidden="true" />
                  </button>
                )}
                <button
                  type="button"
                  className="icon-btn icon-btn--danger"
                  onClick={() => void revoke(item)}
                  disabled={busy === item.id}
                  aria-label={`撤销分享：${item.title}`}
                  title="撤销分享"
                >
                  {busy === item.id ? <LoaderCircle className="spin" size={16} aria-hidden="true" /> : <Trash2 size={16} aria-hidden="true" />}
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
