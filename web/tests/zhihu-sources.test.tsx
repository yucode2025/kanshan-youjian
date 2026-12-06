import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { TopicOrigin } from '../src/components/ReadingBrand'
import { ZhihuAnswer } from '../src/components/ZhihuAnswer'
import type { Source } from '../src/types'

const source: Source = {
  id: 'a1', author: '读者甲', votes: 42, excerpt: '先确认这个结论来自哪组数据。',
  url: 'https://www.zhihu.com/question/123/answer/456',
}

const searchUrl = 'https://www.zhihu.com/search?type=content&q=test'

describe('知乎来源标注', () => {
  it('区分真实知乎讨论与演示样例', () => {
    const { rerender } = render(<TopicOrigin provenance="zhihu" />)
    expect(screen.getByText('知乎讨论')).toBeTruthy()
    rerender(<TopicOrigin provenance="demo" />)
    expect(screen.getByText('演示样例')).toBeTruthy()
    expect(screen.queryByText('知乎讨论')).toBeNull()
  })

  it('真实原文显示作者、赞同和回源入口', () => {
    render(<ZhihuAnswer source={source} isZhihu />)
    expect(screen.getByText('读者甲')).toBeTruthy()
    expect(screen.getByText('42 人赞同')).toBeTruthy()
    expect(screen.getByText(source.excerpt).tagName).toBe('BLOCKQUOTE')
    const link = screen.getByRole('link', { name: '在知乎查看原文' })
    expect(link.getAttribute('href')).toBe(source.url)
    expect(link.getAttribute('rel')).toBe('noopener noreferrer')
  })

  it('检索降级不是原文，演示票数不展示', () => {
    render(<ZhihuAnswer source={{ ...source, url: searchUrl }} isZhihu={false} />)
    expect(screen.getByText('样例')).toBeTruthy()
    expect(screen.queryByText(/人赞同/)).toBeNull()
    expect(screen.queryByRole('link', { name: '在知乎查看原文' })).toBeNull()
    expect(screen.getByRole('link', { name: '在知乎搜索相关讨论' }).getAttribute('href')).toBe(searchUrl)
  })

  it('真实样本缺少原文或有效赞同数时，不冒充原回答或精确点赞数据', () => {
    render(<ZhihuAnswer source={{ ...source, url: searchUrl, votes: 0 }} isZhihu />)
    expect(screen.queryByText(/人赞同/)).toBeNull()
    expect(screen.queryByRole('link', { name: '在知乎查看原文' })).toBeNull()
    expect(screen.getByRole('link', { name: '在知乎搜索相关讨论' })).toBeTruthy()
  })
})
