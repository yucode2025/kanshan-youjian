import test from 'node:test'
import assert from 'node:assert/strict'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createApp } from '../src/app.js'

async function setup(t, options = {}) {
  const app = await createApp({ dbPath: ':memory:', rateLimit: 1000, ...options })
  t.after(() => app.close())
  return app
}

test('/admin 返回后台页面 HTML', async t => {
  const app = await setup(t)
  const response = await app.inject('/admin')
  assert.equal(response.statusCode, 200)
  assert.match(response.headers['content-type'], /text\/html/)
  assert.match(response.body, /<html/i)
})

test('后台资产缺失时返回 503 与 ADMIN_PAGE_MISSING', async t => {
  const app = await setup(t, { adminHtmlPath: join(tmpdir(), 'kanshan-missing-admin.html') })
  const page = await app.inject('/admin')
  assert.equal(page.statusCode, 503)
  assert.equal(page.json().error.code, 'ADMIN_PAGE_MISSING')
  const asset = await app.inject('/admin.js')
  assert.equal(asset.statusCode, 503)
  assert.equal(asset.json().error.code, 'ADMIN_PAGE_MISSING')
})

test('非生产环境的 CSP 不含 upgrade-insecure-requests', async t => {
  const app = await setup(t)
  const response = await app.inject('/admin')
  const csp = String(response.headers['content-security-policy'] ?? '')
  assert.equal(csp.includes('upgrade-insecure-requests'), false)
})

test('/admin.js 与 /admin.css 可访问且类型正确', async t => {
  const app = await setup(t)
  const js = await app.inject('/admin.js')
  assert.equal(js.statusCode, 200)
  assert.match(js.headers['content-type'], /javascript/)
  const css = await app.inject('/admin.css')
  assert.equal(css.statusCode, 200)
  assert.match(css.headers['content-type'], /text\/css/)
})