import type { ReactNode } from 'react'
import type { Citation } from '../types'
import { normalizeCitationText } from './citations'

/* 只渲染文本、粗体和已验证的来源链接，不执行模型返回的 HTML。 */
export function CitedText({ text, citations = [] }: { text: string; citations?: Citation[] }) {
  const inline = new Map(citations.map((citation, index) => [citation.sourceId, { ...citation, index: index + 1 }]))
  // 兼容旧话题中模型输出的“zs1、zs2”等无方括号标记；只匹配已验证的实际来源。
  const normalized = normalizeCitationText(text, citations)
  const parts: ReactNode[] = []
  const pattern = /\[([a-zA-Z0-9_-]+)\]|\*\*([^*\n]+)\*\*/g
  let cursor = 0
  for (const match of normalized.matchAll(pattern)) {
    const offset = match.index ?? 0
    if (offset > cursor) parts.push(normalized.slice(cursor, offset))
    const citation = inline.get(match[1])
    if (citation) {
      parts.push(
        <a key={`${offset}-source`} className="inline-citation" href={citation.url} target="_blank" rel="noopener noreferrer" title={`${citation.author} · 在知乎查看原文`} aria-label={`来源 ${citation.index}：${citation.author}`}>
          [{citation.index}]
        </a>,
      )
    } else if (match[2]) parts.push(<strong key={`${offset}-bold`}>{match[2]}</strong>)
    else parts.push(match[0])
    cursor = offset + match[0].length
  }
  if (cursor < normalized.length) parts.push(normalized.slice(cursor))
  return <span className="pre">{parts.length ? parts : normalized}</span>
}
