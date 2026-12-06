import { readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const stylesDir = resolve(import.meta.dirname, '../src/styles')
const tokensCss = readFileSync(join(stylesDir, 'tokens.css'), 'utf8')

describe('设计令牌完整性与运行时契约', () => {
  it('所有样式引用的 CSS 变量均在 tokens.css 中定义', () => {
    const defined = new Set<string>()
    for (const match of tokensCss.matchAll(/(--[a-z0-9-]+)\s*:/gi)) {
      defined.add(match[1])
    }

    const undefinedRefs: Array<{ file: string; token: string }> = []
    for (const file of readdirSync(stylesDir).filter((name) => name.endsWith('.css'))) {
      const content = readFileSync(join(stylesDir, file), 'utf8')
      for (const match of content.matchAll(/var\(\s*(--[a-z0-9-]+)\s*[,)]/gi)) {
        const token = match[1]
        if (!defined.has(token)) undefinedRefs.push({ file, token })
      }
    }

    expect(undefinedRefs).toEqual([])
  })

  it('保留运行时代码（stanceHex 与 Canvas 海报）读取的核心令牌', () => {
    const required = [
      '--ui-paper',
      '--ui-ink',
      '--ui-accent',
      '--ui-muted',
      '--ui-wash',
      '--ui-serif',
      '--stance-1',
      '--stance-2',
      '--stance-3',
      '--stance-4',
      '--stance-5',
    ]
    for (const token of required) {
      expect(tokensCss).toContain(`${token}:`)
    }
  })
})
