import test from 'node:test'
import assert from 'node:assert/strict'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { validateConfig } from '../src/config-check.js'

const fields = (violations, field) => violations.filter(v => v.field === field).map(v => v.code)
const PRODUCTION_OK = {
  NODE_ENV: 'production',
  CORS_ORIGINS: 'https://example.com',
  DB_PATH: '/var/lib/kanshan/kanshan.sqlite',
}

test('NODE_ENV 缺失时非生产模式不产生违规', () => {
  assert.deepEqual(validateConfig({}), [])
})

test('NODE_ENV 三个合法取值均不产生违规', () => {
  assert.deepEqual(fields(validateConfig({ NODE_ENV: 'development' }), 'NODE_ENV'), [])
  assert.deepEqual(fields(validateConfig({ NODE_ENV: 'test' }), 'NODE_ENV'), [])
  assert.deepEqual(fields(validateConfig(PRODUCTION_OK), 'NODE_ENV'), [])
})

test('NODE_ENV 非法取值产生 CONFIG_FORMAT 违规', () => {
  assert.deepEqual(fields(validateConfig({ NODE_ENV: 'prod' }), 'NODE_ENV'), ['CONFIG_FORMAT'])
})

test('生产模式缺少 CORS_ORIGINS 产生 CONFIG_REQUIRED 违规', () => {
  const violations = validateConfig({ NODE_ENV: 'production', DB_PATH: '/var/lib/kanshan/kanshan.sqlite' })
  assert.deepEqual(fields(violations, 'CORS_ORIGINS'), ['CONFIG_REQUIRED'])
})

test('生产模式 DB_PATH 位于临时目录产生 DB_PATH_PERSISTENT 违规', () => {
  const violations = validateConfig({ ...PRODUCTION_OK, DB_PATH: join(tmpdir(), 'kanshan.sqlite') })
  assert.deepEqual(fields(violations, 'DB_PATH'), ['DB_PATH_PERSISTENT'])
})

test('生产模式完整配置无违规', () => {
  assert.deepEqual(validateConfig(PRODUCTION_OK), [])
})