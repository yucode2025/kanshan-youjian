// 密钥加密存储：AES-256-GCM，主密钥来自环境变量 KANSHAN_SECRET_KEY（64 位十六进制，即 32 字节）。
// 密文绑定到槽位名（AAD），同一密文不能被挪到另一个配置项下解密。
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'

const ALGORITHM = 'aes-256-gcm'
const VERSION = 'v1'

export function parseMasterKey(value) {
  if (typeof value !== 'string' || !/^[0-9a-fA-F]{64}$/.test(value.trim())) {
    throw Object.assign(new Error('KANSHAN_SECRET_KEY 必须为 64 位十六进制字符串（32 字节）'), { code: 'SECRET_KEY_INVALID' })
  }
  return Buffer.from(value.trim(), 'hex')
}

export function sealSecret(key, slot, plaintext) {
  const iv = randomBytes(12)
  const cipher = createCipheriv(ALGORITHM, key, iv)
  cipher.setAAD(Buffer.from(slot))
  const body = Buffer.concat([cipher.update(String(plaintext), 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return [VERSION, iv.toString('base64url'), tag.toString('base64url'), body.toString('base64url')].join('.')
}

export function openSecret(key, slot, sealed) {
  const parts = String(sealed ?? '').split('.')
  if (parts.length !== 4 || parts[0] !== VERSION) throw Object.assign(new Error('密文格式不受支持'), { code: 'SECRET_CORRUPT' })
  const [, ivText, tagText, bodyText] = parts
  const decipher = createDecipheriv(ALGORITHM, key, Buffer.from(ivText, 'base64url'))
  decipher.setAAD(Buffer.from(slot))
  decipher.setAuthTag(Buffer.from(tagText, 'base64url'))
  return Buffer.concat([decipher.update(Buffer.from(bodyText, 'base64url')), decipher.final()]).toString('utf8')
}
