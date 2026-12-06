import { createContext, useContext } from 'react'
import type { ReaderSettings, SessionUser } from '../api/client'
import type { ChatMessage, StanceRecord, User } from '../types'

export interface State {
  user: User | null
  interests: string[]
  records: StanceRecord[]
  read: string[]
  chats: Record<string, ChatMessage[]>
  curiosity: number
  settings: ReaderSettings
  hydrated: boolean
}

export interface Store extends State {
  login: (user: User) => void
  logout: () => void
  setInterests: (list: string[]) => Promise<void>
  markRead: (topicId: string) => Promise<void>
  saveStance: (rec: Omit<StanceRecord, 'date'>) => Promise<void>
  appendChat: (topicId: string, msg: ChatMessage) => void
  setChats: (topicId: string, messages: ChatMessage[]) => void
  removeChats: (topicId: string, ids: string[]) => void
  updateChat: (topicId: string, msgId: string, patch: Partial<ChatMessage>) => void
  loadMessageHistory: () => Promise<void>
  toggleVoice: () => Promise<void>
  applySession: (user: SessionUser, options?: { newGuest?: boolean }) => void
  /** 首次访问时静默建立游客会话；失败时抛出，由调用方回退到登录页。 */
  enterAsGuest: () => Promise<void>
  setRecords: (records: StanceRecord[]) => void
  setRead: (ids: string[]) => void
  setCuriosity: (value: number) => void
}

// Context 与 Provider 分开，热更新 Provider 时复用同一个上下文实例。
export const StoreContext = createContext<Store | null>(null)
export function useStore() {
  const store = useContext(StoreContext)
  if (!store) throw new Error('useStore must be used inside StoreProvider')
  return store
}
