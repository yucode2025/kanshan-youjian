import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { CitedText } from '../src/components/CitedText'
import { hasInlineCitation, normalizeCitationText } from '../src/components/citations'

describe('模型正文展示', () => {
  it('技术来源 ID 转为对应原文链接，粗体不暴露 Markdown 符号', () => {
    render(<CitedText text={'**有不同角度** [zs2] [unknown]'} citations={[{ sourceId: 'zs2', author: '真实作者', url: 'https://www.zhihu.com/answer/2' }]} />)
    const link = screen.getByRole('link', { name: '来源 1：真实作者' })
    expect(link.getAttribute('href')).toBe('https://www.zhihu.com/answer/2')
    expect(link.getAttribute('rel')).toContain('noopener')
    expect(screen.getByText('有不同角度').tagName).toBe('STRONG')
    expect(document.body.textContent).toContain('[unknown]')
    expect(document.body.textContent).not.toContain('zs2')
    expect(document.body.textContent).not.toContain('**')
  })

  it('模型正文不执行 HTML', () => {
    const { container } = render(<CitedText text={'安全 <img src=x> [zs1]'} citations={[{ sourceId: 'zs1', author: '作者', url: 'https://www.zhihu.com/answer/1' }]} />)
    expect(container.querySelector('img')).toBeNull()
    expect(container.textContent).toContain('安全 <img src=x> [1]')
  })

  it('旧内容的裸来源 ID 只在精确匹配时转成链接', () => {
    render(<CitedText text={'zs1认为如此；非zs1文本不改动。'} citations={[{ sourceId: 'zs1', author: '作者', url: 'https://www.zhihu.com/answer/1' }]} />)
    expect(screen.getByRole('link', { name: '来源 1：作者' })).toBeTruthy()
    expect(document.body.textContent).toContain('非zs1文本不改动')
    expect(document.body.textContent).toContain('[1]')
    expect(screen.getAllByRole('link', { name: '来源 1：作者' })).toHaveLength(1)
  })

  it('中文语境中可识别独立来源，但不改写单词或伪造来源', () => {
    const citations = [{ sourceId: 'zs1', author: '作者', url: 'https://www.zhihu.com/answer/1' }, { sourceId: 'zs6', author: '另一位作者', url: 'https://www.zhihu.com/answer/6' }]
    const normalized = normalizeCitationText('根据zs1的说法，nonzs1word不改动。', citations)
    expect(normalized).toBe('根据 [zs1] 的说法，nonzs1word不改动。')
    expect(hasInlineCitation(normalized, citations, 'zs1')).toBe(true)
    expect(hasInlineCitation('根据zs9的说法', citations, 'zs9')).toBe(false)
    expect(normalizeCitationText('未知[unknown]不链接', citations)).toContain('[unknown]')
    expect(hasInlineCitation('根据zs1的说法', citations, 'zs1')).toBe(true)
    expect(normalizeCitationText('作者甲和zs6也提到了', citations)).toContain('和 [zs6] ')
  })
})
