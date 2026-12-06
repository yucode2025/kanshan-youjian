// 身份与限流桶键：@fastify/rate-limit 在 onRequest 阶段执行，
// 此时 request.user 尚未填充，因此只能依据原始凭据（Cookie / Header）或 socket 地址分桶。
// 纯函数、无 DB 访问、无副作用。
import { createHash } from 'node:crypto'

const hash = value => createHash('sha256').update(value).digest('hex')

export function readCookie(request, name) {
  const header = request.headers?.cookie
  if (!header) return null
  for (const part of header.split(';')) {
    const index = part.indexOf('=')
    if (index < 0) continue
    if (part.slice(0, index).trim() !== name) continue
    return part.slice(index + 1).trim() || null
  }
  return null
}

/** 会话凭据：HttpOnly Cookie 优先，其次 Bearer token，最后管理员会话头。 */
export function readCredential(request) {
  const cookie = readCookie(request, 'kanshan_session')
  if (cookie) return cookie
  const bearer = request.headers?.authorization?.match(/^Bearer ([a-zA-Z0-9_-]{43})$/)?.[1]
  if (bearer) return bearer
  const adminToken = request.headers?.['x-admin-token']
  if (typeof adminToken === 'string' && adminToken) return adminToken
  return null
}

/** 限流桶键：已认证按凭据哈希（同一人多设备共享桶），匿名按真实客户端 IP。 */
export function rateBucketKey(request) {
  const credential = readCredential(request)
  return credential ? `u:${hash(credential).slice(0, 16)}` : `ip:${request.ip}`
}

/** 受信代理列表：缺省仅信任回环（Nginx 与本进程同机）；禁止无条件 true。 */
export function resolveTrustProxy(raw) {
  const entries = String(raw ?? '')
    .split(',')
    .map(item => item.trim())
    .filter(Boolean)
  return entries.length ? entries : ['127.0.0.1', '::1']
}