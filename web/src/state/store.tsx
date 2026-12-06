import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { USE_API, SIGNED_OUT_KEY, authGuest, fetchMe, fetchAllMessages, fetchNotes, saveInterests as apiSaveInterests, saveSettings as apiSaveSettings, markRead as apiMarkRead, saveStance as apiSaveStance, getToken, setToken, type SessionUser } from '../api/client'
import type { ChatMessage, StanceRecord } from '../types'
import { StoreContext, type State, type Store } from './context'

const KEY = 'kanshan-reader-v1'

const daysAgo = (n: number) => {
  const d = new Date()
  d.setDate(d.getDate() - n)
  return d.toISOString()
}

// Seeded history so memory recall and weekly review have something to show in demos (mock mode only).
const SEED_RECORDS: StanceRecord[] = [
  { topicId: 't-grad-ai', topicTitle: '研究生要不要转 AI 方向？', stanceId: 'b', stanceLabel: '看兴趣', note: '有点心动，但怕只是跟风。', date: daysAgo(6), axis: 'mixed' },
  { topicId: 't-rent-commute', topicTitle: '毕业第一年，该不该为通勤多花钱租房？', stanceId: 'a', stanceLabel: '值得', note: '时间比钱贵。', date: daysAgo(4), axis: 'for' },
  { topicId: 't-sleep', topicTitle: '年轻人为什么越来越难早睡？', stanceId: 'c', stanceLabel: '报复性熬夜', note: '', date: daysAgo(2), axis: 'for' },
]

const initial: State = {
  user: null,
  interests: [],
  records: [],
  read: [],
  chats: {},
  curiosity: 0,
  settings: { voice: false },
  hydrated: true,
}

function load(): State {
  const restoring = USE_API && Boolean(getToken())
  if (USE_API && !restoring) return initial
  try {
    const raw = localStorage.getItem(KEY)
    const cached = raw ? JSON.parse(raw) : {}
    return { ...initial, ...cached, ...(USE_API ? { records: [], chats: {}, read: [] } : {}), hydrated: !restoring }
  } catch {
    return { ...initial, hydrated: !restoring }
  }
}

function mergeChats(incoming: ChatMessage[], current: ChatMessage[] = []) {
  const incomingIds = new Set(incoming.map(message => message.id))
  return [...incoming, ...current.filter(message => !incomingIds.has(message.id))]
    .sort((a, b) => (a.date ?? '').localeCompare(b.date ?? ''))
}

