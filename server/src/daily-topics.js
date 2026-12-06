import { createHash } from 'node:crypto'
import { z } from 'zod'
import { exploreWithZhihu, INTERESTS, topicSchema } from './model.js'
import { transaction } from './db.js'
import { automaticHoldReason, topicContentHash } from './auto-publication.js'

const dayFormatter = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' })
export const localDay = (date = new Date()) => dayFormatter.format(date)

/** 热榜只生成待审草稿；重复运行保留已有草稿、已发布和已屏蔽的话题。 */
export async function refreshDailyTopics({ db, zhihu, generate = exploreWithZhihu, enqueueReview, scheduledSlot, autoPublish = false, shouldContinue = () => true, count = 3, category = '社会观察', storageAuthorized = false, date = new Date() }) {
  z.object({ count: z.number().int().min(1).max(3), category: z.enum(INTERESTS), storageAuthorized: z.literal(true) }).parse({ count, category, storageAuthorized })
  const day = localDay(date)
  const { Items } = await zhihu.hot(Math.min(count * 3, 30))
  const result = { date: day, created: [], skipped: [], errors: [] }
  const seen = new Set()
  let accepted = 0, earlier = 0
  const assertActive = () => {
    if (!shouldContinue()) throw Object.assign(new Error('定时选题设置已更新，本批停止'), { statusCode: 409, code: 'TOPIC_AUTOMATION_PAUSED' })
  }
  assertActive()
  for (const item of Items) {
    if (accepted >= count) break
    assertActive()
    const title = typeof item.Title === 'string' ? item.Title.trim() : ''
    if (!title || title.length > 200 || seen.has(title)) continue
    seen.add(title)
    const id = `daily-${day}-${createHash('sha256').update(title).digest('hex').slice(0, 12)}`
    const existing = db.prepare('SELECT t.status, c.slot FROM topics t LEFT JOIN daily_topic_candidates c ON c.topic_id=t.id WHERE t.id=?').get(id)
    if (existing) {
      result.skipped.push({ id, title, status: existing.status })
      if (!scheduledSlot || existing.slot === scheduledSlot) accepted++
      else earlier++
      continue
    }
    try {
      const derived = await generate({ question: title, zhihu })
      assertActive()
      const topic = topicSchema.parse({
        id, title, category, heat: '热议话题', hook: derived.hook, intro: derived.intro,
        answerCount: derived.sources.length, stances: derived.stances, suggestions: derived.suggestions,
      })
      const inserted = transaction(db, () => {
        const body = JSON.stringify(topic)
        const { changes } = db.prepare("INSERT OR IGNORE INTO topics(id,body,status,provenance,updated_at,owner_id,expires_at) VALUES(?,?,'draft','zhihu',?,NULL,NULL)")
          .run(id, body, date.toISOString())
        if (!changes) return null
        const review = enqueueReview?.(id, { withinTransaction: true })
        if (scheduledSlot) {
          const reason = autoPublish ? (automaticHoldReason(body) || (!review && 'AUTOMATION_NOT_READY') || null) : null
          const state = autoPublish ? (reason ? 'held' : 'waiting') : 'manual'
          db.prepare('INSERT INTO daily_topic_candidates(topic_id,slot,content_hash,status,reason) VALUES(?,?,?,?,?)')
            .run(id, scheduledSlot, topicContentHash(body, 'zhihu'), state, reason)
        }
        return { id, title, status: 'draft', ...(review && { reviewStatus: review.status }) }
      })
      if (inserted) { result.created.push(inserted); accepted++ }
      else result.skipped.push({ id, title, status: db.prepare('SELECT status FROM topics WHERE id=?').get(id).status })
    } catch (error) {
      if (error.code === 'TOPIC_AUTOMATION_PAUSED') throw error
      result.errors.push({ title, code: error.code ?? 'GENERATION_FAILED', message: '该话题生成或校验失败，请重试或选择其他话题' })
    }
  }
  // If all usable titles were handled earlier, there is nothing to regenerate in this window.
  if (scheduledSlot) result.complete = accepted >= count || (!result.errors.length && accepted + earlier >= count)
  return result
}
