import type { ChatMessage, Citation, StanceAxis, Topic } from '../types'
import { INTERESTS, TOPICS } from './mockData'
import { createDemoExploration, demoShareTemplate, findDemoTopic } from './demoTopics'

/**
 * 数据层。
 * - 默认走本地 mock（纯前端演示）。
 * - 设置 VITE_USE_API=1 后切换到 server/ 真实接口（Fastify + SQLite），
 *   通过 VITE_API_URL 或 Vite dev 代理 /api 访问，页面代码无需改动。
 *
 * 与 server/api-contract.json 对齐：
 *   POST /api/auth/guest                    -> { token, expiresAt, user }
 *   GET  /api/me                            -> { user }
 *   POST /api/interests                     -> { interests }
 *   GET  /api/today                         -> { date, picks, more, read }
 *   GET  /api/topics/:id/card               -> Topic
 *   POST /api/topics/:id/read               -> { ok, curiosity }
 *   POST /api/topics/:id/stance             -> { record, curiosity }
 *   GET  /api/notes                         -> { records }
 *   GET  /api/topics/:id/messages           -> { messages }
 *   POST /api/topics/:id/chat               -> SSE data:{text,done,citations,safety,userMessageId,messageId} 或 JSON
 *   GET  /api/review/weekly                 -> { from,to,records,stats,summary }
 *   POST /api/share                         -> 201 { id, path, payload }
 *   GET  /api/shares/:id                    -> payload（公开）
 *   POST /api/events                        -> 埋点
 */
const API: string = import.meta.env.VITE_API_URL ?? '/api'
export const USE_API = import.meta.env.VITE_USE_API === '1'
export const TOKEN_KEY = 'kanshan-token'
/** 用户主动退出后写入：本次浏览器会话内不再自动建立游客会话。 */
export const SIGNED_OUT_KEY = 'kanshan-signed-out'

const delay = (ms: number) => new Promise((r) => setTimeout(r, ms))

export function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY)
}

export function setToken(token: string | null) {
  if (token) localStorage.setItem(TOKEN_KEY, token)
  else localStorage.removeItem(TOKEN_KEY)
}

export class ApiError extends Error {
  code: string
  status: number
  constructor(status: number, code: string, message: string) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
  }
}

/** 把后端错误码翻译成用户可读文案。 */
export function friendlyMessage(err: unknown, fallback = '操作失败，请稍后再试'): string {
  if (err instanceof ApiError) {
    switch (err.code) {
      case 'SESSION_EXPIRED':
      case 'UNAUTHORIZED':
        return '登录已过期，请重新登录'
      case 'CHAT_QUOTA':
        return '今日追问次数已用完，明天再来吧'
      case 'CHAT_BUSY':
        return '上一条还在回复中，请稍等'
      case 'MODEL_NOT_CONFIGURED':
        return 'AI 服务暂未配置，请稍后再试'
      case 'MODEL_RESPONSE_FAILED':
        return '回答生成失败，请重试'
      case 'TOPIC_NOT_FOUND':
        return '话题不存在或已下线'
      case 'INVALID_INPUT':
        return '输入内容不符合要求'
      case 'ZHIHU_NOT_CONFIGURED':
        return '知乎官方授权尚未开放'
      case 'NETWORK_ERROR':
        return '网络异常，请检查连接后重试'
      default:
        return err.message || fallback
    }
  }
  return fallback
}

interface RequestOptions {
  method?: string
  body?: unknown
  /** 需要 Bearer 鉴权（默认 true）。 */
  auth?: boolean
  signal?: AbortSignal
}

