// CORS 白名单解析：校验与运行时共用同一结果。
// 兼容「逗号后带空格」「尾斜杠」「大小写主机名」等手写习惯，避免第二个域名静默失效或 OAuth 被误判禁用。
export function parseOrigins(raw) {
  const origins = []
  const invalid = []
  const seen = new Set()
  const items = Array.isArray(raw) ? raw : String(raw ?? '').split(',')
  for (const item of items) {
    const value = String(item ?? '').trim()
    if (!value) continue
    let origin
    try {
      const url = new URL(value)
      if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('unsupported protocol')
      origin = url.origin
    } catch {
      invalid.push(value)
      continue
    }
    if (seen.has(origin)) continue
    seen.add(origin)
    origins.push(origin)
  }
  return { origins, invalid }
}