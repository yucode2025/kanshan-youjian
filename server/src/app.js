import Fastify from 'fastify'
import cors from '@fastify/cors'
import helmet from '@fastify/helmet'
import rateLimit from '@fastify/rate-limit'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { z } from 'zod'
import { openDatabase, transaction } from './db.js'
import { crisisPattern, CRISIS_REPLY, exploreQuestion, INTERESTS, topicSchema } from './model.js'
import { CHAT_PROVIDER_POLICIES, createChatRouter } from './chat-router.js'
import { CHAT_SETTINGS, normalizeChatSetting } from './chat-settings.js'
import { createLiveZhihuClient } from './zhihu.js'
import { createRuntimeConfig } from './lib/runtime-config.js'
import { refreshDailyTopics, localDay } from './daily-topics.js'
import { registerUserAuth, zhihuLoginRequired } from './user-auth.js'
import { createJobs, localClock } from './jobs.js'
import { runUpstreamChecks } from './upstream-check.js'
import { createTopicReviews } from './topic-reviews.js'
import { finishAutomaticPublication } from './auto-publication.js'
import { createOperationsSettings, operationsSchema, reviewCheckTopic, timeOfDay } from './operations-settings.js'
import { reviewEndpoint } from './review-model.js'
import { cleanupGuests, DEFAULT_GRACE_DAYS, purgeUser } from './guest-cleanup.js'
import { assertConfig, TRIPLE_GROUPS } from './config-check.js'
import { parseOrigins } from './lib/origins.js'
import { rateBucketKey, resolveTrustProxy } from './lib/identity.js'
import { hashPassword, verifyPassword, dummyVerify } from './lib/password.js'
import { auditAuth } from './auth-audit.js'

const ADMIN_PASSWORD_MIN = 12
const ADMIN_LOCK_THRESHOLD = 5
const ADMIN_LOCK_MINUTES = 15

const hash = value => createHash('sha256').update(value).digest('hex')
const now = () => new Date().toISOString()
const fail = (statusCode, code, message) => Object.assign(new Error(message), { statusCode, code })
const parse = (schema, value) => schema.parse(value)
const hotIdSchema = z.string().regex(/^(?:[1-9]\d{0,19}|h-[a-f0-9]{24})$/)
const exploreInput = z.union([
  z.object({ question: z.string().trim().min(2).max(200) }).strict(),
  z.object({ hotId: hotIdSchema }).strict(),
])
function hotTopicId(item) {
  try {
    const url = new URL(item?.Url)
    if (url.protocol === 'https:' && !url.username && !url.password && (url.hostname === 'zhihu.com' || url.hostname.endsWith('.zhihu.com'))) {
      const match = url.pathname.match(/^\/question\/([1-9]\d{0,19})\/?$/)
      if (match) return match[1]
    }
  } catch { /* 没有知乎问题链接的热榜条目使用内容 ID。 */ }
  return `h-${hash(`${item?.Url ?? ''}\0${item?.Title ?? ''}`).slice(0, 24)}`
}
const hotTitle = item => typeof item?.Title === 'string' ? item.Title.trim().slice(0, 200) : ''
const __dirname = dirname(fileURLToPath(import.meta.url))
const escapeHtml = value => String(value).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch])
const SHELL_META = /<title>[^<]*<\/title>\s*|<meta\s+(?:name="(?:description|twitter:[^"]+)"|property="og:[^"]+")[^>]*>\s*/g
function withShareMeta(shell, topic, id, origin) {
  const title = `${topic.title} · 看山有见`
  const description = Array.from(topic.hook).slice(0, 100).join('')
  const tags = [
    `<title>${escapeHtml(title)}</title>`,
    `<meta name="description" content="${escapeHtml(description)}" />`,
    '<meta name="twitter:card" content="summary" />',
    '<meta property="og:type" content="article" />',
    '<meta property="og:site_name" content="看山有见" />',
    `<meta property="og:title" content="${escapeHtml(title)}" />`,
    `<meta property="og:description" content="${escapeHtml(description)}" />`,
    `<meta property="og:url" content="${escapeHtml(`${origin}/t/${id}`)}" />`,
    `<meta property="og:image" content="${escapeHtml(`${origin}/kanshan.png`)}" />`,
  ]
  return shell.replace(SHELL_META, '').replace('</head>', `${tags.join('\n    ')}\n  </head>`)
}
function withUnavailableShare(shell) {
  const tags = [
    '<title>分享已失效 · 看山有见</title>',
    '<meta name="robots" content="noindex" />',
  ]
  const fallback = '<div id="root"><main><h1>分享链接不存在或已过期</h1><p>这张分享卡可能已被撤销，或链接已过期。</p><a href="/">去看山有见</a></main></div>'
  return shell
    .replace(SHELL_META, '')
    .replace('</head>', `${tags.join('\n    ')}\n  </head>`)
    .replace(/<div id="root">\s*<\/div>/, fallback)
}