async function request<T>(path: string, opts: RequestOptions = {}): Promise<T> {
  const headers: Record<string, string> = {}
  const token = opts.auth === false ? null : getToken()
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json'
  if (token) headers.Authorization = `Bearer ${token}`
  let res: Response
  let text: string
  try {
    res = await fetch(`${API}${path}`, {
      credentials: 'include',
      method: opts.method ?? (opts.body !== undefined ? 'POST' : 'GET'),
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      signal: opts.signal,
    })
    text = await res.text()
  } catch (e) {
    if (opts.signal?.aborted) throw e
    throw new ApiError(0, 'NETWORK_ERROR', '无法连接服务器')
  }
  let data: unknown = null
  if (text) {
    try {
      data = JSON.parse(text)
    } catch {
      data = null
    }
  }
  if (!res.ok) {
    const errBody = (data as { error?: { code?: string; message?: string } } | null)?.error
    const code = errBody?.code ?? 'UNKNOWN'
    const message = errBody?.message ?? `请求失败（${res.status}）`
    if (res.status === 401 && token && getToken() === token && (code === 'SESSION_EXPIRED' || code === 'UNAUTHORIZED')) setToken(null)
    throw new ApiError(res.status, code, message)
  }
  return data as T
}

/* ---------------- 会话 ---------------- */

export interface SessionUser {
  id: string
  nickname: string
  guest: boolean
  username?: string | null
  zhihuLinked?: boolean
  interests: string[]
  settings: ReaderSettings
  curiosity: number
}

export interface ReaderSettings {
  voice: boolean
}

export async function accountAuth(mode: 'login' | 'register', username: string, password: string): Promise<SessionUser> {
  let res: { token: string; user: SessionUser }
  try {
    res = await request(`/auth/${mode}`, { body: { username, password }, auth: mode === 'register' })
  } catch (error) {
    // 过期游客 token 已无法恢复数据；清掉后允许以全新账号完成注册。
    if (mode !== 'register' || !(error instanceof ApiError) || error.status !== 401) throw error
    res = await request('/auth/register', { body: { username, password }, auth: false })
  }
  setToken(res.token)
  return res.user
}

export async function changePassword(currentPassword: string, password: string): Promise<SessionUser> {
  const res = await request<{ token: string; user: SessionUser }>('/auth/password', { body: { currentPassword, password } })
  setToken(res.token)
  return res.user
}

export interface AuthProviders {
  password: boolean
  zhihu: boolean
  zhihuRequired?: boolean
}

export function authProviders(): Promise<AuthProviders> {
  return request('/auth/providers', { auth: false })
}

const ZHIHU_RETURN_KEY = 'kanshan-oauth-return'

export interface ZhihuLoginReturn {
  path: string
  question?: string
}

export function takeZhihuLoginReturn(): ZhihuLoginReturn | null {
  const value = sessionStorage.getItem(ZHIHU_RETURN_KEY)
  sessionStorage.removeItem(ZHIHU_RETURN_KEY)
  if (!value) return null
  try {
    const { path, question } = value.startsWith('/') ? { path: value } : JSON.parse(value)
    if (typeof path !== 'string' || !path.startsWith('/') || path.startsWith('//') || path.includes('\\')) return null
    const url = new URL(path, window.location.origin)
    if (url.origin !== window.location.origin || /^\/login(?:\/|$)/i.test(url.pathname)) return null
    return { path, question: url.pathname === '/explore' && typeof question === 'string' ? question.slice(0, 200) : undefined }
  } catch {
    return null
  }
}

export async function beginZhihu(link = false, currentPassword?: string, returnTo?: ZhihuLoginReturn): Promise<void> {
  const result = await request<{ url: string }>(link ? '/auth/zhihu/link' : '/auth/zhihu/login', {
    ...(link ? { body: currentPassword ? { currentPassword } : {} } : {}), auth: link,
  })
  sessionStorage.setItem('kanshan-oauth-mode', link ? 'link' : 'login')
  if (returnTo && returnTo.path !== '/') sessionStorage.setItem(ZHIHU_RETURN_KEY, JSON.stringify(returnTo))
  else sessionStorage.removeItem(ZHIHU_RETURN_KEY)
  window.location.assign(result.url)
}

export async function completeZhihu(code: string, state: string): Promise<SessionUser> {
  const result = await request<{ token: string; user: SessionUser }>('/auth/zhihu/callback', { body: { code, state } })
  setToken(result.token)
  return result.user
}

