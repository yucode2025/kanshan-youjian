import { ExternalLink } from 'lucide-react'
import type { Source } from '../types'

function sourceLink(raw: string, isZhihu: boolean) {
  try {
    const url = new URL(raw)
    const zhihuHost = url.hostname === 'zhihu.com' || url.hostname.endsWith('.zhihu.com')
    if (url.protocol !== 'https:' || !zhihuHost) return null
    const search = /^\/search(?:\/|$)/.test(url.pathname)
    const article = /^\/(?:question\/\d+(?:\/answer\/\d+)?|answer\/\d+|p\/\d+|zvideo\/\d+)(?:\/|$)/.test(url.pathname)
    const label = search ? '在知乎搜索相关讨论' : !isZhihu ? '打开示例链接' : article ? '在知乎查看原文' : '在知乎查看来源'
    return { href: url.href, label }
  } catch {
    return null
  }
}

export function ZhihuAnswer({ source, isZhihu }: { source: Source; isZhihu: boolean }) {
  const link = sourceLink(source.url, isZhihu)
  return (
    <figure className="source">
      <figcaption className="source__byline">
        <strong>{source.author}</strong>
        {!isZhihu && <span className="tag">样例</span>}
        {isZhihu && source.votes > 0 && <span>{source.votes.toLocaleString('zh-CN')} 人赞同</span>}
      </figcaption>
      <blockquote className="source__quote">{source.excerpt}</blockquote>
      {link && (
        <a className="source__link" href={link.href} target="_blank" rel="noopener noreferrer">
          {link.label}
          <ExternalLink size={14} aria-hidden="true" />
        </a>
      )}
    </figure>
  )
}
