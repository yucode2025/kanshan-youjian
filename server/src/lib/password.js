// 密码哈希（异步）：scrypt + 随机盐，存储格式 salt:hash（与既有数据完全兼容）。
// 使用 promisify 而非 scryptSync，避免登录时阻塞事件循环。
import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'

const derive = promisify(scrypt)

// 固定 dummy 摘要：账号不存在时仍执行等成本校验，消除账号枚举的时序差异。
export const DUMMY_HASH = `${'0'.repeat(32)}:${'0'.repeat(128)}`

export async function hashPassword(password) {
  const salt = randomBytes(16).toString('hex')
  return `${salt}:${Buffer.from(await derive(password, salt, 64)).toString('hex')}`
}

export async function verifyPassword(password, stored) {
  const [salt, digest] = String(stored ?? '').split(':')
  if (!salt || !digest) return false
  const expected = Buffer.from(digest, 'hex')
  const attempt = Buffer.from(await derive(password, salt, 64))
  if (expected.length !== attempt.length) return false
  return timingSafeEqual(expected, attempt)
}

export async function dummyVerify(password) {
  await verifyPassword(password, DUMMY_HASH)
  return false
}