/** 建立游客会话，返回会话用户；成功后已写入 token。 */
export async function authGuest(nickname?: string): Promise<SessionUser> {
  if (!USE_API) {
    await delay(400)
    setToken('mock-token')
    return { id: 'mock', nickname: nickname ?? '知乎用户 Mia', guest: false, interests: [], settings: { voice: false }, curiosity: 0 }
  }
  const res = await request<{ token: string; user: SessionUser }>('/auth/guest', {
    method: 'POST',
    auth: false,
    body: nickname ? { nickname } : {},
  })
  setToken(res.token)
  return res.user
}

export async function fetchMe(): Promise<SessionUser | null> {
  if (!USE_API) return null
  if (!getToken()) return null
  try {
    const res = await request<{ user: SessionUser }>('/me')
    return res.user
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) return null
    throw error
  }
}

export async function logoutRemote(): Promise<void> {
  if (!USE_API || !getToken()) return
  try {
    await request('/auth/logout', { method: 'POST', body: {} })
  } finally {
    setToken(null)
  }
}

/** 注销并删除当前账号及其全部数据。 */
export async function deleteAccount(): Promise<void> {
  if (!USE_API) return
  await request('/me', { method: 'DELETE' })
  setToken(null)
}

export interface UserExport {
  format: 'kanshan-user-export'
  version: 1
  exportedAt: string
  user: SessionUser
  records: NoteRecord[]
  stanceHistory: { topicId: string; topicTitle: string | null; stanceLabel: string; replacedAt: string }[]
  messages: RemoteChatMessage[]
  readHistory: { topicId: string; date: string }[]
  explorations: Topic[]
  shares: unknown[]
  topicShares: unknown[]
}

/** 导出服务端权威数据，避免页面异步恢复期间遗漏笔记或追问。 */
export async function fetchUserExport(): Promise<UserExport> {
  return request('/me/export')
}

export interface ManagedShare {
  id: string
  kind: 'review' | 'topic'
  title: string
  summary?: string
  path: string
  createdAt: string
  expiresAt: string
  expired: boolean
  views?: number
  claims?: number
}

export async function fetchMyShares(): Promise<ManagedShare[]> {
  const result = await request<{ shares: ManagedShare[]; topicShares: ManagedShare[] }>('/me/shares')
  return [...result.shares, ...result.topicShares].sort((a, b) => b.createdAt.localeCompare(a.createdAt))
}

export async function saveInterests(interests: string[]): Promise<void> {
  if (!USE_API) return
  await request('/interests', { method: 'POST', body: { interests } })
}

export async function saveSettings(settings: ReaderSettings): Promise<void> {
  if (!USE_API) return
  await request('/settings', { method: 'PATCH', body: settings })
}

export interface MetaInfo {
  interests: string[]
  auth: string[]
  chat: string
  dailyChatLimit: number
}

/** 服务端是唯一权威；mock 模式回退到本地演示列表。 */
export async function fetchMeta(): Promise<MetaInfo> {
  if (!USE_API) return { interests: INTERESTS, auth: ['guest'], chat: 'mock', dailyChatLimit: 30 }
  return request('/meta', { auth: false })
}

/* ---------------- 内容 ---------------- */

/** 稳定哈希：同一字符串永远得到同一数值，用于按日期确定性轮换题目。 */
function hashStr(s: string): number {
  let h = 0
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0
  return Math.abs(h)
}

export async function getToday(interests: string[]): Promise<{ picks: Topic[]; more: Topic[]; read?: string[]; date?: string; contentDate?: string | null; contentUpdatedAt?: string | null }> {
  if (USE_API) {
    return request('/today')
  }
  await delay(250)
  // mock 模式用于评委零密钥复现：固定首题，保证演示脚本中的追问与话题始终一致。
  const dayKey = new Date().toISOString().slice(0, 10)
  const seed = hashStr(dayKey + interests.join(','))
  const anchor = TOPICS.find((t) => t.id === 't-ai-cs') ?? TOPICS[0]
  const ranked = TOPICS.filter((t) => t.id !== anchor.id).sort((a, b) => {
    const ai = interests.includes(a.category) ? 1 : 0
    const bi = interests.includes(b.category) ? 1 : 0
    if (bi !== ai) return bi - ai
    return hashStr(dayKey + a.id + seed) - hashStr(dayKey + b.id + seed)
  })
  const topics = [anchor, ...ranked]
  return { picks: topics.slice(0, 3), more: topics.slice(3) }
}

