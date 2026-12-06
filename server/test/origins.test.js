import test from 'node:test'
import assert from 'node:assert/strict'
import { createApp } from '../src/app.js'
import { validateConfig } from '../src/config-check.js'
import { parseOrigins } from '../src/lib/origins.js'

test('parseOrigins 去除逗号空格与尾斜杠并去重', () => {
  const { origins, invalid } = parseOrigins(' https://a.example/ , https://B.example , https://a.example ')
  assert.deepEqual(origins, ['https://a.example', 'https://b.example'])
  assert.deepEqual(invalid, [])
})

test('parseOrigins 跳过非法项与非 http(s) 协议', () => {
  const { origins, invalid } = parseOrigins('not-a-url, ftp://files.example, http://ok.example')
  assert.deepEqual(origins, ['http://ok.example'])
  assert.deepEqual(invalid, ['not-a-url', 'ftp://files.example'])
})

test('逗号后带空格的第二个域名同样完成跨域握手', async t => {
  const app = await createApp({ dbPath: ':memory:', rateLimit: 1000, origins: 'http://a.example, http://b.example' })
  t.after(() => app.close())
  for (const origin of ['http://a.example', 'http://b.example']) {
    const response = await app.inject({ method: 'GET', url: '/api/meta', headers: { origin } })
    assert.equal(response.headers['access-control-allow-origin'], origin)
  }
})

test('生产模式非法 CORS 项产生配置违规', () => {
  const violations = validateConfig({
    NODE_ENV: 'production',
    CORS_ORIGINS: 'https://ok.example, not-a-url',
    DB_PATH: '/var/lib/kanshan/kanshan.sqlite',
  })
  assert.deepEqual(violations.filter(v => v.field === 'CORS_ORIGINS').map(v => v.code), ['CORS_PRODUCTION'])
})