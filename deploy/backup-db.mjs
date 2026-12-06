import { DatabaseSync } from 'node:sqlite'
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'

const [source, destination] = process.argv.slice(2)
if (!source || !destination || source === ':memory:') throw Error('Usage: node backup-db.mjs <source.sqlite> <destination.sqlite>')
const target = resolve(destination)
if (target === resolve(source)) throw Error('Backup destination must differ from the source database')
mkdirSync(dirname(target), { recursive: true, mode: 0o700 })
const lock = resolve(`${target}.lock`)
try { writeFileSync(lock, String(process.pid), { flag: 'wx', mode: 0o600 }) }
catch { throw Error(`Backup target is already being prepared: ${target}`) }
const db = new DatabaseSync(resolve(source), { readOnly: true })
try {
  db.exec('PRAGMA busy_timeout=5000')
  db.prepare('VACUUM INTO ?').run(target)
} finally { db.close() }
const backup = new DatabaseSync(target, { readOnly: true })
try {
  const integrity = backup.prepare('PRAGMA quick_check').get()
  if (Object.values(integrity)[0] !== 'ok') throw Error('SQLite backup failed integrity check')
} finally { backup.close() }
chmodSync(target, 0o600)
console.log(`SQLite backup verified: ${target}`)
