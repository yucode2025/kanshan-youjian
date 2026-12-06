import type { Stance, StanceAxis } from './types'

const STANCE_COUNT = 5

export const stanceColor = (i: number) => `var(--stance-${(i % STANCE_COUNT) + 1})`

export function stanceHex(i: number): string {
  return getComputedStyle(document.documentElement).getPropertyValue(`--stance-${(i % STANCE_COUNT) + 1}`).trim()
}

const FALLBACK_AXES: StanceAxis[] = ['for', 'mixed', 'against']

export function stanceAxisClass(stances: Array<{ axis?: StanceAxis }>, index: number): string {
  const axis = stances[index]?.axis ?? FALLBACK_AXES[index % FALLBACK_AXES.length]
  let seen = 0
  for (let i = 0; i < index; i += 1) {
    const prev = stances[i]?.axis ?? FALLBACK_AXES[i % FALLBACK_AXES.length]
    if (prev === axis) seen += 1
  }
  return seen > 0 ? `ax-${axis}-2` : `ax-${axis}`
}

export function axisClassFor(axis?: StanceAxis | 'undecided'): string {
  if (axis === 'for') return 'ax-for'
  if (axis === 'mixed') return 'ax-mixed'
  if (axis === 'against') return 'ax-against'
  return 'ax-undecided'
}

export function axisLabel(axis?: StanceAxis | 'undecided'): string {
  if (axis === 'for') return '支持'
  if (axis === 'mixed') return '看情况'
  if (axis === 'against') return '反对'
  if (axis === 'undecided') return '还没想好'
  return ''
}

/** 计算所选观点在光谱条上的中心百分比位置（0-100）。 */
export function stanceNeedlePercent(stances: Stance[], stanceId?: string): number | null {
  if (!stanceId || stanceId === 'undecided') return null
  const total = stances.reduce((sum, s) => sum + Math.max(0, s.share), 0)
  if (total <= 0) return null
  let acc = 0
  for (const s of stances) {
    const share = Math.max(0, s.share)
    if (s.id === stanceId) return ((acc + share / 2) / total) * 100
    acc += share
  }
  return null
}

/** HTTP 等非安全上下文没有 crypto.randomUUID，用随机字节生成等价的 v4 标识。 */
export function newId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  const bytes = new Uint8Array(16)
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') crypto.getRandomValues(bytes)
  else for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256)
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

/** 非 HTTPS 源没有 navigator.clipboard，退回隐藏 textarea + execCommand。 */
export async function copyText(text: string): Promise<boolean> {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text)
      return true
    } catch { /* 权限或非安全上下文，走降级 */ }
  }
  try {
    const el = document.createElement('textarea')
    el.value = text
    el.setAttribute('readonly', '')
    el.style.position = 'fixed'
    el.style.top = '-9999px'
    document.body.appendChild(el)
    el.select()
    const ok = document.execCommand('copy')
    el.remove()
    return ok
  } catch {
    return false
  }
}

/** 按像素宽度折行，供 canvas 绘制中文标题。 */
export function wrapText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const lines: string[] = []
  let line = ''
  for (const ch of text) {
    if (ctx.measureText(line + ch).width > maxWidth && line) {
      lines.push(line)
      line = ch
    } else {
      line += ch
    }
  }
  if (line) lines.push(line)
  return lines
}

export function formatDate(iso: string) {
  const d = new Date(iso)
  return `${d.getMonth() + 1}月${d.getDate()}日`
}

const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六']

export function dayWithWeekday(iso: string) {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return `${d.getMonth() + 1} 月 ${d.getDate()} 日，星期${WEEKDAYS[d.getDay()]}`
}

export function relativeDayLabel(iso: string) {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const now = new Date()
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  const target = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  const diff = Math.round((today - target) / (24 * 3600 * 1000))
  if (diff <= 0) return '今天'
  if (diff === 1) return '昨天'
  if (diff <= 14) return `${diff} 天前`
  return formatDate(iso)
}

export function isThisWeek(iso: string) {
  return Date.now() - new Date(iso).getTime() < 7 * 24 * 3600 * 1000
}

/** Last n calendar days, oldest first, as "M/D" labels plus a ymd key and short weekday. */
export function lastDays(n: number) {
  return Array.from({ length: n }, (_, i) => {
    const d = new Date()
    d.setDate(d.getDate() - (n - 1 - i))
    return {
      key: d.toDateString(),
      label: `${d.getMonth() + 1}/${d.getDate()}`,
      weekday: WEEKDAYS[d.getDay()],
      full: `${d.getMonth() + 1} 月 ${d.getDate()} 日`,
    }
  })
}

export function sameDay(iso: string, key: string) {
  return new Date(iso).toDateString() === key
}

export function todayLabel() {
  const d = new Date()
  return `${d.getFullYear()} 年 ${d.getMonth() + 1} 月 ${d.getDate()} 日　星期${WEEKDAYS[d.getDay()]}`
}

export function greeting() {
  const h = new Date().getHours()
  if (h < 6) return '夜深了。'
  if (h < 11) return '早上好。'
  if (h < 14) return '午间好。'
  if (h < 18) return '下午好。'
  return '晚上好。'
}
