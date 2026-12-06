import type { Citation } from '../types'

const sourceId = (id: string) => id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

// 旧内容没有结构化标记时，仅在明确的引用语境中兼容裸 ID；避免把普通句子的子串当成来源。
const legacyContext = '(?:根据|依据|按照|参见|参考|来自|正如|比如|例如|和)'

export function normalizeCitationText(text: string, citations: Citation[] = []) {
  return citations.reduce((content, citation) => {
    const id = sourceId(citation.sourceId)
    return content.replace(
      new RegExp(`(?<![A-Za-z0-9_\\[])(?:${legacyContext})?(${id})(?![A-Za-z0-9_\\]])`, 'g'),
      (match, _id, offset: number, original: string) => {
        const prefix = match.slice(0, match.length - citation.sourceId.length)
        if (!prefix && offset > 0 && !/[\s，。！？；：、,.!?;:()[\]{}「」『』“”"'<>]/.test(original[offset - 1])) return match
        return `${prefix} [${citation.sourceId}] `
      },
    )
  }, text)
}

export function hasInlineCitation(text: string, citations: Citation[], sourceId: string) {
  return normalizeCitationText(text, citations).includes(`[${sourceId}]`)
}
