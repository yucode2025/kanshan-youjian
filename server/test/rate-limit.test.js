import test from 'node:test'
import assert from 'node:assert/strict'
import { createApp } from '../src/app.js'
import { validateConfig } from '../src/config-check.js'

const TOKEN_A = 'a'.repeat(43)
const TOKEN_B = 'b'.repeat(43)

async function setup(t) {
  const app = await createApp({ dbPath: ':memory:', rateLimit: 3 })
  t.after(() => app.close())
  return app
}

const call = (app, headers, extra = {}) => app.inject({ url: '/api/meta', headers, ...extra })

test('同一 IP 下不同凭据独立计桶', async t => {
  const app = await setup(t)
  for (let i = 0; i < 3; i += 1) assert.equal((await call(app, { authorization: `Bearer ${TOKEN_A}` })).statusCode, 200)
  const other = await call(app, { authorization: `Bearer ${TOKEN_B}` })
  assert.equal(other.statusCode, 200)
})

test('同一凭据共享桶并在超额后返回 429', async t => {
  const app = await setup(t)
  for (let i = 0; i < 3; i += 1) assert.equal((await call(app, { authorization: `Bearer ${TOKEN_A}` })).statusCode, 200)
  assert.equal((await call(app, { authorization: `Bearer ${TOKEN_A}` })).statusCode, 429)
})

test('非受信对端自带的 X-Forwarded-For 不改变分桶', async t => {
  const app = await setup(t)
  for (let i = 0; i < 3; i += 1) {
    const response = await call(app, { 'x-forwarded-for': `198.51.100.${i + 1}` }, { remoteAddress: '203.0.113.9' })
    assert.equal(response.statusCode, 200)
  }
  const exceeded = await call(app, { 'x-forwarded-for': '198.51.100.99' }, { remoteAddress: '203.0.113.9' })
  assert.equal(exceeded.statusCode, 429)
})

test('生产模式禁止无条件信任代理', () => {
  const violations = validateConfig({
    NODE_ENV: 'production',
    CORS_ORIGINS: 'https://example.com',
    DB_PATH: '/var/lib/kanshan/kanshan.sqlite',
    TRUST_PROXY: 'true',
  })
  assert.deepEqual(violations.filter(v => v.field === 'TRUST_PROXY').map(v => v.code), ['CONFIG_FORMAT'])
  assert.deepEqual(validateConfig({
    NODE_ENV: 'production',
    CORS_ORIGINS: 'https://example.com',
    DB_PATH: '/var/lib/kanshan/kanshan.sqlite',
    TRUST_PROXY: '127.0.0.1,::1',
  }), [])
})