export async function getTopic(id: string, signal?: AbortSignal): Promise<Topic | undefined> {
  if (USE_API) {
    try {
      return await request<Topic>(`/topics/${encodeURIComponent(id)}/card`, { signal })
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) return undefined
      throw e
    }
  }
  await delay(150)
  return findDemoTopic(id)
}

export async function searchTopics(q: string): Promise<Topic[]> {
  if (USE_API) {
    // 后端无独立话题搜索接口，用 /today 的全量话题在客户端过滤。
    const { picks, more } = await request<{ picks: Topic[]; more: Topic[] }>('/today')
    const kw = q.trim().toLowerCase()
    if (!kw) return []
    return [...picks, ...more].filter(
      (t) => t.title.toLowerCase().includes(kw) || t.category.includes(kw) || t.hook.includes(kw) || t.intro.includes(kw),
    )
  }
  await delay(150)
  const kw = q.trim().toLowerCase()
  if (!kw) return []
  return TOPICS.filter(
    (t) => t.title.toLowerCase().includes(kw) || t.category.includes(kw) || t.hook.includes(kw) || t.intro.includes(kw),
  )
}

export async function markRead(topicId: string): Promise<{ curiosity: number }> {
  if (!USE_API) return { curiosity: 0 }
  return request(`/topics/${encodeURIComponent(topicId)}/read`, { method: 'POST', body: {} })
}

export interface StanceResult {
  record: NoteRecord
  curiosity: number
}

export async function saveStance(topicId: string, stanceId: string, note: string): Promise<StanceResult | null> {
  if (!USE_API) return null
  return request(`/topics/${encodeURIComponent(topicId)}/stance`, { method: 'POST', body: { stanceId, note } })
}

export interface NoteRecord {
  topicId: string
  topicTitle: string
  stanceId: string
  stanceLabel: string
  note: string
  date: string
  axis?: StanceAxis | 'undecided'
  /** 最近一次改变前的立场名称；仅服务端返回，用于“看山记得”的变化对照。 */
  previousStanceLabel?: string
}

export interface RemoteChatMessage extends ChatMessage {
  topicId: string
  topicTitle: string
}

export async function fetchAllMessages(): Promise<RemoteChatMessage[]> {
  if (!USE_API) return []
  const res = await request<{ messages: RemoteChatMessage[] }>('/messages')
  return res.messages
}

export interface MessagesPage {
  messages: ChatMessage[]
  nextCursor: string | null
}

export async function fetchMessages(topicId: string, before?: string): Promise<MessagesPage> {
  if (!USE_API) return { messages: [], nextCursor: null }
  const query = before ? `?before=${encodeURIComponent(before)}` : ''
  return request(`/topics/${encodeURIComponent(topicId)}/messages${query}`)
}

export async function fetchNotes(): Promise<NoteRecord[]> {
  if (!USE_API) return []
  const res = await request<{ records: NoteRecord[] }>('/notes')
  return res.records
}

/* ---------------- 聊天 ---------------- */

const CRISIS = /(不想活|想死|自杀|轻生|活着没意思|结束生命|伤害自己)/

export interface ChatChunk {
  text: string
  done: boolean
  citations?: Citation[]
  safety?: boolean
  curiosity?: number
  userMessageId?: string
  messageId?: string
  /** 服务端流式阶段提示（如 answering），不含正文，前端仅用于展示进度。 */
  stage?: 'answering'
  /** 服务端在流中推送的终端错误（done:true 时可能出现）。 */
  error?: { code: string; message: string }
}

