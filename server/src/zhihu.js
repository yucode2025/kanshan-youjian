const BASE = 'https://developer.zhihu.com'

/**
 * 随密钥变化重建客户端的外观：secretSource() 每次调用返回当前密钥，密钥变化后下一次请求即使用新值。
 * 热榜等缓存随客户端一起重置，避免旧密钥的结果被继续返回。
 */
export function createLiveZhihuClient(secretSource, transport = fetch) {
  let secret = null
  let client = null
  const current = () => {
    const next = secretSource()
    if (next !== secret || !client) {
      secret = next
      client = createZhihuClient(next, transport)
    }
    return client
  }
  return {
    get configured() { return Boolean(secretSource()) },
    hot: (...args) => current().hot(...args),
    search: (...args) => current().search(...args),
    answer: (...args) => current().answer(...args),
    searchSources: (...args) => current().searchSources(...args),
  }
}

export function createZhihuClient(secret, transport = fetch) {
  const cache = new Map()
  const pending = new Map()
  const error = (statusCode, code, message) => Object.assign(new Error(message), { statusCode, code })
  async function call(path, { query, body, signal } = {}) {
    if (!secret) throw error(503, 'ZHIHU_NOT_CONFIGURED', '未配置 ZHIHU_ACCESS_SECRET')
    const url = new URL(path, BASE)
    for (const [k, v] of Object.entries(query ?? {})) url.searchParams.set(k, String(v))
    const key = url.href
    const cached = cache.get(key)
    if (!body && cached?.expires > Date.now()) return cached.data
    if (!body && pending.has(key)) return pending.get(key)
    const task = (async () => {
      let response
      try {
        response = await transport(url, {
          method: body ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.any([AbortSignal.timeout(45000), ...(signal ? [signal] : [])]),
          headers: { Authorization: `Bearer ${secret}`, 'X-Request-Timestamp': String(Math.floor(Date.now() / 1000)), 'Content-Type': 'application/json' },
          ...(body ? { body: JSON.stringify(body) } : {}),
        })
      } catch { throw error(502, 'ZHIHU_UNAVAILABLE', '知乎服务暂时无法连接') }
      if (!response.ok) throw error(502, 'ZHIHU_UPSTREAM_ERROR', `知乎服务返回 HTTP ${response.status}`)
      let payload
      try { payload = await response.json() } catch { throw error(502, 'ZHIHU_INVALID_RESPONSE', '知乎服务返回非 JSON 数据') }
      if (!body) {
        if (payload.Code !== 0 || !payload.Data || !Array.isArray(payload.Data.Items)) throw error(502, 'ZHIHU_BUSINESS_ERROR', '知乎接口返回业务错误或响应格式异常')
        if (cache.size >= 100) cache.delete(cache.keys().next().value)
        cache.set(key, { expires: Date.now() + 5 * 60 * 1000, data: payload.Data })
        return payload.Data
      }
      if (typeof payload.choices?.[0]?.message?.content !== 'string') throw error(502, 'ZHIHU_INVALID_RESPONSE', '知乎直答响应格式异常')
      return payload
    })()
    if (!body) pending.set(key, task)
    try { return await task } finally { if (!body) pending.delete(key) }
  }
  return {
    configured: Boolean(secret),
    hot: limit => call('/api/v1/content/hot_list', { query: { Limit: limit } }),
    search: (query, count) => call('/api/v1/content/zhihu_search', { query: { Query: query, Count: count } }),
    answer: (question, model, options = {}) => call('/v1/chat/completions', { body: { model, messages: [{ role: 'user', content: question }], stream: false }, signal: options.signal }),
    /** 把搜索结果清洗成统一的 sources 格式，供观点聚类使用。 */
    async searchSources(query, count = 8, options = {}) {
      const data = await call('/api/v1/content/zhihu_search', { query: { Query: query, Count: count }, signal: options.signal })
      return normalizeSources(data?.Items ?? [], query, count)
    },
  }
}

/*
 * 搜索接口的返回字段官方文档没有给出完整字段表，这里按候选名依次取值（优先官方命名）。
 * `npm run selftest -- --with-upstream` 会报告各字段在真实响应中的命中情况，
 * 命中不全时按输出里的首条字段名在这里补充映射。
 */
export const SEARCH_FIELD_KEYS = {
  author: ['Author.Name', 'Author.name', 'AuthorName', 'author.name', 'author_name', 'Author', 'author', 'UserName'],
  votes: ['VoteUpCount', 'VoteupCount', 'VoteCount', 'voteup_count', 'VoteUp', 'LikeCount', 'like_count'],
  excerpt: ['ContentText', 'Content', 'Excerpt', 'Summary', 'content', 'excerpt', 'summary', 'Text'],
  title: ['Title', 'title'],
  url: ['Url', 'URL', 'Link', 'url', 'link'],
}

/** 按候选路径取第一个非空值；VoteUpCount 为 0 时是有效值，不会被后面的候选覆盖。 */
function firstDefined(item, keys) {
  for (const key of keys) {
    const value = key.split('.').reduce((node, part) => (node == null ? undefined : node[part]), item)
    if (value !== undefined && value !== null && value !== '') return value
  }
  return undefined
}

const isZhihuHttps = value => {
  try { const url = new URL(value); return url.protocol === 'https:' && (url.hostname === 'zhihu.com' || url.hostname.endsWith('.zhihu.com')) } catch { return false }
}

/** 单条搜索结果 → source（不含 id）；没有可用摘要的条目被剔除，避免整批生成因 schema 校验失败。 */
export function normalizeSource(item, query) {
  const text = value => (value === undefined || value === null ? '' : String(value)).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
  const excerpt = text(firstDefined(item, SEARCH_FIELD_KEYS.excerpt) ?? firstDefined(item, SEARCH_FIELD_KEYS.title)).slice(0, 300)
  if (!excerpt) return null
  const rawVotes = Number(firstDefined(item, SEARCH_FIELD_KEYS.votes))
  const rawUrl = firstDefined(item, SEARCH_FIELD_KEYS.url)
  return {
    // 作者字段未命中时保留条目并标为「知乎用户」，来源仍可通过链接查证。
    author: text(firstDefined(item, SEARCH_FIELD_KEYS.author)).slice(0, 100) || '知乎用户',
    votes: Number.isInteger(rawVotes) && rawVotes >= 0 ? rawVotes : 0,
    excerpt,
    url: typeof rawUrl === 'string' && isZhihuHttps(rawUrl) ? rawUrl : `https://www.zhihu.com/search?type=content&q=${encodeURIComponent(query)}`,
  }
}

export function normalizeSources(items, query, count = items.length) {
  return items.slice(0, count).map(item => normalizeSource(item, query)).filter(Boolean).map((source, i) => ({ id: `zs${i + 1}`, ...source }))
}

/** 诊断用：各字段在真实搜索结果中的命中数，以及首条结果的字段名（只含字段名，不含内容）。 */
export function sourceFieldCoverage(items = []) {
  const hit = keys => items.filter(item => firstDefined(item, keys) !== undefined).length
  const { author, excerpt, url, votes } = SEARCH_FIELD_KEYS
  return { total: items.length, author: hit(author), excerpt: hit(excerpt), url: hit(url), votes: hit(votes), sampleKeys: items[0] && typeof items[0] === 'object' ? Object.keys(items[0]).slice(0, 40) : [] }
}
