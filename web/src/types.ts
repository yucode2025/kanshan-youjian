export type Mood = 'curious' | 'thinking' | 'surprised' | 'happy'

export interface Source {
  id: string
  author: string
  votes: number
  excerpt: string
  url: string
}

/** 观点的统一立场维度，用于跨题统计（“我常站在…”），避免各题标签不可比。 */
export type StanceAxis = 'for' | 'against' | 'mixed'

export interface Stance {
  id: string
  label: string
  claim: string
  evidence: string
  share: number
  sources: Source[]
  /** 倾向维度：for=倾向支持，against=倾向反对，mixed=看情况/中立。 */
  axis?: StanceAxis
}

export interface Topic {
  id: string
  title: string
  category: string
  heat: string
  hook: string
  intro: string
  answerCount: number
  stances: Stance[]
  suggestions: string[]
  /** 数据来源：demo=演示样例，zhihu=知乎真实内容。仅 API 模式返回。 */
  provenance?: 'demo' | 'zhihu'
}

export interface Citation {
  sourceId: string
  author: string
  url: string
}

export interface ChatMessage {
  id: string
  role: 'user' | 'kanshan'
  content: string
  citations?: Citation[]
  safety?: boolean
  date?: string
  /** 追问在流式中断/校验失败时的终端错误；UI 用气泡文案展示并允许重试。 */
  error?: { code: string; message: string }
  /** 流式生成中的阶段提示，仅用于展示，不写入正文。 */
  stage?: 'answering'
}

export interface StanceRecord {
  topicId: string
  topicTitle: string
  stanceId: string
  stanceLabel: string
  note: string
  date: string
  /** 统一立场维度（for/against/mixed），用于跨题统计；'还没想好' 记为 undecided。 */
  axis?: StanceAxis | 'undecided'
  /** 最近一次改变前的立场名称；仅服务端返回，用于“看山记得”的变化对照。 */
  previousStanceLabel?: string
}

export interface User {
  username?: string | null
  zhihuLinked?: boolean
  nickname: string
  guest: boolean
}
