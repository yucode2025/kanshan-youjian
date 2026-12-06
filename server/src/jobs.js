import { randomUUID } from 'node:crypto'
import { localDay } from './daily-topics.js'
import { timeOfDay } from './operations-settings.js'

export function localClock(date, zone) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(date)
  const fields = Object.fromEntries(parts.map(p => [p.type, p.value]))
  return { day: `${fields.year}-${fields.month}-${fields.day}`, time: `${fields.hour}:${fields.minute}` }
}

/** DB 租约防重入；成功记录日期，失败保留重试机会，重启后仍可补跑当天任务。 */
export function createJobs({ db, refresh, daily = {}, cleanup, log, clock = () => new Date() }) {
  const activeDaily = () => {
    const state = (typeof daily === 'function' ? daily() : daily) ?? {}
    const windows = [...new Set((state.at ?? '08:00').split(',').map(value => timeOfDay.parse(value.trim())))].sort()
    if (windows.length > 3) throw new Error('DAILY_TOPICS_AT 每天最多配置 3 个选题时段')
    const scheduleMode = state.scheduleMode === 'interval' ? 'interval' : 'fixed'
    const intervalMinutes = state.intervalMinutes ?? 60
    if (scheduleMode === 'interval' && (!Number.isInteger(intervalMinutes) || intervalMinutes < 5 || intervalMinutes > 1440)) throw new Error('运行间隔必须为 5–1440 分钟的整数')
    return { ...state, at: windows[0], windows, scheduleMode, intervalMinutes }
  }
  const cleanupAt = cleanup?.enabled ? timeOfDay.parse(cleanup.at ?? '04:30') : null
  let pending, timer, stopped = false
  const run = async () => {
    const date = clock(), iso = date.toISOString()
    const day = localDay(date)
    // 游客清理：每天一次，与每日选题互不影响；失败只记录，当天可由后续 tick 重试。
    if (cleanupAt && localClock(date, 'Asia/Shanghai').time >= cleanupAt) {
      db.prepare("INSERT OR IGNORE INTO scheduled_jobs(id) VALUES('guest-cleanup')").run()
      const lease = db.prepare(`UPDATE scheduled_jobs SET lease_until=?,updated_at=? WHERE id='guest-cleanup'
        AND (completed_day IS NULL OR completed_day<>?) AND (lease_until IS NULL OR lease_until<=?)`)
        .run(new Date(date.getTime() + 600000).toISOString(), iso, day, iso)
      if (lease.changes) {
        try {
          const result = await cleanup.run({ date })
          db.prepare("UPDATE scheduled_jobs SET completed_day=?,lease_until=NULL,last_error=NULL,updated_at=? WHERE id='guest-cleanup'").run(day, iso)
          log?.info({ code: 'GUEST_CLEANUP_DONE', guests: result.guests, expiredSessions: result.expiredSessions }, 'Stale guest records cleaned')
        } catch (error) {
          db.prepare("UPDATE scheduled_jobs SET lease_until=NULL,last_error=?,updated_at=? WHERE id='guest-cleanup'")
            .run(/^[A-Z_]{1,80}$/.test(error.code ?? '') ? error.code : 'GUEST_CLEANUP_FAILED', iso)
          log?.warn({ code: 'GUEST_CLEANUP_FAILED' }, 'Guest cleanup failed, will retry today')
        }
      }
    }
    const currentDaily = activeDaily()
    const { at, windows, scheduleMode, intervalMinutes } = currentDaily
    if (!currentDaily.enabled || !currentDaily.storageAuthorized || currentDaily.zhihuConfigured === false) return
    const localTime = localClock(date, 'Asia/Shanghai').time
    const interval = scheduleMode === 'interval'
    const due = interval ? localTime : windows.findLast(time => localTime >= time)
    if (!due) return
    const slot = `${day}T${due}`, leaseToken = randomUUID()
    db.prepare("INSERT OR IGNORE INTO scheduled_jobs(id) VALUES('daily-topics')").run()
    const leaseArgs = [new Date(date.getTime() + 1800000).toISOString(), leaseToken, slot, iso, iso]
    const claim = `UPDATE scheduled_jobs SET lease_until=?,lease_token=?,attempt_slot=?,updated_at=? WHERE id='daily-topics'
      AND (lease_until IS NULL OR lease_until<=?)`
    // updated_at is the persisted start time, not a timer in this Node process.
    const lease = interval
      ? db.prepare(`${claim} AND (updated_at IS NULL OR updated_at<=?) AND (next_attempt IS NULL OR next_attempt<=?)`)
        .run(...leaseArgs, new Date(date.getTime() - intervalMinutes * 60000).toISOString(), iso)
      : db.prepare(`${claim} AND (completed_day IS NULL OR completed_day<? OR (completed_day=? AND COALESCE(completed_slot,?)<?))
          AND (attempt_slot IS NULL OR attempt_slot<>? OR next_attempt IS NULL OR next_attempt<=?)`)
        .run(...leaseArgs, day, day, `${day}T${at}`, slot, slot, iso)
    if (!lease.changes) return
    try {
      const count = currentDaily.count ?? 3
      const result = await refresh({ date, count, category: currentDaily.category ?? '社会观察', storageAuthorized: true, scheduledSlot: slot })
      const complete = result.complete ?? (result.created.length + result.skipped.length >= count)
      if (complete) db.prepare("UPDATE scheduled_jobs SET completed_day=?,completed_slot=?,lease_until=NULL,lease_token=NULL,next_attempt=NULL,last_error=NULL,updated_at=? WHERE id='daily-topics' AND lease_token=?")
        .run(day, slot, iso, leaseToken)
      else db.prepare("UPDATE scheduled_jobs SET lease_until=NULL,lease_token=NULL,next_attempt=?,last_error='INCOMPLETE_GENERATION',updated_at=? WHERE id='daily-topics' AND lease_token=?")
        .run(new Date(date.getTime() + 900000).toISOString(), iso, leaseToken)
    } catch (error) {
      db.prepare("UPDATE scheduled_jobs SET lease_until=NULL,lease_token=NULL,next_attempt=?,last_error=?,updated_at=? WHERE id='daily-topics' AND lease_token=?")
        .run(new Date(date.getTime() + 900000).toISOString(), /^[A-Z_]{1,80}$/.test(error.code ?? '') ? error.code : 'REFRESH_FAILED', iso, leaseToken)
      log?.warn({ code: 'DAILY_REFRESH_FAILED' }, 'Daily topic refresh will retry')
    }
  }
  const tick = () => {
    if (stopped) return Promise.resolve()
    if (!pending) pending = run().finally(() => { pending = null })
    return pending
  }
  return {
    tick,
    start() {
      if (timer || stopped) return
      const runSafely = () => { void tick().catch(() => log?.error({ code: 'BACKGROUND_JOB_FAILED' }, 'Background job failed')) }
      timer = setInterval(runSafely, 60000)
      timer.unref()
      runSafely()
    },
    async stop() { stopped = true; clearInterval(timer); await pending },
    get running() { return Boolean(timer) && !stopped },
    status() {
      const { enabled, storageAuthorized, at, windows, scheduleMode, intervalMinutes, zhihuConfigured } = activeDaily()
      const row = db.prepare("SELECT completed_day,completed_slot,attempt_slot,next_attempt,last_error,updated_at,lease_until FROM scheduled_jobs WHERE id='daily-topics'").get()
      const current = clock().getTime()
      const dailyBusy = Date.parse(row?.lease_until) > current
      const lastRun = row ? { completed_day: row.completed_day, completed_slot: row.completed_slot, attempt_slot: row.attempt_slot, next_attempt: row.next_attempt, last_error: row.last_error, updated_at: row.updated_at } : null
      const nextIntervalAt = scheduleMode === 'interval' && enabled && storageAuthorized && zhihuConfigured !== false && !dailyBusy
        ? new Date(Math.max(current, Date.parse(row?.updated_at) + intervalMinutes * 60000 || 0, Date.parse(row?.next_attempt) || 0)).toISOString() : null
      return {
        dailyEnabled: Boolean(enabled), storageAuthorized: Boolean(storageAuthorized), at, windows, scheduleMode, intervalMinutes, dailyBusy, nextIntervalAt,
        timeZone: 'Asia/Shanghai', lastRun,
        guestCleanup: { enabled: Boolean(cleanupAt), at: cleanupAt, graceDays: cleanup?.graceDays ?? null, lastRun: db.prepare("SELECT completed_day,last_error,updated_at FROM scheduled_jobs WHERE id='guest-cleanup'").get() ?? null },
      }
    },
  }
}
