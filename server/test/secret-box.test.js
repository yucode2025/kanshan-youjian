import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { openSecret, parseMasterKey, sealSecret } from '../src/lib/secret-box.js'

const key = randomBytes(32)

test('密文往返一致，且密文中不含明文', () => {
  const sealed = sealSecret(key, 'zhihu.access_secret', 'sk-live-ABCDEFGH12345678')
  assert.equal(openSecret(key, 'zhihu.access_secret', sealed), 'sk-live-ABCDEFGH12345678')
  assert.ok(!sealed.includes('sk-live'))
})

test('同一明文每次加密结果不同（随机 IV）', () => {
  assert.notEqual(sealSecret(key, 'llm.api_key', 'same'), sealSecret(key, 'llm.api_key', 'same'))
})

test('错误主密钥无法解密', () => {
  const sealed = sealSecret(key, 'llm.api_key', 'value')
  assert.throws(() => openSecret(randomBytes(32), 'llm.api_key', sealed))
})

test('密文被篡改时解密失败', () => {
  const sealed = sealSecret(key, 'llm.api_key', 'value')
  const [v, iv, tag, body] = sealed.split('.')
  const flipped = Buffer.from(body, 'base64url')
  flipped[0] ^= 0x01
  assert.throws(() => openSecret(key, 'llm.api_key', [v, iv, tag, flipped.toString('base64url')].join('.')))
})

test('密文挪到另一个槽位时解密失败（AAD 绑定）', () => {
  const sealed = sealSecret(key, 'zhihu.access_secret', 'value')
  assert.throws(() => openSecret(key, 'llm.api_key', sealed))
})

test('格式错误或版本不识别时明确报错', () => {
  assert.throws(() => openSecret(key, 'x', 'not-a-sealed-value'), { code: 'SECRET_CORRUPT' })
  assert.throws(() => openSecret(key, 'x', 'v9.a.b.c'), { code: 'SECRET_CORRUPT' })
})

test('主密钥必须是 64 位十六进制', () => {
  assert.equal(parseMasterKey('ab'.repeat(32)).length, 32)
  assert.throws(() => parseMasterKey('short'), { code: 'SECRET_KEY_INVALID' })
  assert.throws(() => parseMasterKey('zz'.repeat(32)), { code: 'SECRET_KEY_INVALID' })
  assert.throws(() => parseMasterKey(undefined), { code: 'SECRET_KEY_INVALID' })
})
