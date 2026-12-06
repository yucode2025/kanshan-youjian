import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase } from '../src/db.js'

const LEGACY_ADMINS = `CREATE TABLE admins (
  id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'editor' CHECK(role IN ('admin','editor','viewer')),
  disabled INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL, last_login_at TEXT
)`

// node:test 的 after 钩子按注册顺序执行：必须先注册 close，再注册目录清理，
// 否则 Windows 下 WAL 文件仍被占用，rmSync 会抛 EPERM。
function makeTemp() {
  const dir = mkdtempSync(join(tmpdir(), 'kanshan-migration-'))
  return { dir, path: join(dir, 'kanshan.sqlite') }
}
function track(t, db) {
  t.after(() => db.close())
  return db
}
function cleanup(t, dir) {
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }))
}

test('openDatabase 对同一数据文件幂等', t => {
  const { dir, path } = makeTemp()
  openDatabase(path).close()
  const db = track(t, openDatabase(path))
  cleanup(t, dir)
  assert.ok(db.prepare('SELECT 1 AS n').get().n)
})

test('迁移后 admins 具备锁定列且存在 auth_audit 表与索引', t => {
  const { dir, path } = makeTemp()
  const db = track(t, openDatabase(path))
  cleanup(t, dir)
  const columns = db.prepare('PRAGMA table_info(admins)').all().map(c => c.name)
  assert.ok(columns.includes('failed_attempts'))
  assert.ok(columns.includes('locked_until'))
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(r => r.name)
  assert.ok(tables.includes('auth_audit'))
  const indexes = db.prepare("SELECT name FROM sqlite_master WHERE type='index'").all().map(r => r.name)
  assert.ok(indexes.includes('auth_audit_created'))
  assert.ok(indexes.includes('auth_audit_subject'))
})

test('旧库迁移保留既有管理员行并补齐默认值', t => {
  const { dir, path } = makeTemp()
  const legacy = new DatabaseSync(path)
  legacy.exec(LEGACY_ADMINS)
  legacy.prepare('INSERT INTO admins(id,username,password_hash,role,created_at) VALUES(?,?,?,?,?)')
    .run('legacy-1', 'legacy', 'salt:hash', 'admin', '2026-01-01T00:00:00.000Z')
  legacy.close()

  const db = track(t, openDatabase(path))
  cleanup(t, dir)
  const row = db.prepare('SELECT * FROM admins WHERE id=?').get('legacy-1')
  assert.equal(row.username, 'legacy')
  assert.equal(row.failed_attempts, 0)
  assert.equal(row.locked_until, null)
})

test('旧 SQL 在迁移后仍可执行', t => {
  const { dir, path } = makeTemp()
  const db = track(t, openDatabase(path))
  cleanup(t, dir)
  assert.doesNotThrow(() => db.prepare('SELECT * FROM admins').all())
})