export function StoreProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<State>(load)

  useEffect(() => {
    // The server is authoritative in API mode; avoid retaining a second full copy of private chats.
    // 聊天流式更新会让 state 每秒变化多次，持久化写入做 300ms 防抖，并在卸载时落盘。
    const cached = USE_API ? { ...state, records: [], chats: {}, read: [] } : state
    const t = setTimeout(() => localStorage.setItem(KEY, JSON.stringify(cached)), 300)
    return () => clearTimeout(t)
  }, [state])
  const latest = useRef(state)
  useEffect(() => {
    latest.current = state
  }, [state])
  useEffect(() => {
    const flush = () => {
      const cached = USE_API ? { ...latest.current, records: [], chats: {}, read: [] } : latest.current
      try { localStorage.setItem(KEY, JSON.stringify(cached)) } catch { /* storage unavailable */ }
    }
    // React's unmount cleanup is not guaranteed on a browser reload or navigation.
    window.addEventListener('pagehide', flush)
    return () => { window.removeEventListener('pagehide', flush); flush() }
  }, [])

  const loadNotes = useCallback(() => {
    const token = getToken()
    if (!token) return
    void fetchNotes().then(notes => {
      if (getToken() !== token) return
      setState(s => {
        const localTopics = new Set(s.records.map(record => record.topicId))
        return { ...s, records: [...s.records, ...notes.filter(record => !localTopics.has(record.topicId))] }
      })
    }).catch(() => {})
  }, [])

  const messageLoad = useRef<{ token: string; pending: Promise<void> } | null>(null)
  const loadMessageHistory = useCallback(async () => {
    const token = getToken()
    if (!USE_API || !token) return
    if (messageLoad.current?.token === token) return messageLoad.current.pending
    const pending = fetchAllMessages().then(remoteMessages => {
      if (getToken() !== token) return
      const remote: State['chats'] = {}
      for (const { topicId, topicTitle: _topicTitle, ...chat } of remoteMessages) {
        ;(remote[topicId] ??= []).push(chat)
      }
      setState(s => {
        const chats = { ...s.chats }
        for (const [topicId, page] of Object.entries(remote)) {
          chats[topicId] = mergeChats(page, s.chats[topicId])
        }
        return { ...s, chats }
      })
    }).catch(error => {
      if (messageLoad.current?.pending === pending) messageLoad.current = null
      throw error
    })
    messageLoad.current = { token, pending }
    return pending
  }, [])

  // 恢复身份后同步首页笔记；完整追问历史由需要它的页面读取。
  useEffect(() => {
    if (!USE_API) return
    const token = getToken()
    if (!token) return
    let cancelled = false
    ;(async () => {
      try {
        const me = await fetchMe()
        if (cancelled) return
        const currentToken = getToken()
        if (currentToken && currentToken !== token) return
        if (!me || !currentToken) {
          if (currentToken === token) setToken(null)
          // 有会话却恢复不了：回到登录页让用户知情，不悄悄换成新游客。
          sessionStorage.setItem(SIGNED_OUT_KEY, '1')
          setState(initial)
          return
        }
        setState((s) => ({
          ...s,
          user: { nickname: me.nickname, guest: me.guest, username: me.username, zhihuLinked: me.zhihuLinked },
          interests: me.interests,
          curiosity: me.curiosity,
          settings: me.settings,
          hydrated: true,
        }))
        loadNotes()
      } catch {
        if (!cancelled && getToken() === token) {
          sessionStorage.setItem(SIGNED_OUT_KEY, '1')
          setState((s) => ({ ...s, hydrated: true }))
        }
      }
    })()
    return () => {
      cancelled = true
    }
  }, [loadNotes])

  const sessionState = (s: State, u: SessionUser): State => ({
    ...s,
    user: { nickname: u.nickname, guest: u.guest, username: u.username, zhihuLinked: u.zhihuLinked },
    records: [], chats: {}, read: [],
    interests: u.interests,
    curiosity: u.curiosity,
    settings: u.settings,
    hydrated: true,
  })

  const applySession = useCallback((u: SessionUser, options?: { newGuest?: boolean }) => {
    if (messageLoad.current?.token !== getToken()) messageLoad.current = null
    sessionStorage.removeItem(SIGNED_OUT_KEY)
    setState((s) => sessionState(s, u))
    if (USE_API && !options?.newGuest) loadNotes()
  }, [loadNotes])

  // 新访客先看到内容再谈注册：无会话时静默建立游客，不经过登录页和兴趣选择。
  const enterAsGuest = useCallback(async () => {
    const user = await authGuest()
    sessionStorage.removeItem(SIGNED_OUT_KEY)
    setState((s) => sessionState(s, user))
  }, [])

  const setRecords = useCallback((records: StanceRecord[]) => setState((s) => ({ ...s, records })), [])
  const setRead = useCallback((ids: string[]) => setState((s) => ({ ...s, read: [...new Set([...s.read, ...ids])] })), [])
  const setCuriosity = useCallback((n: number) => setState((s) => ({ ...s, curiosity: Math.max(s.curiosity, n) })), [])
  // 历史返回时保留加载期间新增的本地消息，避免覆盖正在进行的提问。
  const setChats = useCallback((topicId: string, list: ChatMessage[]) =>
    setState((s) => ({ ...s, chats: { ...s.chats, [topicId]: mergeChats(list, s.chats[topicId]) } })), [])
  const removeChats = useCallback((topicId: string, ids: string[]) =>
    setState((s) => {
      const current = s.chats[topicId]
      if (!current?.some(message => ids.includes(message.id))) return s
      return { ...s, chats: { ...s.chats, [topicId]: current.filter(message => !ids.includes(message.id)) } }
    }), [])

  const store = useMemo<Store>(
    () => ({
      ...state,
      applySession,
      enterAsGuest,
      setRecords,
      setRead,
      setCuriosity,
      setChats,
      removeChats,
      loadMessageHistory,
      login: (user) =>
        setState((s) => ({
          ...s,
          user,
          records: s.records.length ? s.records : SEED_RECORDS,
          curiosity: s.curiosity || 36,
          hydrated: true,
        })),
      // 主动退出后回到登录页，本次浏览器会话内不再自动以游客身份进入。
      logout: () => {
        if (USE_API) sessionStorage.setItem(SIGNED_OUT_KEY, '1')
        messageLoad.current = null
        setState({ ...initial, hydrated: true })
      },
      setInterests: async (interests) => {
        if (USE_API) await apiSaveInterests(interests)
        setState((s) => ({ ...s, interests }))
      },
      markRead: async (id) => {
        if (USE_API) {
          const token = getToken()
          const result = await apiMarkRead(id)
          if (getToken() !== token) return
          setState((s) => ({ ...s, read: s.read.includes(id) ? s.read : [...s.read, id], curiosity: Math.max(s.curiosity, result.curiosity) }))
          return
        }
        setState((s) => (s.read.includes(id) ? s : { ...s, read: [...s.read, id], curiosity: s.curiosity + 2 }))
      },
      saveStance: async (rec) => {
        if (USE_API) {
          const token = getToken()
          const result = await apiSaveStance(rec.topicId, rec.stanceId, rec.note)
          if (!result || getToken() !== token) return
          setState((s) => ({
            ...s,
            records: [result.record, ...s.records.filter((x) => x.topicId !== rec.topicId)],
            curiosity: Math.max(s.curiosity, result.curiosity),
          }))
          return
        }
        setState((s) => {
          const existed = s.records.find((r) => r.topicId === rec.topicId)
          const previousStanceLabel = existed && existed.stanceLabel !== rec.stanceLabel ? existed.stanceLabel : existed?.previousStanceLabel
          const records = [{ ...rec, date: new Date().toISOString(), previousStanceLabel }, ...s.records.filter((r) => r.topicId !== rec.topicId)]
          return { ...s, records, curiosity: s.curiosity + (existed ? 0 : 5) }
        })
      },
      appendChat: (topicId, msg) =>
        setState((s) => ({
          ...s,
          chats: { ...s.chats, [topicId]: [...(s.chats[topicId] ?? []), { date: new Date().toISOString(), ...msg }] },
          curiosity: !USE_API && msg.role === 'user' ? s.curiosity + 3 : s.curiosity,
        })),
      updateChat: (topicId, msgId, patch) =>
        setState((s) => {
          const current = s.chats[topicId]
          if (!current?.some(message => message.id === msgId)) return s
          const updated = current
            .filter(message => message.id === msgId || message.id !== patch.id)
            .map(message => message.id === msgId ? { ...message, ...patch } : message)
          return { ...s, chats: { ...s.chats, [topicId]: updated } }
        }),
      toggleVoice: async () => {
        const previous = state.settings
        const settings = { voice: !previous.voice }
        setState((s) => ({ ...s, settings }))
        if (USE_API) {
          try {
            await apiSaveSettings(settings)
          } catch (error) {
            setState((s) => ({ ...s, settings: previous }))
            throw error
          }
        }
      },
    }),
    [state, applySession, enterAsGuest, setRecords, setRead, setCuriosity, setChats, removeChats, loadMessageHistory],
  )

  return <StoreContext.Provider value={store}>{children}</StoreContext.Provider>
}