export async function* streamChat(topic: Topic, question: string, signal?: AbortSignal): AsyncGenerator<ChatChunk> {
  if (USE_API) {
    yield* sseChat(topic.id, question, signal)
    return
  }
  await delay(400)
  if (CRISIS.test(question)) {
    const text =
      '听到你这么说，我很在意你现在的感受。你不需要一个人扛着这些。如果你有伤害自己的想法，请马上联系身边信任的人，或拨打 12356 心理援助热线；遇到紧急情况请拨打 120 或 110。我会一直在这里陪你聊。'
    yield* chunked(text)
    yield { text: '', done: true, safety: true }
    return
  }
  const [first, second] = topic.stances
  const a = first.sources[0]
  const b = (second ?? first).sources[0]
  const text = `关于「${question}」，我们可以先看看这个话题里的不同声音。\n\n持「${first.label}」观点的人认为：${first.evidence}比如 @${a.author} 说：“${a.excerpt}”\n\n也有人从另一个角度看：${(second ?? first).evidence}\n\n你可以先说说更在意什么，也可以记下还想了解的地方。`
  yield* chunked(text)
  yield {
    text: '',
    done: true,
    citations: [
      { sourceId: a.id, author: a.author, url: a.url },
      { sourceId: b.id, author: b.author, url: b.url },
    ],
  }
}

async function* chunked(text: string): AsyncGenerator<ChatChunk> {
  for (let i = 0; i < text.length; i += 60) {
    await delay(28)
    yield { text: text.slice(i, i + 60), done: false }
  }
}

