import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { z } from 'zod'
import { transaction } from './db.js'
import { DUMMY_HASH, hashPassword, verifyPassword } from './lib/password.js'
import { auditAuth } from './auth-audit.js'

const hash = value => createHash('sha256').update(value).digest('hex')
const fail = (statusCode, code, message) => Object.assign(new Error(message), { statusCode, code })
const username = z.string().trim().toLowerCase().regex(/^[a-z0-9_]{3,40}$/, '账号需为3–40位字母、数字或下划线')
const password = z.string().min(10).max(128)

export const zhihuLoginRequired = () => fail(401, 'ZHIHU_LOGIN_REQUIRED', '请使用知乎账号登录')

export async function registerUserAuth(app, { db, auth, profile, origins, requireZhihu = false, oauth = () => ({}), transport = fetch }) {
  const rate = { rateLimit: { max: 10, timeWindow: '1 minute' } }

  const issue = (uid, zhihuVerified = false) => {
    const token = randomBytes(32).toString('base64url')
    const expiresAt = new Date(Date.now() + 30 * 86400000).toISOString()
    db.prepare('INSERT INTO sessions(hash,user_id,expires_at,zhihu_verified) VALUES(?,?,?,?)').run(hash(token), uid, expiresAt, Number(zhihuVerified))
    return { token, expiresAt, user: profile(uid) }
  }
  app.post('/api/auth/register', { config: rate }, async (request, reply) => {
    if (requireZhihu) throw zhihuLoginRequired()
    const input = z.object({ username, password, nickname: z.string().trim().min(1).max(30).optional() }).strict().parse(request.body)
    if (request.headers.authorization) await auth(request)
    if (request.user && !request.user.guest) throw fail(409, 'ALREADY_REGISTERED', '当前账号已注册，请先退出再创建新账号')
    const digest = await hashPassword(input.password)
    const result = transaction(db, () => {
      if (db.prepare('SELECT 1 FROM user_credentials WHERE username=?').get(input.username)) throw fail(409, 'USERNAME_TAKEN', '该账号名不可用，请换一个')
      const uid = request.user?.id ?? randomUUID()
      if (!request.user) db.prepare('INSERT INTO users(id,nickname,guest,created_at) VALUES(?,?,0,?)').run(uid, input.nickname ?? input.username, new Date().toISOString())
      else db.prepare('UPDATE users SET guest=0,nickname=? WHERE id=?').run(input.nickname ?? (['游客', '好奇的访客'].includes(request.user.nickname) ? input.username : request.user.nickname), uid)
      db.prepare('INSERT INTO user_credentials VALUES(?,?,?)').run(uid, input.username, digest)
      db.prepare('DELETE FROM sessions WHERE user_id=?').run(uid)
      return issue(uid)
    })
    reply.code(201).header('Cache-Control', 'no-store')
    return result
  })
  app.post('/api/auth/login', { config: rate }, async (request, reply) => {
    if (requireZhihu) throw zhihuLoginRequired()
    const input = z.object({ username, password: z.string().min(1).max(128) }).strict().parse(request.body)
    const row = db.prepare('SELECT * FROM user_credentials WHERE username=?').get(input.username)
    const valid = await verifyPassword(input.password, row?.password_hash ?? DUMMY_HASH)
    if (!row || !valid) {
      auditAuth(db, { subjectKind: 'anonymous', username: input.username, action: 'user.login_failed', ip: request.ip, detail: { reason: row ? 'bad_password' : 'unknown_account' } })
      throw fail(401, 'LOGIN_FAILED', '账号或密码错误')
    }
    auditAuth(db, { subjectKind: 'user', subjectId: row.user_id, username: input.username, action: 'user.login', ip: request.ip })
    reply.header('Cache-Control', 'no-store')
    return issue(row.user_id)
  })
  app.post('/api/auth/password', { preHandler: auth, config: rate }, async (request, reply) => {
    const input = z.object({ currentPassword: z.string().min(1).max(128), password }).strict().parse(request.body)
    const row = db.prepare('SELECT * FROM user_credentials WHERE user_id=?').get(request.user.id)
    if (!row || !await verifyPassword(input.currentPassword, row.password_hash)) throw fail(401, 'LOGIN_FAILED', '当前密码错误')
    const digest = await hashPassword(input.password)
    reply.header('Cache-Control', 'no-store')
    return transaction(db, () => {
      db.prepare('UPDATE user_credentials SET password_hash=? WHERE user_id=?').run(digest, request.user.id)
      db.prepare('DELETE FROM sessions WHERE user_id=?').run(request.user.id)
      return issue(request.user.id, Boolean(request.user.zhihu_verified))
    })
  })

  // 知乎 OAuth 协议：app_id/app_key、authorization_code、GET /user。
  // 必须回传 state；绝不以 Cookie 或任意授权码替代 state 校验。
  // 每次请求重新读取并校验配置：后台保存后下一次请求即生效，无需重启。
  const current = () => {
    const cfg = oauth() ?? {}
    let disabledReason = 'not_configured'
    try {
      const callback = new URL(cfg.redirectUri)
      if (!cfg.appId || !cfg.appKey) disabledReason = 'missing_credentials'
      else if (!origins.includes(callback.origin)) disabledReason = `redirect_origin_not_allowed(${callback.origin})`
      else if (callback.pathname !== '/login/zhihu' || callback.search || callback.hash || callback.username || callback.password) disabledReason = 'redirect_uri_shape_invalid'
      else if (callback.protocol !== 'https:' && !(process.env.NODE_ENV !== 'production' && ['localhost', '127.0.0.1'].includes(callback.hostname))) disabledReason = 'redirect_requires_https'
      else return { ...cfg, enabled: true, disabledReason: null }
    } catch { /* 未配置时不开放授权入口 */ }
    return { ...cfg, enabled: false, disabledReason }
  }
  const cookieName = 'kanshan_oauth'
  const cookieValue = req => req.headers.cookie?.split(';').map(s => s.trim()).find(s => s.startsWith(`${cookieName}=`))?.slice(cookieName.length + 1)
  const cookie = (value, maxAge) => `${cookieName}=${value}; Path=/api/auth/zhihu; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${process.env.NODE_ENV === 'production' ? '; Secure' : ''}`
  const ensureEnabled = () => { if (!current().enabled) throw fail(503, 'OAUTH_NOT_CONFIGURED', requireZhihu ? '知乎登录暂不可用，请稍后重试' : '知乎登录尚未配置，请使用账号登录或游客体验') }
  const begin = async (request, reply, link) => {
    ensureEnabled()
    if (link) {
      await auth(request)
      const credential = db.prepare('SELECT password_hash FROM user_credentials WHERE user_id=?').get(request.user.id)
      if (credential) {
        const { currentPassword } = z.object({ currentPassword: z.string().min(1).max(128) }).strict().parse(request.body)
        if (!await verifyPassword(currentPassword, credential.password_hash)) throw fail(401, 'LOGIN_FAILED', '当前密码错误')
      }
      if (db.prepare('SELECT 1 FROM oauth_accounts WHERE user_id=?').get(request.user.id)) throw fail(409, 'OAUTH_ALREADY_LINKED', '当前账号已绑定知乎')
    }
    const state = randomBytes(32).toString('base64url'), binding = randomBytes(32).toString('base64url')
    db.prepare('DELETE FROM oauth_states WHERE expires_at<=?').run(new Date().toISOString())
    db.prepare('INSERT INTO oauth_states VALUES(?,?,?,?,?)').run(hash(state), hash(binding), new Date(Date.now() + 600000).toISOString(), link ? request.user.id : null, link ? request.user.session_hash : null)
    const { appId, redirectUri } = current()
    const url = new URL('https://openapi.zhihu.com/authorize')
    url.search = new URLSearchParams({ app_id: appId, redirect_uri: redirectUri, response_type: 'code', state }).toString()
    reply.header('Set-Cookie', cookie(binding, 600)).header('Cache-Control', 'no-store')
    return { url: url.href }
  }
  let lastReportedReason = null
  app.get('/api/auth/providers', async (_, reply) => {
    const state = current()
    if (!state.enabled && state.disabledReason !== lastReportedReason) {
      lastReportedReason = state.disabledReason
      app.log.info(`OAUTH_DISABLED reason=${state.disabledReason}`)
    }
    reply.header('Cache-Control', 'no-store')
    return { password: !requireZhihu, zhihu: state.enabled, zhihuRequired: requireZhihu }
  })
  app.get('/api/auth/zhihu/login', { config: rate }, (req, reply) => begin(req, reply, false))
  app.post('/api/auth/zhihu/link', { config: rate }, (req, reply) => begin(req, reply, true))
  const readJson = async (url, init) => {
    try {
      const response = await transport(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(15000) })
      if (!response.ok) throw new Error('upstream')
      // uid 是 int64。使用原始 JSON 数字文本，避免在 JS 中发生精度截断。
      const text = await response.text()
      if (Buffer.byteLength(text) > 65536) throw new Error('too large')
      const data = JSON.parse(text, (key, value, context) => key === 'uid' && typeof value === 'number' ? context.source : value)
      if (data.code !== undefined && data.code !== 20000) throw new Error('business error')
      return data
    } catch { throw fail(502, 'OAUTH_UPSTREAM_FAILED', '知乎授权验证失败，请重新登录') }
  }
  app.post('/api/auth/zhihu/callback', { config: rate }, async (request, reply) => {
    ensureEnabled()
    const input = z.object({ code: z.string().min(1).max(2048), state: z.string().regex(/^[\w-]{43}$/) }).strict().parse(request.body)
    const binding = cookieValue(request)
    const flow = db.prepare('DELETE FROM oauth_states WHERE hash=? AND cookie_hash=? AND expires_at>? RETURNING *').get(hash(input.state), hash(binding ?? ''), new Date().toISOString())
    if (!flow) throw fail(400, 'OAUTH_STATE_INVALID', '授权已过期或浏览器不匹配，请重新发起登录')
    reply.header('Set-Cookie', cookie('', 0)).header('Cache-Control', 'no-store')
    if (flow.user_id) {
      await auth(request)
      if (request.user.id !== flow.user_id || request.user.session_hash !== flow.session_hash) throw fail(400, 'OAUTH_STATE_INVALID', '绑定会话已变化，请重新发起')
    }
    const { appId, appKey, redirectUri } = current()
    const tokens = await readJson('https://openapi.zhihu.com/access_token', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ app_id: appId, app_key: appKey, grant_type: 'authorization_code', redirect_uri: redirectUri, code: input.code }).toString(),
    })
    if (typeof tokens.access_token !== 'string' || !tokens.access_token.trim() || tokens.access_token.length > 2048) throw fail(502, 'OAUTH_UPSTREAM_FAILED', '知乎授权令牌无效')
    if (tokens.expires_in !== undefined && (!Number.isInteger(tokens.expires_in) || tokens.expires_in <= 0)) throw fail(502, 'OAUTH_UPSTREAM_FAILED', '知乎授权有效期无效')
    const info = await readJson('https://openapi.zhihu.com/user', { headers: { Authorization: `Bearer ${tokens.access_token}` } })
    const uid = String(info.uid ?? '')
    if (!/^[1-9]\d{0,18}$/.test(uid) || BigInt(uid) > 9223372036854775807n) throw fail(502, 'OAUTH_UPSTREAM_FAILED', '知乎用户身份无效')
    return transaction(db, () => {
      const account = db.prepare('SELECT * FROM oauth_accounts WHERE zhihu_uid=?').get(uid)
      let userId = account?.user_id
      if (flow.user_id) {
        const session = db.prepare('SELECT 1 FROM sessions WHERE hash=? AND user_id=? AND expires_at>?').get(flow.session_hash, flow.user_id, new Date().toISOString())
        const bound = db.prepare('SELECT 1 FROM oauth_accounts WHERE user_id=?').get(flow.user_id)
        if (!session) throw fail(401, 'SESSION_EXPIRED', '原绑定会话已过期')
        if (bound || (account && account.user_id !== flow.user_id)) throw fail(409, 'OAUTH_BINDING_CONFLICT', '知乎身份已被绑定，请使用原账号登录')
        userId = flow.user_id
      }
      if (!userId) {
        userId = randomUUID()
        const nickname = typeof info.fullname === 'string' ? info.fullname.trim().slice(0, 30) : ''
        db.prepare('INSERT INTO users(id,nickname,guest,created_at) VALUES(?,?,0,?)').run(userId, nickname || '知乎知友', new Date().toISOString())
      }
      if (!account) db.prepare('INSERT INTO oauth_accounts VALUES(?,?)').run(userId, uid)
      db.prepare('UPDATE users SET guest=0 WHERE id=?').run(userId)
      if (flow.session_hash) db.prepare('DELETE FROM sessions WHERE hash=?').run(flow.session_hash)
      return issue(userId, true)
    })
  })
  return { get oauthEnabled() { return current().enabled } }
}