export async function createApp(options = {}) {
  const env = { ...process.env, ...(options.env ?? {}) }
  const requireZhihu = env.AUTH_ZHIHU_REQUIRED?.trim() === '1'
  // 运营后台静态页（server/assets/admin），随后端包发布，不依赖前端源码树。
  const adminHtmlPath = options.adminHtmlPath ?? join(__dirname, '../assets/admin/admin.html')
  const webIndexPath = options.webIndexPath ?? join(__dirname, '../../web/dist/index.html')
  const originSource = options.origins ?? process.env.CORS_ORIGINS ?? 'http://localhost:5173,http://127.0.0.1:5173'
  const config = {
    dbPath: options.dbPath ?? process.env.DB_PATH ?? './data/kanshan.sqlite',
    origins: parseOrigins(originSource).origins,
    modelTransport: options.modelTransport,
    chatLimit: options.chatLimit ?? 30,
    exploreDailyLimit: options.exploreDailyLimit ?? 10,
    zhihuStorageAuthorized: options.zhihuStorageAuthorized ?? ((options.env?.ZHIHU_STORAGE_AUTHORIZED ?? process.env.ZHIHU_STORAGE_AUTHORIZED)?.trim() === '1'),
  }
  // 启动期配置校验挂接在装配链路最前端：生产模式违规（必填缺失/三元组不全等）携带配置项名称终止启动
  assertConfig()
  assertConfig(Object.fromEntries(['CHAT_PROVIDER_POLICY', ...Object.keys(CHAT_SETTINGS)].filter(name => env[name] !== undefined).map(name => [name, env[name]])))
  const logger = options.logger === true ? { serializers: { req: req => ({ method: req.method, url: req.url?.split('?')[0], remoteAddress: req.ip }) }, redact: ['req.headers.authorization', 'req.headers.cookie', 'req.headers.x-admin-token', 'res.headers.set-cookie'] } : options.logger ?? false
  const app = Fastify({ logger, bodyLimit: 256 * 1024, requestTimeout: 60000, trustProxy: options.trustProxy ?? resolveTrustProxy(process.env.TRUST_PROXY) })
  const db = openDatabase(config.dbPath)
  const runtime = createRuntimeConfig({ db, env, masterKey: options.secretKey ?? process.env.KANSHAN_SECRET_KEY })
  const zhihu = createLiveZhihuClient(() => options.zhihuSecret ?? runtime.get('ZHIHU_ACCESS_SECRET'), options.zhihuTransport)
  const modelConfig = () => ({
    modelUrl: options.modelUrl ?? runtime.get('LLM_BASE_URL'),
    modelKey: options.modelKey ?? runtime.get('LLM_API_KEY'),
    modelName: options.modelName ?? runtime.get('LLM_MODEL'),
    chatPolicy: runtime.get('CHAT_PROVIDER_POLICY'),
    systemPrompt: runtime.get('LLM_SYSTEM_PROMPT'),
    temperature: runtime.get('LLM_TEMPERATURE'),
    maxTokens: runtime.get('LLM_MAX_TOKENS'),
    timeoutMs: runtime.get('LLM_TIMEOUT_MS'),
  })
  app.decorate('db', db)
  app.decorate('runtime', runtime)
  // 本地 http 联调后台时，默认 CSP 的 upgrade-insecure-requests 会把 admin.js/css 升级为 https 导致白屏；
  // 仅非生产关闭该指令，生产保持开启并与 Nginx 安全头对齐。
  await app.register(helmet, process.env.NODE_ENV === 'production' ? {} : { contentSecurityPolicy: { directives: { upgradeInsecureRequests: null } } })
  await app.register(cors, { origin: config.origins, credentials: true, methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'], allowedHeaders: ['Content-Type', 'Authorization', 'X-Admin-Token'] })
  await app.register(rateLimit, { max: options.rateLimit ?? 120, timeWindow: '1 minute', keyGenerator: rateBucketKey })
  app.setErrorHandler((error, request, reply) => {
    if (error instanceof z.ZodError) return reply.code(400).send({ error: { code: 'INVALID_INPUT', message: '请求参数不合法', details: error.issues.map(i => ({ path: i.path, message: i.message })) } })
    const status = error.statusCode ?? 500
    if (status >= 500) request.log.error({ code: error.code, status, validation: error.validation }, 'Request failed')
    return reply.code(status).send({ error: { code: error.code ?? 'INTERNAL_ERROR', message: status === 500 ? '服务器内部错误' : error.message } })
  })
  app.setNotFoundHandler((_, reply) => reply.code(404).send({ error: { code: 'NOT_FOUND', message: '接口不存在' } }))
  const auth = async request => {
    const token = request.headers.authorization?.match(/^Bearer ([a-zA-Z0-9_-]{43})$/)?.[1]
    if (!token) throw (requireZhihu ? zhihuLoginRequired() : fail(401, 'UNAUTHORIZED', '请先建立会话'))
    const row = db.prepare('SELECT u.*, s.hash AS session_hash, s.zhihu_verified FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.hash=? AND s.expires_at>?').get(hash(token), now())
    if (!row) throw fail(401, 'SESSION_EXPIRED', '会话不存在或已过期')
    if (requireZhihu && (!row.zhihu_verified || !db.prepare('SELECT 1 FROM oauth_accounts WHERE user_id=?').get(row.id))) throw zhihuLoginRequired()
    request.user = row
  }
  const shareAuth = async (request, reply) => {
    if (!requireZhihu) return
    reply.header('Cache-Control', 'private, no-store')
    await auth(request)
  }
  /**
   * 管理员鉴权（账号会话制）。
   * 支持两种调用方式：
   *   admin(request)           — 任何已登录管理员即可（viewer 也行）
   *   admin(request, 'editor') — 需要 editor 或更高角色
   *   admin(request, 'admin')  — 仅最高权限
   * 角色等级：admin > editor > viewer
   */
  const ADMIN_ROLES = ['viewer', 'editor', 'admin']
  const admin = async (request, requiredRole = 'viewer') => {
    // Fastify 的 preHandler 第二个参数是 reply，不是角色名。
    if (typeof requiredRole !== 'string') requiredRole = 'viewer'
    const token = request.headers['x-admin-token']
    if (!token || typeof token !== 'string') throw fail(401, 'ADMIN_UNAUTHORIZED', '请先登录运营后台')
    const row = db.prepare('SELECT a.*, s.hash AS session_hash FROM admin_sessions s JOIN admins a ON a.id=s.admin_id WHERE s.hash=? AND s.expires_at>?').get(hash(token), now())
    if (!row || row.disabled) throw fail(401, 'ADMIN_SESSION_EXPIRED', '会话已过期，请重新登录')
    if (ADMIN_ROLES.indexOf(row.role) < ADMIN_ROLES.indexOf(requiredRole)) {
      throw fail(403, 'ADMIN_FORBIDDEN', `需要 ${requiredRole} 及以上权限`)
    }
    request.admin = row
  }
  /** 记录管理员操作日志 */
  const adminLog = (adminId, action, targetId = null, detail = null) => {
    db.prepare('INSERT INTO admin_logs(admin_id,action,target_id,detail,created_at) VALUES(?,?,?,?,?)').run(adminId, action, targetId, detail ? JSON.stringify(detail) : null, now())
  }
  /** 可用管理员：未禁用且未处于锁定期；用于「不能移除最后一个可用管理员」的不变量 */
  const adminAvailable = row => !row.disabled && (!row.locked_until || row.locked_until <= now())
  const availableAdminCount = () => db.prepare('SELECT count(*) AS n FROM admins WHERE disabled=0 AND (locked_until IS NULL OR locked_until<=?)').get(now()).n
  const assertNotLastAvailableAdmin = target => {
    if (adminAvailable(target) && availableAdminCount() <= 1) throw fail(400, 'CANNOT_REMOVE_LAST_ADMIN', '不能移除最后一个可用管理员账号')
  }
  /** 密码哈希统一由 lib/password.js 提供（异步 scrypt），此处不再保留同步实现 */
  /** 设置只剩 voice；老数据里残留的 reminder 字段不再对外输出。 */
  const readerSettings = raw => ({ voice: Boolean(JSON.parse(raw).voice) })
  const profile = id => {
    const u = db.prepare('SELECT * FROM users WHERE id=?').get(id)
    return { id: u.id, nickname: u.nickname, guest: Boolean(u.guest), username: db.prepare('SELECT username FROM user_credentials WHERE user_id=?').get(id)?.username ?? null, zhihuLinked: Boolean(db.prepare('SELECT 1 FROM oauth_accounts WHERE user_id=?').get(id)), interests: JSON.parse(u.interests), settings: readerSettings(u.settings), curiosity: u.curiosity }
  }
  const accessibleTopic = (id, uid) => {
    let row = db.prepare("SELECT * FROM topics WHERE id=? AND status='published' AND (owner_id IS NULL OR owner_id=?) AND (expires_at IS NULL OR expires_at>?)").get(id, uid ?? null, now())
    if (row?.owner_id === null && (row.provenance !== 'zhihu' || row.status !== 'published')) {
      const hasHistory = db.prepare('SELECT 1 FROM stances WHERE topic_id=? AND user_id=? UNION SELECT 1 FROM messages WHERE topic_id=? AND user_id=? LIMIT 1').get(id, uid ?? null, id, uid ?? null)
      if (!hasHistory) row = null
    }
    return row
  }
  const findTopic = (id, uid) => {
    const row = accessibleTopic(id, uid)
    if (!row) throw fail(404, 'TOPIC_NOT_FOUND', '话题未找到、已过期或尚未发布')
    return { ...JSON.parse(row.body), provenance: row.provenance }
  }
  const noteRows = `SELECT s.*, json_extract(t.body, '$.title') AS title,
      (SELECT h.stance_label FROM stance_history h WHERE h.user_id=s.user_id AND h.topic_id=s.topic_id ORDER BY h.id DESC LIMIT 1) AS previous_label
    FROM stances s JOIN topics t ON t.id=s.topic_id WHERE s.user_id=?`
  const noteView = r => ({ topicId: r.topic_id, topicTitle: r.title, stanceId: r.stance_id, stanceLabel: r.stance_label, note: r.note, date: r.date, axis: r.axis ?? undefined, previousStanceLabel: r.previous_label ?? undefined })
  const notes = id => db.prepare(`${noteRows} ORDER BY s.date DESC`).all(id).map(noteView)
  const selectNoteForTopic = db.prepare(`${noteRows} AND s.topic_id=?`)
  const noteForTopic = (id, topicId) => {
    const row = selectNoteForTopic.get(id, topicId)
    return row ? noteView(row) : null
  }
  const curiosity = id => db.prepare('SELECT curiosity FROM users WHERE id=?').get(id).curiosity
  const upsertStance = (uid, topicId, stanceId, label, note, axis) => {
    const previous = db.prepare('SELECT stance_id, stance_label FROM stances WHERE user_id=? AND topic_id=?').get(uid, topicId)
    if (previous && previous.stance_id !== stanceId) db.prepare('INSERT INTO stance_history(user_id,topic_id,stance_label,replaced_at) VALUES(?,?,?,?)').run(uid, topicId, previous.stance_label, now())
    db.prepare('INSERT INTO stances(user_id,topic_id,stance_id,stance_label,note,date,axis) VALUES(?,?,?,?,?,?,?) ON CONFLICT(user_id,topic_id) DO UPDATE SET stance_id=excluded.stance_id,stance_label=excluded.stance_label,note=excluded.note,date=excluded.date,axis=excluded.axis').run(uid, topicId, stanceId, label, note, now(), axis)
  }
  const messageView = r => ({ id: r.id, topicId: r.topic_id, topicTitle: r.body ? JSON.parse(r.body).title : '已过期的话题', role: r.role, content: r.content, citations: JSON.parse(r.citations), safety: Boolean(r.safety), date: r.date })
  const answerHistory = db.prepare('SELECT role,content FROM messages WHERE user_id=? AND topic_id=? ORDER BY rowid DESC LIMIT 6')
  const pagedMessages = (uid, tid, limit, beforeId) => {
    let rows
    if (beforeId) {
      const before = db.prepare('SELECT rowid FROM messages WHERE user_id=? AND topic_id=? AND id=?').get(uid, tid, beforeId)
      if (!before) throw fail(400, 'INVALID_CURSOR', '历史消息游标不存在')
      rows = db.prepare('SELECT m.*, t.body FROM messages m JOIN topics t ON t.id=m.topic_id WHERE m.user_id=? AND m.topic_id=? AND m.rowid<? ORDER BY m.rowid DESC LIMIT ?').all(uid, tid, before.rowid, limit)
    } else {
      rows = db.prepare('SELECT m.*, t.body FROM messages m JOIN topics t ON t.id=m.topic_id WHERE m.user_id=? AND m.topic_id=? ORDER BY m.rowid DESC LIMIT ?').all(uid, tid, limit)
    }
    const list = rows.reverse().map(messageView)
    return { messages: list, nextCursor: list.length === limit ? list[0].id : null }
  }
  const useQuota = (uid, kind, limit) => {
    const day = localDay()
    transaction(db, () => {
      const count = db.prepare('SELECT count FROM chat_usage WHERE user_id=? AND day=? AND kind=?').get(uid, day, kind)?.count ?? 0
      if (count >= limit) throw fail(429, kind === 'chat' ? 'CHAT_QUOTA' : 'EXPLORE_QUOTA', kind === 'chat' ? '今日追问次数已用完' : '今日生成次数已用完')
      db.prepare('INSERT INTO chat_usage(user_id,day,count,kind) VALUES(?,?,1,?) ON CONFLICT(user_id,day,kind) DO UPDATE SET count=count+1').run(uid, day, kind)
    })
    return day
  }
  const releaseQuota = (uid, kind, day) => {
    transaction(db, () => {
      db.prepare('UPDATE chat_usage SET count=max(count-1,0) WHERE user_id=? AND day=? AND kind=?').run(uid, day, kind)
    })
  }
  const review = uid => {
    const since = new Date(Date.now() - 7 * 86400000).toISOString()
    const records = notes(uid).filter(r => r.date >= since)
    const reads = db.prepare('SELECT count(*) AS n FROM reads WHERE user_id=? AND date>=?').get(uid, since).n
    const questions = db.prepare("SELECT count(*) AS n FROM messages WHERE user_id=? AND role='user' AND date>=?").get(uid, since).n
    let summary = '还没有留下想法。先听听不同的声音，遇到有感触的话题再记一笔。'
    let shareSummary = '愿意听听不同的声音，也认真留下自己的想法。'
    if (records.length) {
      const latest = records[0]
      const reflection = latest.previousStanceLabel && latest.previousStanceLabel !== latest.stanceLabel
        ? `你在「${latest.topicTitle}」里，从「${latest.previousStanceLabel}」改为「${latest.stanceLabel}」。是什么新依据让你改变了看法？`
        : latest.note
          ? `你在「${latest.topicTitle}」记下：“${latest.note}”。现在回看，这个想法有变化吗？`
          : `你在「${latest.topicTitle}」留下了「${latest.stanceLabel}」。什么依据会让你更愿意或更不愿意坚持这个看法？`
      summary = `过去7天，你为${records.length}个话题留下了想法。${reflection}`
      const undecided = records.filter(record => record.stanceLabel === '还没想好').length
      shareSummary = undecided >= records.length / 2
        ? '这周，为不同的看法留出了空间。还没想好，也值得记下来。'
        : `过去7天，认真思考了${records.length}个话题。听见不同，也慢慢形成自己的看法。`
    }
    return { from: since, to: now(), records, stats: { reads, stances: records.length, questions }, summary, shareSummary }
  }

  /* ---- 初始管理员引导：表为空时，用环境变量创建第一个 admin；否则打印提示 ---- */
  const adminCount = db.prepare('SELECT count(*) AS n FROM admins').get().n
  if (adminCount === 0) {
    const initUser = options.adminInitUser ?? process.env.ADMIN_INIT_USER
    const initPass = options.adminInitPass ?? process.env.ADMIN_INIT_PASS
    if (initUser && initPass) {
      const id = randomUUID()
      db.prepare('INSERT INTO admins(id,username,password_hash,role,created_at) VALUES(?,?,?,?,?)').run(id, initUser, await hashPassword(initPass), 'admin', now())
      console.log(`[admin] 已创建初始管理员账号：${initUser}`)
    } else {
      console.warn('[admin] 当前没有任何管理员账号。请设置环境变量 ADMIN_INIT_USER / ADMIN_INIT_PASS 后重启以创建第一个账号。')
    }
  }

  const userAuth = await registerUserAuth(app, { db, auth, profile, requireZhihu, origins: config.origins, transport: options.oauthTransport, oauth: options.oauth ? () => options.oauth : () => ({ appId: runtime.get('ZHIHU_OAUTH_APP_ID'), appKey: runtime.get('ZHIHU_OAUTH_APP_KEY'), redirectUri: runtime.get('ZHIHU_OAUTH_REDIRECT_URI') }) })
  if (requireZhihu && !userAuth.oauthEnabled) {
    await app.close()
    db.close()
    throw new Error('AUTH_ZHIHU_REQUIRED requires a valid Zhihu OAuth configuration')
  }
  const generate = options.exploreWithZhihu ?? (args => exploreQuestion({ ...args, config: { ...config, ...modelConfig() } }))
  // 路由与联调共用追问选择逻辑；默认保持模型优先且不因失败产生额外调用。
  const routeAnswer = createChatRouter({ modelConfig: () => ({ ...config, ...modelConfig() }), zhihu })
  const answerFn = args => options.answerQuestion
    ? options.answerQuestion({ ...args, config: { ...config, ...modelConfig() }, zhihu })
    : routeAnswer(args)
  const production = process.env.NODE_ENV === 'production'
  const clock = options.clock ?? (() => new Date())
  const operations = createOperationsSettings({ runtime, defaultStorage: config.zhihuStorageAuthorized, daily: options.daily })
  const ops = () => operations().settings
  const zhihuReady = () => { try { return zhihu.configured } catch { return false } }
  const modelReady = () => {
    try { const m = modelConfig(); return Boolean(m.modelUrl && m.modelKey && m.modelName) } catch { return false }
  }
  const reviews = createTopicReviews({
    db, runtime, enabled: () => { const current = ops(); return current.reviewEnabled && current.reviewSharingAuthorized }, transport: options.reviewTransport, production, log: app.log,
    onComplete(args) {
      const date = clock()
      finishAutomaticPublication({ ...args, db, ready: autoPublishReady(), day: localDay(date), timestamp: date.toISOString() })
    },
  })
  const autoPublishReady = () => {
    const daily = ops()
    if (!daily.autoPublish || !daily.enabled || !daily.storageAuthorized) return false
    try {
      const capability = reviews.capability()
      return capability.enabled && capability.configured && zhihu.configured
    } catch { return false }
  }
  const dailyStatus = () => {
    const daily = ops()
    return {
      enabled: daily.enabled, storageAuthorized: daily.storageAuthorized, at: daily.at.split(',')[0], windows: daily.at.split(','),
      scheduleMode: daily.scheduleMode, intervalMinutes: daily.intervalMinutes,
      autoPublish: daily.autoPublish, autoPublishReady: autoPublishReady(),
      lastAutoPublishedAt: db.prepare("SELECT max(c.published_at) AS latest FROM daily_topic_candidates c JOIN topics t ON t.id=c.topic_id WHERE c.status='published' AND t.status='published'").get().latest,
    }
  }
  app.decorate('topicReviews', reviews)
  let dailyRefresh = null
  const refresh = async input => {
    if (dailyRefresh) throw fail(409, 'REFRESH_BUSY', '已有热榜生成任务，请稍后查看话题列表')
    const revision = runtime.operationsRevision()
    const mayGenerate = () => {
      if (revision !== runtime.operationsRevision()) return false
      const current = operations()
      return input.scheduledSlot
        ? current.settings.enabled && current.settings.storageAuthorized && zhihuReady()
        : (current.source !== 'admin' || current.settings.storageAuthorized) && zhihuReady()
    }
    if (!mayGenerate()) throw fail(503, 'TOPIC_AUTOMATION_PAUSED', '请先在系统配置核对知乎凭证与内容存储授权')
    dailyRefresh = refreshDailyTopics({ db, zhihu, generate, enqueueReview: reviews.enqueue, ...input,
      shouldContinue: mayGenerate, autoPublish: Boolean(input.scheduledSlot && autoPublishReady()) })
    try { return await dailyRefresh } finally { dailyRefresh = null }
  }
  // 游客清理默认开启：只清理会话全部过期且超过宽限期的未绑定游客（规则见 guest-cleanup.js），GUEST_CLEANUP_ENABLED=0 可关闭。
  const guestCleanup = z.object({ enabled: z.boolean(), at: timeOfDay, graceDays: z.coerce.number().int().min(1).max(365) }).parse({
    enabled: process.env.GUEST_CLEANUP_ENABLED !== '0', at: process.env.GUEST_CLEANUP_AT ?? '04:30', graceDays: process.env.GUEST_CLEANUP_GRACE_DAYS ?? DEFAULT_GRACE_DAYS, ...options.guestCleanup,
  })
  const cleanup = { enabled: guestCleanup.enabled, at: guestCleanup.at, graceDays: guestCleanup.graceDays, run: ({ date }) => cleanupGuests(db, { dryRun: false, now: date, graceMs: guestCleanup.graceDays * 86400000 }) }
  const jobs = createJobs({ db, refresh, daily: () => ({ ...ops(), zhihuConfigured: zhihuReady() }), cleanup, log: app.log, clock })
  app.decorate('jobs', jobs)
  app.addHook('onClose', async () => {
    const settled = await Promise.allSettled([jobs.stop(), reviews.stop(), dailyRefresh])
    db.close()
    const failure = settled.find(result => result.status === 'rejected')
    if (failure) throw failure.reason
  })
  if (options.startScheduler) app.addHook('onReady', async () => { jobs.start(); reviews.start() })
  app.get('/health', async () => ({ ok: true, mode: process.env.NODE_ENV ?? 'development', modelConfigured: modelReady(), reviewModel: reviews.capability(), zhihuConfigured: zhihuReady(), oauthConfigured: userAuth.oauthEnabled, zhihuLoginRequired: requireZhihu, dailyTopics: dailyStatus(), jobs: jobs.status() }))
  app.get('/api/meta', async () => ({ interests: INTERESTS, auth: [...(requireZhihu ? [] : ['guest', 'password']), ...(userAuth.oauthEnabled ? ['zhihu'] : [])], chat: 'POST JSON or SSE when Accept: text/event-stream', dailyChatLimit: config.chatLimit }))
  /* ---- 运营后台页面与静态资源 ---- */
  app.get('/admin', async (_, reply) => {
    try {
      const html = await readFile(adminHtmlPath, 'utf8')
      reply.header('Content-Type', 'text/html; charset=utf-8')
      return reply.send(html)
    } catch (error) {
      reply.log.error({ err: error.message }, 'ADMIN_PAGE_MISSING')
      return reply.code(503).send({ error: { code: 'ADMIN_PAGE_MISSING', message: 'admin.html 未找到' } })
    }
  })
  app.get('/favicon.svg', async (_, reply) => {
    reply.header('Cache-Control', 'public, max-age=86400').type('image/svg+xml')
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="8" fill="#3568e8"/><path d="m5 25 9-14 5 8 3-4 5 10H5Z" fill="none" stroke="#fff" stroke-width="2" stroke-linejoin="round"/><circle cx="23" cy="8" r="2" fill="#fff"/></svg>'
  })
  for (const [asset, type] of [['admin.js', 'text/javascript'], ['admin.css', 'text/css']]) {
    app.get(`/${asset}`, async (_, reply) => {
      try {
        const content = await readFile(join(dirname(adminHtmlPath), asset), 'utf8')
        return reply.type(type).send(content)
      } catch (error) {
        reply.log.error({ err: error.message }, 'ADMIN_PAGE_MISSING')
        return reply.code(503).send({ error: { code: 'ADMIN_PAGE_MISSING', message: `${asset} 未找到` } })
      }
    })
  }

  /* ---- 运营后台账号：登录 / 登出 / 当前会话 ---- */
  app.post('/admin/auth/login', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (request, reply) => {
    const { username, password } = parse(z.object({ username: z.string().trim().min(1).max(50), password: z.string().min(1).max(200) }).strict(), request.body)
    const row = db.prepare('SELECT * FROM admins WHERE username=? COLLATE NOCASE').get(username)
    const ip = request.ip
    if (!row) {
      // 账号不存在也执行等成本校验，避免用响应时间枚举管理员账号。
      await dummyVerify(password)
      auditAuth(db, { subjectKind: 'anonymous', username, action: 'admin.login_failed', ip, detail: { reason: 'unknown_account' } })
      throw fail(401, 'ADMIN_LOGIN_FAILED', '账号或密码错误')
    }
    if (row.locked_until && row.locked_until > now()) {
      const retryAfter = Math.max(1, Math.ceil((Date.parse(row.locked_until) - Date.now()) / 1000))
      auditAuth(db, { subjectKind: 'admin', subjectId: row.id, username: row.username, action: 'admin.login_locked', ip, detail: { retryAfter } })
      return reply.code(423).send({ error: { code: 'ADMIN_LOCKED', message: `账号已锁定，请 ${Math.ceil(retryAfter / 60)} 分钟后重试`, retryAfter } })
    }
    const valid = await verifyPassword(password, row.password_hash)
    if (row.disabled || !valid) {
      const threshold = Number(process.env.ADMIN_LOCK_THRESHOLD) || ADMIN_LOCK_THRESHOLD
      const lockMinutes = Number(process.env.ADMIN_LOCK_MINUTES) || ADMIN_LOCK_MINUTES
      const failed = (row.failed_attempts ?? 0) + 1
      if (failed >= threshold) {
        const lockedUntil = new Date(Date.now() + lockMinutes * 60000).toISOString()
        db.prepare('UPDATE admins SET failed_attempts=?, locked_until=? WHERE id=?').run(failed, lockedUntil, row.id)
        auditAuth(db, { subjectKind: 'admin', subjectId: row.id, username: row.username, action: 'admin.login_failed', ip, detail: { reason: 'bad_password', locked: true, failedAttempts: failed } })
      } else {
        db.prepare('UPDATE admins SET failed_attempts=? WHERE id=?').run(failed, row.id)
        auditAuth(db, { subjectKind: 'admin', subjectId: row.id, username: row.username, action: 'admin.login_failed', ip, detail: { reason: 'bad_password', failedAttempts: failed } })
      }
      throw fail(401, 'ADMIN_LOGIN_FAILED', '账号或密码错误')
    }
    const token = randomBytes(32).toString('base64url')
    const expiresAt = new Date(Date.now() + 7 * 86400000).toISOString()
    transaction(db, () => {
      db.prepare('INSERT INTO admin_sessions(hash,admin_id,expires_at) VALUES(?,?,?)').run(hash(token), row.id, expiresAt)
      db.prepare('UPDATE admins SET last_login_at=?, failed_attempts=0, locked_until=NULL WHERE id=?').run(now(), row.id)
    })
    auditAuth(db, { subjectKind: 'admin', subjectId: row.id, username: row.username, action: 'admin.login', ip })
    reply.code(201)
    return { token, expiresAt, admin: { id: row.id, username: row.username, role: row.role } }
  })
  app.post('/admin/auth/logout', { preHandler: admin }, async request => {
    db.prepare('DELETE FROM admin_sessions WHERE hash=?').run(request.admin.session_hash)
    auditAuth(db, { subjectKind: 'admin', subjectId: request.admin.id, username: request.admin.username, action: 'admin.logout', ip: request.ip })
    return { ok: true }
  })
  app.get('/admin/auth/me', { preHandler: admin }, async request => ({
    admin: { id: request.admin.id, username: request.admin.username, role: request.admin.role },
  }))
  app.post('/api/auth/guest', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (request, reply) => {
    if (requireZhihu) throw zhihuLoginRequired()
    const input = parse(z.object({ nickname: z.string().trim().min(1).max(30).optional() }).strict(), request.body ?? {})
    const id = randomUUID(), token = randomBytes(32).toString('base64url')
    const expiresAt = new Date(Date.now() + 30 * 86400000).toISOString()
    transaction(db, () => {
      db.prepare('INSERT INTO users(id,nickname,created_at) VALUES(?,?,?)').run(id, input.nickname ?? '好奇的访客', now())
      db.prepare('INSERT INTO sessions(hash,user_id,expires_at) VALUES(?,?,?)').run(hash(token), id, expiresAt)
    })
    reply.code(201)
    return { token, expiresAt, user: profile(id) }
  })
  app.post('/api/auth/logout', { preHandler: auth }, async request => {
    db.prepare('DELETE FROM sessions WHERE hash=?').run(request.user.session_hash)
    auditAuth(db, { subjectKind: 'user', subjectId: request.user.id, username: request.user.nickname, action: 'user.logout', ip: request.ip })
    return { ok: true }
  })
  app.get('/api/me', { preHandler: auth }, async request => ({ user: profile(request.user.id) }))
  app.get('/api/me/export', { preHandler: auth }, async (request, reply) => {
    const uid = request.user.id
    const exportedAt = now()
    const explorations = db.prepare("SELECT body FROM topics WHERE owner_id=? AND status='published' ORDER BY updated_at DESC").all(uid).map(row => JSON.parse(row.body))
    const readHistory = db.prepare('SELECT topic_id AS topicId,date FROM reads WHERE user_id=? ORDER BY date DESC').all(uid)
    const stanceHistory = db.prepare('SELECT h.topic_id AS topicId,json_extract(t.body,\'$.title\') AS topicTitle,h.stance_label AS stanceLabel,h.replaced_at AS replacedAt FROM stance_history h LEFT JOIN topics t ON t.id=h.topic_id WHERE h.user_id=? ORDER BY h.id').all(uid)
    const messages = db.prepare('SELECT m.id,m.topic_id,m.role,m.content,m.citations,m.safety,m.date,t.body FROM messages m LEFT JOIN topics t ON t.id=m.topic_id WHERE m.user_id=? ORDER BY m.rowid').all(uid).map(messageView)
    const shares = db.prepare('SELECT id,payload,created_at AS createdAt,expires_at AS expiresAt FROM shares WHERE user_id=? ORDER BY created_at DESC').all(uid).map(row => ({ ...row, payload: JSON.parse(row.payload) }))
    const topicShares = db.prepare('SELECT id,topic_id AS topicId,body,created_at AS createdAt,expires_at AS expiresAt FROM topic_shares WHERE user_id=? ORDER BY created_at DESC').all(uid).map(row => ({ id: row.id, topicId: row.topicId, topic: JSON.parse(row.body), createdAt: row.createdAt, expiresAt: row.expiresAt }))
    reply.header('Cache-Control', 'private, no-store')
    reply.header('Content-Disposition', `attachment; filename="kanshan-export-${exportedAt.slice(0, 10)}.json"`)
    return {
      format: 'kanshan-user-export', version: 1, exportedAt, user: profile(uid),
      records: notes(uid), stanceHistory, messages, readHistory, explorations, shares, topicShares,
    }
  })
  app.delete('/api/me', { preHandler: auth }, async request => {
    transaction(db, () => {
      purgeUser(db, request.user.id)
      auditAuth(db, { subjectKind: 'user', action: 'user.deleted' })
    })
    return { ok: true }
  })
  app.post('/api/interests', { preHandler: auth }, async request => {
    const { interests } = parse(z.object({ interests: z.array(z.enum(INTERESTS)).min(2).max(INTERESTS.length).refine(v => new Set(v).size === v.length) }).strict(), request.body)
    db.prepare('UPDATE users SET interests=? WHERE id=?').run(JSON.stringify(interests), request.user.id)
    return { interests }
  })
  app.patch('/api/settings', { preHandler: auth }, async request => {
    const patch = parse(z.object({ voice: z.boolean().optional() }).strict(), request.body)
    const settings = { ...readerSettings(request.user.settings), ...patch }
    db.prepare('UPDATE users SET settings=? WHERE id=?').run(JSON.stringify(settings), request.user.id)
    return { settings }
  })
  app.get('/api/today', { preHandler: auth }, async (request, reply) => {
    reply.header('Cache-Control', 'private, no-store')
    const interests = new Set(JSON.parse(request.user.interests))
    const daily = ops()
    const date = clock()
    const day = localDay(date)
    const rows = db.prepare(`SELECT t.id,t.body,t.provenance,t.updated_at,c.slot FROM topics t
      LEFT JOIN daily_topic_candidates c ON c.topic_id=t.id AND c.status='published'
      WHERE t.status='published' AND t.owner_id IS NULL AND t.provenance='zhihu' AND (t.expires_at IS NULL OR t.expires_at>?)`).all(date.toISOString()).map(row => {
      const topic = { ...JSON.parse(row.body), provenance: row.provenance }
      const updateDate = new Date(row.updated_at)
      const local = localClock(updateDate, 'Asia/Shanghai')
      return { topic, day: local.day, updatedAt: row.updated_at, window: row.slot ?? `${local.day}T${local.time}`, matchesInterest: Number(interests.has(topic.category)), rank: hash(day + row.id) }
    })
    rows.sort((a, b) => b.day.localeCompare(a.day) || (daily.autoPublish ? b.window.localeCompare(a.window) : 0) || b.matchesInterest - a.matchesInterest || a.rank.localeCompare(b.rank))
    const zhihuRows = daily.autoPublish ? rows.filter(({ topic }) => topic.provenance === 'zhihu') : []
    const selected = (zhihuRows.length ? zhihuRows : rows).slice(0, 3)
    const ids = new Set(selected.map(row => row.topic.id))
    const first = selected[0]
    return {
      date: day, contentDate: first?.day ?? null, contentUpdatedAt: first ? selected.filter(row => row.day === first.day).map(row => row.updatedAt).sort().at(-1) : null,
      picks: selected.map(row => row.topic), more: rows.filter(row => !ids.has(row.topic.id)).map(row => row.topic),
      read: db.prepare('SELECT topic_id FROM reads WHERE user_id=?').all(request.user.id).map(r => r.topic_id),
    }
  })
  app.get('/api/topics/:id/card', { preHandler: auth }, async request => findTopic(request.params.id, request.user.id))
  app.post('/api/topics/:id/read', { preHandler: auth }, async request => {
    findTopic(request.params.id, request.user.id)
    transaction(db, () => {
      const added = db.prepare('INSERT OR IGNORE INTO reads(user_id,topic_id,date) VALUES(?,?,?)').run(request.user.id, request.params.id, now()).changes
      if (added) db.prepare('UPDATE users SET curiosity=curiosity+2 WHERE id=?').run(request.user.id)
    })
    return { ok: true, curiosity: curiosity(request.user.id) }
  })
  app.post('/api/topics/:id/stance', { preHandler: auth }, async request => {
    const { stanceId, note } = parse(z.object({ stanceId: z.string().max(50), note: z.string().trim().max(500).default('') }).strict(), request.body)
    const topic = findTopic(request.params.id, request.user.id)
    const stance = stanceId === 'undecided' ? { label: '还没想好' } : topic.stances.find(s => s.id === stanceId)
    if (!stance) throw fail(400, 'INVALID_STANCE', '该话题没有此观点')
    transaction(db, () => {
      const existing = db.prepare('SELECT 1 FROM stances WHERE user_id=? AND topic_id=?').get(request.user.id, topic.id)
      upsertStance(request.user.id, topic.id, stanceId, stance.label, note, stanceId === 'undecided' ? 'undecided' : stance.axis ?? null)
      if (!existing) db.prepare('UPDATE users SET curiosity=curiosity+5 WHERE id=?').run(request.user.id)
    })
    return { record: noteForTopic(request.user.id, topic.id), curiosity: curiosity(request.user.id) }
  })
  app.get('/api/notes', { preHandler: auth }, async request => ({ records: notes(request.user.id) }))
  app.get('/api/messages', { preHandler: auth }, async request => {
    const rows = db.prepare('SELECT m.*, t.body FROM messages m LEFT JOIN topics t ON t.id=m.topic_id WHERE m.user_id=? ORDER BY m.rowid DESC LIMIT 200').all(request.user.id)
    return { messages: rows.reverse().map(messageView) }
  })
  app.get('/api/topics/:id/messages', { preHandler: auth }, async request => {
    findTopic(request.params.id, request.user.id)
    const { limit, before } = parse(z.object({ limit: z.coerce.number().int().min(1).max(100).default(50), before: z.string().max(100).optional() }), request.query)
    return pagedMessages(request.user.id, request.params.id, limit, before)
  })
  const active = new Set()
  const insertMessage = db.prepare('INSERT INTO messages VALUES(?,?,?,?,?,?,?,?)')
  app.post('/api/topics/:id/chat', { preHandler: auth }, async (request, reply) => {
    const { question } = parse(z.object({ question: z.string().trim().min(1).max(1000) }).strict(), request.body)
    const uid = request.user.id, topic = findTopic(request.params.id, request.user.id)
    const lockKey = `${uid}:${topic.id}`
    if (active.has(lockKey)) throw fail(409, 'CHAT_BUSY', '请等待该话题的上一条回复完成')
    active.add(lockKey)
    const controller = new AbortController()
    const cancel = () => controller.abort()
    request.raw.once('aborted', cancel)
    reply.raw.once('close', cancel)
    const wantStream = Boolean(request.headers.accept?.includes('text/event-stream'))
    const crisis = crisisPattern.test(question)
    let quotaDay = null
    let streaming = false
    const write = frame => {
      if (!reply.raw.destroyed) reply.raw.write(`data: ${JSON.stringify(frame)}\n\n`)
    }
    try {
      if (!crisis) quotaDay = useQuota(uid, 'chat', config.chatLimit)
      if (wantStream) {
        reply.header('Content-Type', 'text/event-stream; charset=utf-8').header('Cache-Control', 'no-cache, no-transform').header('X-Accel-Buffering', 'no')
        reply.hijack()
        streaming = true
        reply.raw.writeHead(200, reply.getHeaders())
        if (!crisis) write({ text: '', done: false, stage: 'answering' })
      }

      let result = { content: CRISIS_REPLY, citations: [], safety: true }
      if (!crisis) {
        const stance = noteForTopic(uid, topic.id)
        const userMemory = {
          interests: JSON.parse(request.user.interests),
          stance: stance ? { label: stance.stanceLabel, note: stance.note, axis: stance.axis ?? null, previousLabel: stance.previousStanceLabel } : null,
        }
        result = await answerFn({
          topic, question, history: answerHistory.all(uid, topic.id).reverse(), signal: controller.signal, userMemory,
        })
      }
      controller.signal.throwIfAborted()
      const userMessage = { id: randomUUID(), role: 'user', content: question, citations: [], safety: false }
      const message = { id: randomUUID(), role: 'kanshan', ...result }
      transaction(db, () => {
        const date = now()
        for (const m of [userMessage, message]) insertMessage.run(m.id, uid, topic.id, m.role, m.content, JSON.stringify(m.citations), Number(m.safety), date)
        if (!crisis) db.prepare('UPDATE users SET curiosity=curiosity+3 WHERE id=?').run(uid)
      })
      quotaDay = null
      const total = curiosity(uid)
      if (!streaming) return { userMessage, message, curiosity: total }
      // 正文通过引用校验后一次写入，避免短分块产生多次前端渲染。
      write({ text: message.content, done: false })
      write({ text: '', done: true, citations: message.citations, safety: message.safety, userMessageId: userMessage.id, messageId: message.id, curiosity: total })
      return reply
    } catch (error) {
      if (quotaDay) releaseQuota(uid, 'chat', quotaDay)
      if (controller.signal.aborted) return reply
      if (!streaming) throw error
      request.log.error({ err: error }, 'chat stream failed')
      write({ text: '', done: true, error: { code: error.code ?? 'MODEL_RESPONSE_FAILED', message: error.message ?? '回复失败' } })
      return reply
    } finally {
      active.delete(lockKey)
      request.raw.removeListener('aborted', cancel)
      reply.raw.removeListener('close', cancel)
      if (streaming && !reply.raw.destroyed) reply.raw.end()
    }
  })
  app.get('/api/review/weekly', { preHandler: auth }, async request => review(request.user.id))
  app.get('/api/memory', { preHandler: auth }, async request => ({ interests: JSON.parse(request.user.interests), recentStances: notes(request.user.id).slice(0, 10) }))
  app.post('/api/share', { preHandler: auth }, async (request, reply) => {
    const input = parse(z.object({ includeNickname: z.boolean().default(false) }).strict(), request.body ?? {})
    const r = review(request.user.id)
    const payload = { nickname: input.includeNickname ? request.user.nickname : '一位好奇的读者', count: r.stats.stances, summary: r.shareSummary, generatedAt: now() }
    const existing = db.prepare('SELECT id,payload FROM shares WHERE user_id=? AND expires_at>? ORDER BY created_at DESC LIMIT 1').get(request.user.id, now())
    if (existing) {
      const existingPayload = JSON.parse(existing.payload)
      const sameContent = existingPayload.nickname === payload.nickname
        && existingPayload.count === payload.count
        && existingPayload.summary === payload.summary
      if (sameContent) return { id: existing.id, path: `/s/${existing.id}`, payload: existingPayload }
    }
    const id = randomBytes(18).toString('base64url')
    const expiresAt = new Date(Date.now() + 90 * 86400000).toISOString()
    db.prepare('INSERT INTO shares(id,user_id,payload,created_at,expires_at) VALUES(?,?,?,?,?)').run(id, request.user.id, JSON.stringify(payload), now(), expiresAt)
    reply.code(201)
    return { id, path: `/s/${id}`, payload, expiresAt }
  })
  app.get('/api/shares/:id', { preHandler: shareAuth }, async request => {
    const row = db.prepare('SELECT payload FROM shares WHERE id=? AND (expires_at IS NULL OR expires_at>?)').get(request.params.id, now())
    if (!row) throw fail(404, 'SHARE_NOT_FOUND', '分享卡不存在或已过期')
    return JSON.parse(row.payload)
  })
  app.delete('/api/shares/:id', { preHandler: auth }, async request => {
    const result = db.prepare('DELETE FROM shares WHERE id=? AND user_id=?').run(request.params.id, request.user.id)
    if (!result.changes) throw fail(404, 'SHARE_NOT_FOUND', '分享卡不存在')
    return { ok: true }
  })
  app.get('/api/me/shares', { preHandler: auth }, async request => ({
    shares: db.prepare('SELECT id,payload,created_at,expires_at FROM shares WHERE user_id=? ORDER BY created_at DESC').all(request.user.id).map(row => {
      const payload = JSON.parse(row.payload)
      return { id: row.id, kind: 'review', title: '我的思考小记', summary: payload.summary, path: `/s/${row.id}`, createdAt: row.created_at, expiresAt: row.expires_at, expired: row.expires_at <= now() }
    }),
    topicShares: db.prepare('SELECT id,body,views,claims,created_at,expires_at FROM topic_shares WHERE user_id=? ORDER BY created_at DESC').all(request.user.id).map(row => ({
      id: row.id, kind: 'topic', title: JSON.parse(row.body).title, path: `/t/${row.id}`, views: row.views, claims: row.claims, createdAt: row.created_at, expiresAt: row.expires_at, expired: row.expires_at <= now(),
    })),
  }))
  /* ---- 单题分享（病毒链路）：快照公开可读，好友先凭直觉表态，进入时物化为自己的话题。 ---- */
  app.post('/api/topics/:id/share', { preHandler: auth }, async (request, reply) => {
    const topic = findTopic(request.params.id, request.user.id)
    const existing = db.prepare('SELECT id FROM topic_shares WHERE user_id=? AND topic_id=? AND (expires_at IS NULL OR expires_at>?)').get(request.user.id, topic.id, now())
    if (existing) return { id: existing.id, path: `/t/${existing.id}` }
    const id = randomBytes(18).toString('base64url')
    const expiresAt = new Date(Date.now() + 90 * 86400000).toISOString()
    // 快照只含话题本身（标题/光谱/来源），不含分享者的表态、笔记等任何个人信息。
    db.prepare('INSERT INTO topic_shares(id,user_id,topic_id,body,views,claims,created_at,expires_at) VALUES(?,?,?,?,0,0,?,?)').run(id, request.user.id, topic.id, JSON.stringify(topic), now(), expiresAt)
    reply.code(201)
    return { id, path: `/t/${id}` }
  })
  app.get('/api/topic-shares/:id', { preHandler: shareAuth }, async request => {
    const row = db.prepare('SELECT * FROM topic_shares WHERE id=? AND (expires_at IS NULL OR expires_at>?)').get(request.params.id, now())
    if (!row) throw fail(404, 'SHARE_NOT_FOUND', '分享卡不存在或已过期')
    db.prepare('UPDATE topic_shares SET views=views+1 WHERE id=?').run(row.id)
    return { topic: JSON.parse(row.body), createdAt: row.created_at }
  })
  app.delete('/api/topic-shares/:id', { preHandler: auth }, async request => {
    const result = db.prepare('DELETE FROM topic_shares WHERE id=? AND user_id=?').run(request.params.id, request.user.id)
    if (!result.changes) throw fail(404, 'SHARE_NOT_FOUND', '分享卡不存在')
    return { ok: true }
  })
  /* 分享页的公开 HTML 壳：爬虫不执行脚本，因此由服务端把话题标题与摘要写入 OG 标签后交给前端应用。 */
  app.get('/t/:id', async (request, reply) => {
    const shell = await readFile(webIndexPath, 'utf8').catch(() => null)
    if (!shell) throw fail(404, 'NOT_FOUND', '页面不存在')
    if (requireZhihu) return reply.header('Cache-Control', 'no-store').type('text/html; charset=utf-8').send(shell)
    const row = db.prepare('SELECT body FROM topic_shares WHERE id=? AND (expires_at IS NULL OR expires_at>?)').get(request.params.id, now())
    if (!row) {
      return reply.code(404).header('Cache-Control', 'no-cache').type('text/html; charset=utf-8').send(withUnavailableShare(shell))
    }
    const html = withShareMeta(shell, JSON.parse(row.body), request.params.id, config.origins[0] ?? '')
    return reply.header('Cache-Control', 'no-cache').type('text/html; charset=utf-8').send(html)
  })
  app.post('/api/topic-shares/:id/claim', { preHandler: auth }, async request => {
    const input = parse(z.object({ stanceId: z.string().max(50).optional(), note: z.string().trim().max(500).default('') }).strict(), request.body ?? {})
    const row = db.prepare('SELECT * FROM topic_shares WHERE id=? AND (expires_at IS NULL OR expires_at>?)').get(request.params.id, now())
    if (!row) throw fail(404, 'SHARE_NOT_FOUND', '分享卡不存在或已过期')
    const shared = JSON.parse(row.body)
    const stance = input.stanceId === undefined ? undefined
      : input.stanceId === 'undecided' ? { label: '还没想好', axis: 'undecided' }
        : shared.stances.find(s => s.id === input.stanceId)
    if (input.stanceId !== undefined && !stance) throw fail(400, 'INVALID_STANCE', '该话题没有此观点')
    let topic
    const accessible = accessibleTopic(shared.id, request.user.id)
    if (accessible) {
      topic = { ...JSON.parse(accessible.body), provenance: accessible.provenance }
    } else {
      // 快照按用户确定性物化为私有副本：同一用户重复认领复用同一 topic，笔记不分散。
      const copyId = `${shared.id}-u${hash(`${shared.id}\0${request.user.id}`).slice(0, 16)}`
      const existingCopy = db.prepare("SELECT 1 FROM topics WHERE id=? AND owner_id=? AND status='published'").get(copyId, request.user.id)
      if (existingCopy) {
        topic = findTopic(copyId, request.user.id)
      } else {
        topic = { ...shared, id: copyId }
        db.prepare("INSERT OR IGNORE INTO topics(id,body,status,provenance,updated_at,owner_id,expires_at) VALUES(?,?,'published',?,?,?,?)")
          .run(copyId, JSON.stringify(topic), shared.provenance ?? 'zhihu', now(), request.user.id, new Date(Date.now() + 30 * 86400000).toISOString())
        topic = findTopic(copyId, request.user.id)
      }
    }
    let record
    transaction(db, () => {
      const firstClaim = db.prepare('INSERT OR IGNORE INTO topic_share_claims(share_id,user_id,created_at) VALUES(?,?,?)').run(row.id, request.user.id, now()).changes > 0
      if (firstClaim) db.prepare('UPDATE topic_shares SET claims=claims+1 WHERE id=?').run(row.id)
      if (stance) {
        const existingStance = db.prepare('SELECT 1 FROM stances WHERE user_id=? AND topic_id=?').get(request.user.id, topic.id)
        upsertStance(request.user.id, topic.id, input.stanceId, stance.label, input.note, input.stanceId === 'undecided' ? 'undecided' : stance.axis ?? null)
        if (!existingStance) db.prepare('UPDATE users SET curiosity=curiosity+5 WHERE id=?').run(request.user.id)
      }
    })
    if (stance) record = noteForTopic(request.user.id, topic.id)
    return { topic, record, curiosity: profile(request.user.id).curiosity }
  })
  /* ---- 今日热榜：只暴露前端需要的摘要视图，不开放通用知乎搜索/直答代理 ---- */
  app.get('/api/preview/hot', async (_, reply) => {
    const { Items } = await zhihu.hot(8)
    reply.header('Cache-Control', 'public, max-age=60')
    const items = Items.slice(0, 8).map(item => ({ id: hotTopicId(item), title: hotTitle(item) })).filter(item => item.title.length >= 2)
    return { items: [...new Map(items.map(item => [item.id, item])).values()] }
  })
  app.get('/api/hot', { preHandler: auth }, async request => {
    const { limit } = parse(z.object({ limit: z.coerce.number().int().min(1).max(30).default(10) }), request.query)
    const data = await zhihu.hot(limit)
    return { items: data.Items.map(item => ({ id: hotTopicId(item), title: item.Title, heat: item.Hot ?? '', url: item.Url })) }
  })
  /* ---- 内容缓存与用户话题分开：并发同题只生成一次，各用户持有独立话题。 ---- */
  const explorePending = new Map()
  app.post('/api/explore', { preHandler: auth, config: { rateLimit: { max: 5, timeWindow: '1 minute' } } }, async request => {
    const input = parse(exploreInput, request.body)
    let question = input.question
    if (input.hotId) {
      const latest = (await zhihu.hot(8)).Items
      const item = latest.find(candidate => hotTopicId(candidate) === input.hotId)
        ?? (await zhihu.hot(30)).Items.find(candidate => hotTopicId(candidate) === input.hotId)
      question = item && hotTitle(item)
      if (!question || question.length < 2) throw fail(404, 'HOT_TOPIC_NOT_FOUND', '这条热议已离开热榜，请从首页选择话题或直接输入问题')
    }
    if (crisisPattern.test(question)) {
      return { topic: null, crisis: true, content: CRISIS_REPLY, generatedAt: now() }
    }
    const uid = request.user.id
    const cacheKey = question.trim().toLowerCase()
    const id = `explore-${hash(`${uid}\0${cacheKey}`).slice(0, 24)}`

    // 第一级：当前用户已有的、未过期的同问题话题（幂等恢复）
    // 保留旧版链接和笔记；旧 ID 仅对原所有者复用。
    const legacyId = `explore-${hash(cacheKey).slice(0, 12)}`
    const existing = db.prepare("SELECT id,updated_at FROM topics WHERE id IN (?,?) AND owner_id=? AND status='published' AND expires_at>?").get(id, legacyId, uid, now())
    if (existing) return { topic: findTopic(existing.id, uid), generatedAt: existing.updated_at, cached: true }

    // 第二级：全局缓存仅在明确获得知乎内容存储授权后启用；未授权时只共享同题并发任务。
    const globalRow = ops().storageAuthorized
      ? db.prepare('SELECT body, created_at FROM explore_cache WHERE key=? AND expires_at>?').get(cacheKey, now())
      : null
    const cached = Boolean(globalRow || explorePending.has(cacheKey))
    let content, generatedAt
    if (globalRow) {
      content = JSON.parse(globalRow.body)
      generatedAt = globalRow.created_at
    } else {
      if (!explorePending.has(cacheKey)) {
        const quotaDay = useQuota(uid, 'explore', config.exploreDailyLimit)
        // 共享任务不绑定单个访客的中断信号，上游适配器自身设有超时。
        const task = (async () => {
          try {
            const derived = await generate({ question, zhihu })
            const content = {
              title: question, category: '自由探索', heat: '实时生成', hook: derived.hook, intro: derived.intro,
              answerCount: derived.sources.length, stances: derived.stances, suggestions: derived.suggestions, provenance: 'zhihu',
            }
            const generatedAt = now()
            if (ops().storageAuthorized) {
              db.prepare('INSERT INTO explore_cache(key,body,created_at,expires_at) VALUES(?,?,?,?) ON CONFLICT(key) DO UPDATE SET body=excluded.body,created_at=excluded.created_at,expires_at=excluded.expires_at')
                .run(cacheKey, JSON.stringify(content), generatedAt, new Date(Date.now() + 30 * 86400000).toISOString())
            }
            return { content, generatedAt }
          } catch (error) {
            releaseQuota(uid, 'explore', quotaDay)
            throw error
          }
        })()
        explorePending.set(cacheKey, task)
        task.finally(() => explorePending.delete(cacheKey)).catch(() => {})
      }
      ;({ content, generatedAt } = await explorePending.get(cacheKey))
    }
    const topic = { ...content, id }
    const expiresAt = new Date(Date.now() + 30 * 86400000).toISOString()
    const saved = db.prepare("INSERT INTO topics(id,body,status,provenance,updated_at,owner_id,expires_at) VALUES(?,?,'published','zhihu',?,?,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body,updated_at=excluded.updated_at,expires_at=excluded.expires_at WHERE topics.owner_id=excluded.owner_id")
      .run(id, JSON.stringify(topic), generatedAt, uid, expiresAt)
    if (!saved.changes) throw fail(409, 'TOPIC_ID_UNAVAILABLE', '话题编号不可用，请换个问题')
    return { topic: findTopic(id, uid), generatedAt, ...(cached ? { cached: true } : {}) }
  })
  app.post('/api/events', { preHandler: auth }, async request => {
    const input = parse(z.object({ name: z.enum(['app_open','topic_open','card_complete','stance_saved','question_sent','review_open','share_clicked']), topicId: z.string().max(100).optional(), props: z.record(z.string().max(50), z.union([z.string().max(200),z.number().finite(),z.boolean(),z.null()])).default({}) }).strict(), request.body)
    // 话题已过期/不可访问时仍保留匿名事件，但不再让埋点整体失败。
    const topicId = input.topicId && accessibleTopic(input.topicId, request.user.id) ? input.topicId : null
    const props = input.topicId && !topicId ? { ...input.props, topic_missing: true } : input.props
    db.prepare('INSERT INTO events(user_id,name,topic_id,props,date) VALUES(?,?,?,?,?)').run(request.user.id, input.name, topicId, JSON.stringify(props), now())
    return { ok: true }
  })
  /* ---- 运营数据看板：当前用户的漏斗指标（近 30 天） ---- */
  app.get('/api/stats/me', { preHandler: auth }, async request => {
    const since = new Date(Date.now() - 30 * 86400000).toISOString()
    const rows = db.prepare('SELECT name, count(*) AS n FROM events WHERE user_id=? AND date>=? GROUP BY name').all(request.user.id, since)
    const count = (name) => rows.find(r => r.name === name)?.n ?? 0
    const appOpen = count('app_open')
    const topicOpen = count('topic_open')
    const cardComplete = count('card_complete')
    const stanceSaved = count('stance_saved')
    const questionSent = count('question_sent')
    const shareClicked = count('share_clicked')
    return {
      from: since, to: now(),
      funnel: {
        appOpen, topicOpen, cardComplete, stanceSaved, questionSent, shareClicked,
        // 转化率
        topicOpenRate: appOpen ? topicOpen / appOpen : 0,
        completionRate: topicOpen ? cardComplete / topicOpen : 0,
        stanceRate: cardComplete ? stanceSaved / cardComplete : 0,
        shareRate: stanceSaved ? shareClicked / stanceSaved : 0,
      },
    }
  })
  app.post('/internal/topics/refresh', { preHandler: async req => admin(req, 'editor'), config: { rateLimit: { max: 2, timeWindow: '1 minute', keyGenerator: request => `${rateBucketKey(request)}|${request.ip}` } } }, async request => {
    const input = parse(z.object({ storageAuthorized: z.literal(true), count: z.number().int().min(1).max(3).default(3), category: z.enum(INTERESTS).default('社会观察') }).strict(), request.body)
    const result = await refresh(input)
    adminLog(request.admin.id, 'topic.refresh', null, { created: result.created.map(t => t.id), failed: result.errors.length })
    return result
  })
  const operationsView = () => {
    const { lastRun, dailyBusy, nextIntervalAt } = jobs.status()
    return {
      ...operations(),
      capabilities: { zhihuConfigured: zhihuReady(), reviewConfigured: reviews.capability().configured, modelConfigured: modelReady(), schedulerRunning: jobs.running },
      lastRun, dailyBusy, nextIntervalAt: jobs.running ? nextIntervalAt : null,
    }
  }
  // Stored policy is authoritative; toggling back on doesn't revive previously stopped candidates.
  function storeOperations(settings, actor, withinTransaction = false) {
    const write = () => {
      runtime.saveOperations(settings, actor)
      if (!(settings.enabled && settings.autoPublish && settings.storageAuthorized && settings.reviewEnabled && settings.reviewSharingAuthorized)) {
        db.prepare("UPDATE daily_topic_candidates SET status='held',reason='AUTOMATION_NOT_READY' WHERE status='waiting'").run()
      }
      if (!(settings.reviewEnabled && settings.reviewSharingAuthorized)) {
        db.prepare("UPDATE topic_reviews SET status='failed',error_code='REVIEW_DISABLED',updated_at=?,lease_token=NULL,lease_until=NULL WHERE status IN ('queued','running')").run(now())
      }
    }
    if (withinTransaction) write()
    else transaction(db, write)
  }
  app.get('/internal/admin/operations', { preHandler: async req => admin(req, 'admin') }, async (_, reply) => reply.header('Cache-Control', 'no-store').send(operationsView()))
  app.put('/internal/admin/operations', { preHandler: async req => admin(req, 'admin') }, async request => {
    const settings = parse(operationsSchema, request.body)
    if (settings.enabled && (!settings.storageAuthorized || !zhihuReady())) throw fail(400, 'OPERATIONS_ZHIHU_REQUIRED', '开启定时选题前须配置知乎凭证，并确认有权存储知乎内容')
    if (settings.reviewEnabled && (!settings.reviewSharingAuthorized || !reviews.capability().configured)) throw fail(400, 'OPERATIONS_REVIEW_REQUIRED', '开启独立审核前须完整配置审核模型，并确认有权向该服务披露知乎摘录')
    if (settings.autoPublish && (!settings.enabled || !settings.reviewEnabled)) throw fail(400, 'OPERATIONS_AUTOPUBLISH_REQUIRED', '开启自动发布前须同时开启定时选题与独立审核')
    storeOperations(settings, request.admin.id)
    adminLog(request.admin.id, 'operations.update', null, settings)
    if (jobs.running && settings.enabled) void jobs.tick().catch(() => app.log.warn({ code: 'OPERATIONS_TICK_FAILED' }, 'Scheduled task check failed'))
    return operationsView()
  })
  app.post('/internal/admin/operations/review-check', { preHandler: async req => admin(req, 'admin'), config: { rateLimit: { max: 2, timeWindow: '1 minute' } } }, async request => {
    if (!reviews.capability().configured) throw fail(400, 'REVIEW_BAD_CONFIG', '请先填写审核模型的接口地址、密钥和模型名称')
    try {
      await reviews.check(reviewCheckTopic)
      adminLog(request.admin.id, 'operations.review_check', null, { ok: true })
      return { ok: true, ranAt: now() }
    } catch (error) {
      const code = ['REVIEW_TIMEOUT', 'REVIEW_INVALID_RESULT', 'REVIEW_BAD_CONFIG'].includes(error.code) ? error.code : 'REVIEW_UPSTREAM'
      adminLog(request.admin.id, 'operations.review_check', null, { ok: false, code })
      throw fail(502, code, { REVIEW_TIMEOUT: '审核模型请求超时', REVIEW_INVALID_RESULT: '审核模型未返回可用的结构化结果', REVIEW_BAD_CONFIG: '审核模型配置无效' }[code] ?? '审核模型接口请求失败，请检查凭证和地址')
    }
  })
  app.get('/internal/jobs', { preHandler: admin }, async () => jobs.status())
  // 上游联调自检：在后台直接验证已保存的密钥能否走通「搜索 → 光谱 → 追问」；generation=true 会消耗一次模型额度，需 editor 及以上。
  app.post('/internal/admin/upstream-check', { preHandler: async req => admin(req, parse(z.object({ generation: z.boolean().default(false) }).strict(), req.body ?? {}).generation ? 'editor' : 'viewer'), config: { rateLimit: { max: 2, timeWindow: '1 minute' } } }, async request => {
    const { generation } = parse(z.object({ generation: z.boolean().default(false) }).strict(), request.body ?? {})
    // 请求超时为 60 秒：给整轮检查 50 秒总预算，超时由 signal 中止并在结果里说明，避免连接先被掐断。
    const checks = await runUpstreamChecks({ zhihu, model: { ...modelConfig(), modelTransport: options.modelTransport }, generate, answer: answerFn, withUpstream: true, withGeneration: generation, signal: AbortSignal.timeout(50000) })
    adminLog(request.admin.id, 'upstream.check', null, { generation, failed: checks.filter(check => check.status === 'FAIL').map(check => check.code) })
    return { ranAt: now(), checks }
  })
  // 游客清理：默认只预览；apply=true 执行删除，需要最高权限。
  app.post('/internal/admin/guest-cleanup', { preHandler: async req => admin(req, parse(z.object({ apply: z.boolean().default(false) }).strict(), req.body ?? {}).apply ? 'admin' : 'viewer') }, async request => {
    const { apply } = parse(z.object({ apply: z.boolean().default(false) }).strict(), request.body ?? {})
    const result = cleanupGuests(db, { dryRun: !apply, graceMs: guestCleanup.graceDays * 86400000 })
    if (apply) adminLog(request.admin.id, 'guest.cleanup', null, { guests: result.guests, expiredSessions: result.expiredSessions })
    return result
  })
  app.get('/internal/topics/:id', { preHandler: admin }, async request => {
    const row = db.prepare('SELECT * FROM topics WHERE id=? AND owner_id IS NULL').get(request.params.id)
    if (!row) throw fail(404, 'TOPIC_NOT_FOUND', '公共话题不存在')
    const autoPublication = db.prepare("SELECT status,reason,published_at AS publishedAt FROM daily_topic_candidates WHERE topic_id=? AND status<>'manual'").get(row.id) ?? null
    return { topic: JSON.parse(row.body), status: row.status, provenance: row.provenance, review: reviews.get(row.id, row), reviewCapability: reviews.capability(), autoPublication }
  })
  app.post('/internal/topics/:id/review', { preHandler: async req => admin(req, 'editor'), config: { rateLimit: { max: 5, timeWindow: '1 minute' } } }, async (request, reply) => {
    const review = reviews.enqueue(request.params.id, { manual: true })
    adminLog(request.admin.id, 'topic.review', request.params.id, { status: review.status })
    return reply.code(202).send({ review })
  })
  app.post('/internal/topics', { preHandler: async req => admin(req, 'editor') }, async request => {
    const input = parse(z.object({ topic: topicSchema, provenance: z.enum(['demo','zhihu']), reviewed: z.literal(true), storageAuthorized: z.boolean().optional(), status: z.enum(['draft','published']).default('draft') }).strict(), request.body)
    const currentOps = operations()
    if (input.provenance === 'zhihu' && (!input.storageAuthorized || (currentOps.source === 'admin' && !currentOps.settings.storageAuthorized))) {
      throw fail(400, 'STORAGE_AUTHORIZATION_REQUIRED', '保存知乎内容前必须取得存储授权，后台已有运营设置时须先启用该授权')
    }
    // editor 不能绕过审核直接发布，只能存草稿；发布需 admin 角色
    if (input.status === 'published' && request.admin.role !== 'admin') {
      throw fail(403, 'ADMIN_FORBIDDEN', 'editor 角色只能创建草稿，发布请联系管理员')
    }
    transaction(db, () => {
      const body = JSON.stringify(input.topic)
      const previous = db.prepare('SELECT body,provenance FROM topics WHERE id=? AND owner_id IS NULL').get(input.topic.id)
      const result = db.prepare('INSERT INTO topics(id,body,status,provenance,updated_at,owner_id,expires_at) VALUES(?,?,?,?,?,NULL,NULL) ON CONFLICT(id) DO UPDATE SET body=excluded.body,status=excluded.status,provenance=excluded.provenance,updated_at=excluded.updated_at,expires_at=NULL WHERE topics.owner_id IS NULL').run(input.topic.id, body, input.status, input.provenance, now())
      if (!result.changes) throw fail(409, 'TOPIC_ID_UNAVAILABLE', '话题编号不可用，请更换编号')
      if (previous && (previous.body !== body || previous.provenance !== input.provenance)) reviews.clear(input.topic.id)
      stopAutomaticPublication(input.topic.id)
    })
    adminLog(request.admin.id, 'topic.create', input.topic.id, { title: input.topic.title, status: input.status, provenance: input.provenance })
    return { id: input.topic.id, status: input.status, provenance: input.provenance }
  })
  function stopAutomaticPublication(id) {
    db.prepare("UPDATE daily_topic_candidates SET status='held',reason='MANUAL_OVERRIDE' WHERE topic_id=? AND status='waiting'").run(id)
  }
  app.patch('/internal/topics/:id', { preHandler: async req => admin(req, 'editor') }, async request => {
    const { status } = parse(z.object({ status: z.enum(['draft','published','blocked']) }).strict(), request.body)
    if (status === 'published' && request.admin.role !== 'admin') {
      throw fail(403, 'ADMIN_FORBIDDEN', '只有管理员可以发布话题')
    }
    const result = transaction(db, () => {
      const updated = db.prepare('UPDATE topics SET status=?,updated_at=? WHERE id=? AND owner_id IS NULL').run(status, now(), request.params.id)
      if (updated.changes) stopAutomaticPublication(request.params.id)
      return updated
    })
    if (!result.changes) throw fail(404, 'TOPIC_NOT_FOUND', '话题不存在')
    adminLog(request.admin.id, 'topic.status', request.params.id, { status })
    return { ok: true }
  })
  /* ---- 运营后台 API ---- */
  app.get('/internal/admin/topics', { preHandler: admin }, async () => ({
    topics: db.prepare("SELECT t.id, t.status, t.provenance, t.updated_at, t.owner_id, json_extract(t.body,'$.title') AS title, json_extract(t.body,'$.category') AS category, json_extract(t.body,'$.heat') AS heat, r.status AS review_status, c.status AS auto_publish_status, c.reason AS auto_publish_reason FROM topics t LEFT JOIN topic_reviews r ON r.topic_id=t.id LEFT JOIN daily_topic_candidates c ON c.topic_id=t.id WHERE t.owner_id IS NULL ORDER BY t.updated_at DESC").all(),
  }))
  app.get('/internal/admin/stats', { preHandler: admin }, async () => ({
    users: db.prepare('SELECT count(*) AS n FROM users').get().n,
    topics: db.prepare('SELECT count(*) AS n FROM topics').get().n,
    published: db.prepare("SELECT count(*) AS n FROM topics WHERE status='published'").get().n,
    stances: db.prepare('SELECT count(*) AS n FROM stances').get().n,
    messages: db.prepare('SELECT count(*) AS n FROM messages').get().n,
    shares: db.prepare('SELECT count(*) AS n FROM shares').get().n + db.prepare('SELECT count(*) AS n FROM topic_shares').get().n,
  }))
  /* ---- 用户管理：不读取笔记和聊天正文，只返回账号状态与聚合统计 ---- */
  app.get('/internal/admin/users', { preHandler: async req => admin(req, 'viewer') }, async request => {
    const input = parse(z.object({ query: z.string().trim().max(80).default(''), type: z.enum(['all','registered','guest','zhihu','active']).default('all') }).strict(), request.query)
    const clauses = [], params = []
    if (input.query) {
      clauses.push('(u.nickname LIKE ? ESCAPE \'\\\' OR u.id LIKE ? ESCAPE \'\\\' OR c.username LIKE ? ESCAPE \'\\\')')
      const term = `%${input.query.replace(/[\\%_]/g, char => `\\${char}`)}%`
      params.push(term, term, term)
    }
    if (input.type === 'registered') clauses.push('u.guest=0')
    if (input.type === 'guest') clauses.push('u.guest=1')
    if (input.type === 'zhihu') clauses.push('o.zhihu_uid IS NOT NULL')
    if (input.type === 'active') clauses.push('EXISTS(SELECT 1 FROM sessions active_session WHERE active_session.user_id=u.id AND active_session.expires_at>?)') && params.push(now())
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''
    const summary = {
      total: db.prepare('SELECT count(*) AS n FROM users').get().n,
      registered: db.prepare('SELECT count(*) AS n FROM users WHERE guest=0').get().n,
      guests: db.prepare('SELECT count(*) AS n FROM users WHERE guest=1').get().n,
      active: db.prepare('SELECT count(DISTINCT user_id) AS n FROM sessions WHERE expires_at>?').get(now()).n,
      zhihu: db.prepare('SELECT count(*) AS n FROM oauth_accounts').get().n,
    }
    const users = db.prepare(`
      SELECT u.id,u.nickname,u.guest,u.interests,u.curiosity,u.created_at,c.username,
        CASE WHEN o.zhihu_uid IS NULL THEN 0 ELSE 1 END AS zhihu_bound,
        (SELECT count(*) FROM sessions s WHERE s.user_id=u.id AND s.expires_at>?) AS active_sessions,
        (SELECT count(*) FROM stances st WHERE st.user_id=u.id) AS stances,
        (SELECT count(*) FROM messages m WHERE m.user_id=u.id) AS messages,
        (SELECT count(*) FROM topics et WHERE et.owner_id=u.id) AS explorations,
        (SELECT count(*) FROM shares sh WHERE sh.user_id=u.id)+(SELECT count(*) FROM topic_shares ts WHERE ts.user_id=u.id) AS shares,
        COALESCE(MAX((SELECT MAX(s.expires_at) FROM sessions s WHERE s.user_id=u.id),
          (SELECT MAX(st.date) FROM stances st WHERE st.user_id=u.id),
          (SELECT MAX(m.date) FROM messages m WHERE m.user_id=u.id),
          (SELECT MAX(e.date) FROM events e WHERE e.user_id=u.id),u.created_at),u.created_at) AS last_activity
      FROM users u LEFT JOIN user_credentials c ON c.user_id=u.id LEFT JOIN oauth_accounts o ON o.user_id=u.id
      ${where} ORDER BY last_activity DESC LIMIT 200
    `).all(now(), ...params)
    return { summary, users: users.map(user => ({ ...user, guest: Boolean(user.guest), zhihuBound: Boolean(user.zhihu_bound), interests: JSON.parse(user.interests) })) }
  })
  app.delete('/internal/admin/users/:id/sessions', { preHandler: async req => admin(req, 'admin') }, async request => {
    if (!db.prepare('SELECT 1 FROM users WHERE id=?').get(request.params.id)) throw fail(404, 'USER_NOT_FOUND', '用户不存在')
    const result = db.prepare('DELETE FROM sessions WHERE user_id=?').run(request.params.id)
    adminLog(request.admin.id, 'user.sessions_revoke', request.params.id, { sessions: result.changes })
    return { ok: true, revoked: result.changes }
  })
  app.delete('/internal/admin/users/:id/zhihu', { preHandler: async req => admin(req, 'admin') }, async request => {
    const result = db.prepare('DELETE FROM oauth_accounts WHERE user_id=?').run(request.params.id)
    if (!result.changes) throw fail(404, 'OAUTH_BINDING_NOT_FOUND', '该用户未绑定知乎')
    db.prepare('DELETE FROM sessions WHERE user_id=?').run(request.params.id)
    adminLog(request.admin.id, 'user.zhihu_unlink', request.params.id, {})
    return { ok: true }
  })
  app.delete('/internal/admin/users/:id', { preHandler: async req => admin(req, 'admin') }, async request => {
    const input = parse(z.object({ confirmation: z.string().min(1).max(80) }).strict(), request.body ?? {})
    const user = db.prepare('SELECT id,nickname FROM users WHERE id=?').get(request.params.id)
    if (!user) throw fail(404, 'USER_NOT_FOUND', '用户不存在')
    if (input.confirmation !== user.nickname) throw fail(400, 'USER_CONFIRMATION_MISMATCH', '请输入该用户的昵称以确认删除')
    transaction(db, () => {
      purgeUser(db, user.id)
      adminLog(request.admin.id, 'user.delete', user.id, { nickname: user.nickname })
    })
    return { ok: true }
  })
  /* ---- 操作日志（仅 admin 可查） ---- */
  app.get('/internal/admin/logs', { preHandler: async req => admin(req, 'admin') }, async request => {
    const limit = Math.min(Number(request.query.limit) || 100, 500)
    return {
      logs: db.prepare(`
        SELECT l.id, l.action, l.target_id, l.detail, l.created_at, a.username
        FROM admin_logs l JOIN admins a ON a.id = l.admin_id
        ORDER BY l.created_at DESC LIMIT ?
      `).all(limit).map(l => ({ ...l, detail: l.detail ? JSON.parse(l.detail) : null })),
    }
  })
  /* ---- 认证审计（账号删除后仍可追溯，admin 角色只读） ---- */
  app.get('/internal/admin/auth-audit', { preHandler: async req => admin(req, 'admin') }, async request => {
    const limit = Math.min(Math.max(Number(request.query.limit) || 100, 1), 500)
    const action = typeof request.query.action === 'string' && request.query.action.trim() ? request.query.action.trim() : null
    const rows = action
      ? db.prepare('SELECT * FROM auth_audit WHERE action=? ORDER BY created_at DESC, id DESC LIMIT ?').all(action, limit)
      : db.prepare('SELECT * FROM auth_audit ORDER BY created_at DESC, id DESC LIMIT ?').all(limit)
    return {
      entries: rows.map(r => ({
        subjectKind: r.subject_kind, subjectId: r.subject_id, username: r.username,
        action: r.action, ip: r.ip, detail: r.detail ? JSON.parse(r.detail) : null, createdAt: r.created_at,
      })),
    }
  })
  /* ---- 管理员账号管理（仅 admin 角色） ---- */
  app.get('/internal/admin/admins', { preHandler: async req => admin(req, 'admin') }, async () => ({
    admins: db.prepare('SELECT id, username, role, disabled, created_at, last_login_at FROM admins ORDER BY created_at').all(),
  }))
  app.post('/internal/admin/admins', { preHandler: async req => admin(req, 'admin') }, async request => {
    const input = parse(z.object({
      username: z.string().trim().min(2).max(30).regex(/^[a-zA-Z0-9_-]+$/, '账号只能包含字母数字_-'),
      password: z.string().min(ADMIN_PASSWORD_MIN).max(100),
      role: z.enum(['admin', 'editor', 'viewer']).default('editor'),
    }).strict(), request.body)
    if (db.prepare('SELECT 1 FROM admins WHERE username=? COLLATE NOCASE').get(input.username)) throw fail(409, 'USERNAME_TAKEN', '该账号已存在')
    const id = randomUUID()
    const digest = await hashPassword(input.password)
    try {
      db.prepare('INSERT INTO admins(id,username,password_hash,role,created_at) VALUES(?,?,?,?,?)').run(id, input.username, digest, input.role, now())
    } catch (e) {
      if (e.code === 'ERR_SQLITE_ERROR' || e.errcode === 2067) throw fail(409, 'USERNAME_TAKEN', '该账号已存在')
      throw e
    }
    adminLog(request.admin.id, 'admin.create', id, { username: input.username, role: input.role })
    return { id, username: input.username, role: input.role }
  })
  app.patch('/internal/admin/admins/:id', { preHandler: async req => admin(req, 'admin') }, async request => {
    const target = db.prepare('SELECT * FROM admins WHERE id=?').get(request.params.id)
    if (!target) throw fail(404, 'ADMIN_NOT_FOUND', '账号不存在')
    const input = parse(z.object({
      role: z.enum(['admin', 'editor', 'viewer']).optional(),
      disabled: z.boolean().optional(),
      password: z.string().min(ADMIN_PASSWORD_MIN).max(100).optional(),
      unlock: z.boolean().optional(),
    }).strict(), request.body)
    // 不能禁用/降级自己
    if (request.admin.id === target.id) {
      if (input.disabled) throw fail(400, 'CANNOT_DISABLE_SELF', '不能禁用当前登录账号')
      if (input.role && input.role !== 'admin') throw fail(400, 'CANNOT_DEMOTE_SELF', '不能降低自己的权限')
    }
    if (input.disabled === true) assertNotLastAvailableAdmin(target)
    if (input.role && input.role !== 'admin' && target.role === 'admin') assertNotLastAvailableAdmin(target)
    if (input.unlock) db.prepare('UPDATE admins SET failed_attempts=0, locked_until=NULL WHERE id=?').run(target.id)
    if (input.disabled !== undefined) db.prepare('UPDATE admins SET disabled=? WHERE id=?').run(input.disabled ? 1 : 0, target.id)
    if (input.role) db.prepare('UPDATE admins SET role=? WHERE id=?').run(input.role, target.id)
    if (input.password) db.prepare('UPDATE admins SET password_hash=? WHERE id=?').run(await hashPassword(input.password), target.id)
    // 禁用或改密码后，踢掉该账号所有会话
    if (input.disabled || input.password) db.prepare('DELETE FROM admin_sessions WHERE admin_id=?').run(target.id)
    const { password, ...changes } = input
    adminLog(request.admin.id, 'admin.update', target.id, { username: target.username, ...changes, ...(password ? { passwordChanged: true } : {}) })
    return { ok: true }
  })
  app.delete('/internal/admin/admins/:id', { preHandler: async req => admin(req, 'admin') }, async request => {
    const target = db.prepare('SELECT * FROM admins WHERE id=?').get(request.params.id)
    if (!target) throw fail(404, 'ADMIN_NOT_FOUND', '账号不存在')
    if (request.admin.id === target.id) throw fail(400, 'CANNOT_DELETE_SELF', '不能删除当前登录账号')
    assertNotLastAvailableAdmin(target)
    db.prepare('DELETE FROM admins WHERE id=?').run(target.id)
    adminLog(request.admin.id, 'admin.delete', target.id, { username: target.username })
    return { ok: true }
  })
  /* ---- 运行配置：只返回是否已配置及来源，永不回显值；写入仅 admin，且审计只记录项名不记录值 ---- */
  const SECRET_ITEMS = ['ZHIHU_ACCESS_SECRET', 'ZHIHU_OAUTH_APP_ID', 'ZHIHU_OAUTH_APP_KEY', 'LLM_API_KEY', 'REVIEW_LLM_API_KEY']
  const PLAIN_ITEMS = ['CHAT_PROVIDER_POLICY', 'LLM_BASE_URL', 'LLM_MODEL', 'LLM_SYSTEM_PROMPT', 'LLM_TEMPERATURE', 'LLM_MAX_TOKENS', 'LLM_TIMEOUT_MS', 'ZHIHU_OAUTH_REDIRECT_URI', 'REVIEW_LLM_BASE_URL', 'REVIEW_LLM_MODEL']
  const ALL_ITEMS = [...SECRET_ITEMS, ...PLAIN_ITEMS]
  const DISPLAY_ITEMS = ['LLM_BASE_URL', 'LLM_MODEL', 'REVIEW_LLM_BASE_URL', 'REVIEW_LLM_MODEL', 'ZHIHU_OAUTH_REDIRECT_URI']
  function revokeReviewerConsent(actor) {
    const settings = ops()
    if (settings.reviewSharingAuthorized || settings.reviewEnabled || settings.autoPublish) {
      storeOperations({ ...settings, reviewSharingAuthorized: false, reviewEnabled: false, autoPublish: false }, actor, true)
      adminLog(actor, 'operations.reviewer_consent_reset')
    }
  }
  app.get('/internal/admin/config', { preHandler: async req => admin(req, 'admin') }, async () => ({
    secretKeyConfigured: runtime.secretKeyConfigured,
    chatProviderPolicy: runtime.get('CHAT_PROVIDER_POLICY') || 'llm_only',
    chatSettings: Object.fromEntries(Object.entries(CHAT_SETTINGS).map(([name, setting]) => [name, runtime.get(name) ?? setting.defaultValue])),
    items: ALL_ITEMS.map(name => {
      const item = configItem(name)
      // 后台已保存的普通值经过校验，可以显示。环境配置和加密凭证只返回状态。
      return item.source === 'admin' && DISPLAY_ITEMS.includes(name) ? { ...item, value: runtime.get(name) } : item
    }),
  }))
  app.addHook('onSend', async (request, reply, payload) => {
    if (request.url.startsWith('/internal/admin/config') || request.url.startsWith('/admin/auth/')) {
      reply.header('Cache-Control', 'no-store')
    }
    return payload
  })
  const configItem = name => ({ name, secret: SECRET_ITEMS.includes(name), ...runtime.status(name) })
  const normalizedConfigValue = (name, value) => {
    if (name === 'CHAT_PROVIDER_POLICY' && !CHAT_PROVIDER_POLICIES.includes(value)) {
      throw fail(400, 'CHAT_POLICY_INVALID', '追问服务策略无效，请重新选择')
    }
    if (CHAT_SETTINGS[name]) return normalizeChatSetting(name, value)
    if (name === 'REVIEW_LLM_BASE_URL' || name === 'LLM_BASE_URL') {
      const endpoint = reviewEndpoint(value, { production })
      if (!endpoint) throw fail(400, name === 'REVIEW_LLM_BASE_URL' ? 'REVIEW_BAD_CONFIG' : 'MODEL_BAD_CONFIG', '模型接口需使用有效 HTTPS 地址，不能包含凭证、查询参数或片段；本地联调可用回环 HTTP')
      return name === 'LLM_BASE_URL' ? endpoint.replace(/\/chat\/completions$/, '') : value
    }
    if (name === 'ZHIHU_OAUTH_REDIRECT_URI') {
      let callback
      try { callback = new URL(value) } catch { throw fail(400, 'OAUTH_BAD_CONFIG', 'OAuth 回调地址必须是合法的 HTTPS URL') }
      if (callback.protocol !== 'https:' || callback.username || callback.password || callback.search || callback.hash) {
        throw fail(400, 'OAUTH_BAD_CONFIG', 'OAuth 回调地址必须使用 HTTPS，且不能包含凭证、查询参数或片段')
      }
    }
    return value
  }
  const assertCompleteConfigGroups = changes => {
    const changed = new Set(Object.keys(changes))
    for (const group of TRIPLE_GROUPS) {
      if (!group.keys.some(name => changed.has(name))) continue
      const missing = group.keys.filter(name => !changed.has(name) && !runtime.status(name).configured)
      if (missing.length) throw fail(400, 'CONFIG_GROUP_INCOMPLETE', `${group.name} 配置不完整，请同时填写：${missing.join('、')}`)
    }
  }
  const storeConfigValue = (name, value, actor) => {
    if (SECRET_ITEMS.includes(name)) {
      try { runtime.setSecret(name, value, actor) } catch (error) {
        if (error.code === 'SECRET_KEY_MISSING') throw fail(503, 'SECRET_KEY_MISSING', '服务器未配置 KANSHAN_SECRET_KEY，无法加密保存')
        throw error
      }
      return
    }
    const isReviewURL = name === 'REVIEW_LLM_BASE_URL'
    const before = isReviewURL ? runtime.get(name) : null
    const stored = normalizedConfigValue(name, value)
    runtime.setPlain(name, stored, actor)
    if (isReviewURL && reviewEndpoint(before, { production }) !== reviewEndpoint(stored, { production })) revokeReviewerConsent(actor)
  }
  const configValueSchema = z.object({ name: z.string(), value: z.string().trim().max(2000) }).strict()
    .refine(item => item.name === 'LLM_SYSTEM_PROMPT' || item.value.length > 0, '除追加提示词外，配置值不能为空')
  const configBatchSchema = z.object({ items: z.array(configValueSchema).min(1).max(16) }).strict()
  app.put('/internal/admin/config', { preHandler: async req => admin(req, 'admin') }, async request => {
    const { items } = parse(configBatchSchema, request.body)
    const changes = {}
    for (const { name, value } of items) {
      if (!ALL_ITEMS.includes(name)) throw fail(400, 'SETTING_UNKNOWN', '批量保存包含不支持的配置项，未保存任何修改')
      if (Object.hasOwn(changes, name)) throw fail(400, 'SETTING_DUPLICATE', '批量保存包含重复配置项，未保存任何修改')
      changes[name] = normalizedConfigValue(name, value)
    }
    assertCompleteConfigGroups(changes)
    transaction(db, () => {
      for (const [name, value] of Object.entries(changes)) {
        storeConfigValue(name, value, request.admin.id)
        adminLog(request.admin.id, 'config.update', name, { secret: SECRET_ITEMS.includes(name), batch: true })
      }
    })
    return { ok: true, saved: Object.keys(changes).length, items: Object.keys(changes).map(configItem) }
  })
  app.put('/internal/admin/config/:name', { preHandler: async req => admin(req, 'admin') }, async request => {
    const name = request.params.name
    if (!ALL_ITEMS.includes(name)) throw fail(404, 'SETTING_UNKNOWN', '不支持的配置项')
    const { value } = parse(configValueSchema, { name, value: request.body?.value })
    transaction(db, () => storeConfigValue(name, value, request.admin.id))
    adminLog(request.admin.id, 'config.update', name, { secret: SECRET_ITEMS.includes(name) })
    return { ok: true, item: configItem(name) }
  })
  app.delete('/internal/admin/config/:name', { preHandler: async req => admin(req, 'admin') }, async request => {
    const name = request.params.name
    if (!ALL_ITEMS.includes(name)) throw fail(404, 'SETTING_UNKNOWN', '不支持的配置项')
    if (SECRET_ITEMS.includes(name)) runtime.clearSecret(name)
    else {
      transaction(db, () => {
        const isReviewURL = name === 'REVIEW_LLM_BASE_URL'
        const before = isReviewURL ? runtime.get(name) : null
        runtime.clearPlain(name)
        if (isReviewURL && reviewEndpoint(before, { production }) !== reviewEndpoint(runtime.get(name), { production })) revokeReviewerConsent(request.admin.id)
      })
    }
    adminLog(request.admin.id, 'config.clear', name, { secret: SECRET_ITEMS.includes(name) })
    return { ok: true, item: { name, secret: SECRET_ITEMS.includes(name), ...runtime.status(name) } }
  })
  return app
}