/** 解析后端 SSE 流：每行 data: {...}，字段对应 ChatChunk；保留跨 chunk 半帧。 */
async function* sseChat(topicId: string, question: string, signal?: AbortSignal): AsyncGenerator<ChatChunk> {
  const token = getToken()
  let res: Response
  try {
    res = await fetch(`${API}/topics/${encodeURIComponent(topicId)}/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({ question }),
      signal,
    })
  } catch {
    if (signal?.aborted) throw new ApiError(0, 'REQUEST_ABORTED', '请求已取消')
    throw new ApiError(0, 'NETWORK_ERROR', '无法连接服务器')
  }
  if (!res.ok || !res.body) {
    const text = await res.text().catch(() => '')
    let code = 'UNKNOWN'
    let message = `请求失败（${res.status}）`
    try {
      const err = JSON.parse(text)?.error
      if (err?.code) code = err.code
      if (err?.message) message = err.message
    } catch {
      /* ignore */
    }
    if (res.status === 401 && token && getToken() === token && (code === 'SESSION_EXPIRED' || code === 'UNAUTHORIZED')) setToken(null)
    throw new ApiError(res.status, code, message)
  }
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader()
  let buf = ''
  try {
    for (;;) {
      const { done, value } = await reader.read()
      buf += value ?? ''
      const lines = buf.split('\n')
      buf = done ? '' : lines.pop() ?? ''
      for (const line of lines) {
        const frame = line.trim()
        if (!frame.startsWith('data:')) continue
        let chunk: ChatChunk
        try {
          chunk = JSON.parse(frame.slice(5))
        } catch {
          continue
        }
        if (typeof chunk?.text !== 'string' || typeof chunk.done !== 'boolean') continue
        yield chunk
        if (chunk.done) return
      }
      if (done) break
    }
  } catch {
    if (signal?.aborted) throw new ApiError(0, 'REQUEST_ABORTED', '请求已取消')
    throw new ApiError(0, 'NETWORK_ERROR', '对话连接已中断')
  } finally {
    const closed = reader.cancel().catch(() => {})
    reader.releaseLock()
    void closed
  }
  throw new ApiError(0, 'CHAT_INTERRUPTED', '回复未完整送达')
}

/* ---------------- 回顾 / 分享 / 埋点 ---------------- */

export interface WeeklyReview {
  from: string
  to: string
  records: NoteRecord[]
  stats: { reads: number; stances: number; questions: number }
  summary: string
  shareSummary: string
}

export async function fetchWeeklyReview(): Promise<WeeklyReview | null> {
  if (!USE_API) return null
  return request('/review/weekly')
}

export interface SharePayload {
  nickname: string
  count: number
  summary: string
  generatedAt: string
}

export async function createShare(includeNickname = false): Promise<{ id: string; path: string; payload: SharePayload; expiresAt?: string } | null> {
  if (!USE_API) return null
  return request('/share', { method: 'POST', body: { includeNickname } })
}

export async function deleteShare(id: string): Promise<{ ok: true }> {
  return request(`/shares/${encodeURIComponent(id)}`, { method: 'DELETE' })
}

export async function fetchShare(id: string): Promise<SharePayload> {
  return request(`/shares/${encodeURIComponent(id)}`)
}

type EventName = 'app_open' | 'topic_open' | 'card_complete' | 'stance_saved' | 'question_sent' | 'review_open' | 'share_clicked'

export async function track(name: EventName, opts: { topicId?: string; props?: Record<string, string | number | boolean | null> } = {}): Promise<void> {
  if (!USE_API || !getToken()) return
  try {
    await request('/events', { method: 'POST', body: { name, topicId: opts.topicId, props: opts.props ?? {} } })
  } catch {
    // 埋点失败不打断用户
  }
}

/* ---------------- 单题分享卡 ---------------- */

export interface TopicShareCard {
  title: string
  category: string
  hook: string
  stanceLabels: string[]
  answerCount: number
  topicId: string
  templateId?: string
}

/** mock 模式：把话题关键信息编码进链接，落地页无需登录即可预览。 */
export function encodeTopicShare(topic: Topic): string {
  const payload: TopicShareCard = {
    title: topic.title,
    category: topic.category,
    hook: topic.hook,
    stanceLabels: topic.stances.map((s) => s.label),
    answerCount: topic.answerCount,
    topicId: topic.id,
    templateId: demoShareTemplate(topic.id),
  }
  return btoa(encodeURIComponent(JSON.stringify(payload)))
}

export function decodeTopicShare(id: string): TopicShareCard | null {
  try {
    const v = JSON.parse(decodeURIComponent(atob(id)))
    if (!v || typeof v.title !== 'string' || v.title.length > 200 || typeof v.topicId !== 'string' || v.topicId.length > 100 ||
      typeof v.category !== 'string' || typeof v.hook !== 'string' || !Array.isArray(v.stanceLabels) || v.stanceLabels.length > 5 ||
      !v.stanceLabels.every((label: unknown) => typeof label === 'string' && label.length <= 100) ||
      (v.templateId !== undefined && typeof v.templateId !== 'string')) return null
    return v as TopicShareCard
  } catch {
    return null
  }
}

/* ---------------- 单题分享（API 模式，病毒链路） ---------------- */

/** 创建话题分享快照（公开可读、90 天有效、作者可撤销），同一话题幂等复用。 */
export async function createTopicShare(topicId: string): Promise<{ id: string; path: string }> {
  return request(`/topics/${encodeURIComponent(topicId)}/share`, { method: 'POST', body: {} })
}

export async function deleteTopicShare(id: string): Promise<{ ok: true }> {
  return request(`/topic-shares/${encodeURIComponent(id)}`, { method: 'DELETE' })
}

export interface SharedTopicPayload {
  topic: Topic
  createdAt: string
}

export async function fetchTopicShare(id: string): Promise<SharedTopicPayload> {
  return request(`/topic-shares/${encodeURIComponent(id)}`)
}

export interface ClaimResult {
  topic: Topic
  record?: NoteRecord
  curiosity: number
}

/** 认领分享：把快照物化为当前用户可互动的话题（公共话题直接复用），可附带预表态。 */
export async function claimTopicShare(id: string, stanceId?: string): Promise<ClaimResult> {
  return request(`/topic-shares/${encodeURIComponent(id)}/claim`, { method: 'POST', body: stanceId ? { stanceId } : {} })
}

const PENDING_CLAIM_KEY = 'kanshan-pending-claim'

/** 访客在分享落地页选好立场后暂存，注册/选完兴趣后由 runPendingClaim 承接。 */
export function stashPendingClaim(shareId: string, stanceId?: string): void {
  localStorage.setItem(PENDING_CLAIM_KEY, JSON.stringify({ shareId, stanceId }))
}

export function readPendingClaim(): { shareId: string; stanceId?: string } | null {
  try {
    const raw = localStorage.getItem(PENDING_CLAIM_KEY)
    if (!raw) return null
    const v = JSON.parse(raw)
    return typeof v?.shareId === 'string' ? { shareId: v.shareId, stanceId: typeof v.stanceId === 'string' ? v.stanceId : undefined } : null
  } catch {
    return null
  }
}

export function clearPendingClaim(): void {
  localStorage.removeItem(PENDING_CLAIM_KEY)
}

/** 兼容旧调用方；新流程应在认领成功后才清除暂存。 */
export function consumePendingClaim(): { shareId: string; stanceId?: string } | null {
  const pending = readPendingClaim()
  if (pending) clearPendingClaim()
  return pending
}

/* ---------------- 运营数据看板 ---------------- */

export interface MyStats {
  from: string
  to: string
  funnel: {
    appOpen: number
    topicOpen: number
    cardComplete: number
    stanceSaved: number
    questionSent: number
    shareClicked: number
    topicOpenRate: number
    completionRate: number
    stanceRate: number
    shareRate: number
  }
}

export async function fetchMyStats(): Promise<MyStats | null> {
  if (!USE_API) return null
  return request('/stats/me')
}

/* ---------------- 今日热榜（真实知乎） ---------------- */

export interface HotItem {
  id: string
  title: string
  heat: string | number
  url: string
}

export type PreviewHeadline = Pick<HotItem, 'id' | 'title'>
let previewHotCache: { promise: Promise<PreviewHeadline[]>; expiresAt: number } | undefined

export function fetchPreviewHot(): Promise<PreviewHeadline[]> {
  if (previewHotCache && previewHotCache.expiresAt > Date.now()) return previewHotCache.promise
  const clear = () => { if (previewHotCache?.promise === pending) previewHotCache = undefined }
  const pending = request<{ items: PreviewHeadline[] }>('/preview/hot?v=2', { auth: false })
    .then(({ items }) => {
      if (!items.length) clear()
      return items
    })
    .catch(error => { clear(); throw error })
  previewHotCache = { promise: pending, expiresAt: Date.now() + 30_000 }
  return pending
}

export async function fetchHot(limit = 10): Promise<HotItem[]> {
  if (!USE_API) {
    // mock 模式：返回演示话题的标题作为“热榜”
    await delay(200)
    return TOPICS.slice(0, limit).map((t) => ({ id: t.id, title: t.title, heat: t.heat, url: `https://www.zhihu.com/search?type=content&q=${encodeURIComponent(t.title)}` }))
  }
  const res = await request<{ items: HotItem[] }>(`/hot?limit=${limit}`)
  return res.items
}

/* ---------------- 现场生成观点光谱（探索任意问题） ---------------- */

export interface ExploreResult {
  topic: Topic | null
  generatedAt: string
  cached?: boolean
  crisis?: boolean
  content?: string
}

export async function exploreHotQuestion(hotId: string, signal?: AbortSignal): Promise<ExploreResult> {
  if (USE_API) return request('/explore', { body: { hotId }, signal })
  const topic = findDemoTopic(hotId)
  if (!topic) throw new ApiError(404, 'HOT_TOPIC_NOT_FOUND', '这条演示话题暂不可用')
  return exploreQuestion(topic.title, signal)
}

/** API 模式由后端生成并按用户保存；演示模式只使用本地样例。 */
export async function exploreQuestion(question: string, signal?: AbortSignal): Promise<ExploreResult> {
  if (!USE_API) {
    await delay(400)
    if (CRISIS.test(question)) {
      return {
        topic: null,
        crisis: true,
        content: '听到你这么说，我很在意你现在的感受。你不需要一个人扛着这些。如果你有伤害自己的想法，请马上联系身边信任的人，或拨打 12356 心理援助热线；遇到紧急情况请拨打 120 或 110。我会一直在这里陪你聊。',
        generatedAt: new Date().toISOString(),
      }
    }
    return { topic: createDemoExploration(question), generatedAt: new Date().toISOString() }
  }
  return request('/explore', { method: 'POST', body: { question }, signal })
}
