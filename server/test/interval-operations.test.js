import assert from 'node:assert/strict'
import test from 'node:test'
import { openDatabase } from '../src/db.js'
import { createJobs } from '../src/jobs.js'
import { operationsSchema } from '../src/operations-settings.js'

const defaults = { enabled: true, storageAuthorized: true, reviewSharingAuthorized: false, reviewEnabled: false, autoPublish: false,
  at: '08:00,18:00', category: '社会观察', count: 1 }
const base = new Date('2026-11-29T15:50:00.000Z').getTime()

test('old saved configs default to fixed; interval accepts only 5–1440 whole minutes', () => {
  assert.equal(operationsSchema.parse(defaults).scheduleMode, 'fixed')
  for (const bad of [0, 4, 5.5, 1441, '10', null]) {
    assert.equal(operationsSchema.safeParse({ ...defaults, scheduleMode: 'interval', intervalMinutes: bad }).success, false)
  }
  assert.equal(operationsSchema.parse({ ...defaults, scheduleMode: 'interval', intervalMinutes: 5 }).intervalMinutes, 5)
  assert.equal(operationsSchema.parse({ ...defaults, scheduleMode: 'interval', intervalMinutes: 1440 }).intervalMinutes, 1440)
})

test('interval cadence persists over midnight and restart and does not replay missed jobs', async () => {
  const db = openDatabase(':memory:')
  const attempted = []
  let minute = 0
  const config = { db, daily: { ...defaults, scheduleMode: 'interval', intervalMinutes: 15 },
    clock: () => new Date(base + minute * 60000), refresh: ({ scheduledSlot }) => { attempted.push(scheduledSlot); return { complete: true } } }
  let worker = createJobs(config)
  try {
    await worker.tick()
    assert.equal(worker.status().nextIntervalAt, '2026-11-29T16:05:00.000Z')
    minute = 14
    await worker.tick()
    assert.equal(attempted.length, 1)
    await worker.stop()
    worker = createJobs(config)
    minute = 15 // after Beijing midnight, exactly 15 minutes later
    await Promise.all([worker.tick(), worker.tick()])
    assert.deepEqual(attempted, ['2026-11-29T23:50', '2026-11-30T00:05'])
    minute = 120
    await worker.tick(); await worker.tick()
    assert.deepEqual(attempted, ['2026-11-29T23:50', '2026-11-30T00:05', '2026-11-30T01:50'])
  } finally { await worker.stop(); db.close() }
})

test('interval mode respects the shared lease, failure backoff and pause', async () => {
  const db = openDatabase(':memory:')
  let minute = 0, runs = 0, enabled = true, finish
  const waiting = new Promise(resolve => { finish = resolve })
  const config = { db, daily: () => ({ ...defaults, enabled, scheduleMode: 'interval', intervalMinutes: 5 }),
    clock: () => new Date(base + minute * 60000), refresh: () => ++runs === 1 ? waiting : { complete: true } }
  const worker = createJobs(config), another = createJobs(config)
  const started = worker.tick()
  try {
    assert.equal(worker.status().dailyBusy, true)
    assert.equal(worker.status().nextIntervalAt, null)
    minute = 6
    await another.tick()
    assert.equal(runs, 1)
    finish({ complete: false }); await started
    assert.equal(worker.status().nextIntervalAt, '2026-11-29T16:05:00.000Z')
    minute = 14; await another.tick(); assert.equal(runs, 1)
    enabled = false
    minute = 40; await worker.tick(); assert.equal(runs, 1)
    assert.equal(worker.status().nextIntervalAt, null)
    enabled = true
    await another.tick(); assert.equal(runs, 2)
  } finally { finish({ complete: false }); await Promise.all([worker.stop(), another.stop()]); db.close() }
})
