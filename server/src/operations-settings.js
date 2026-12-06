import { z } from 'zod'
import { INTERESTS } from './model.js'

/** 任务时段：HH:mm，24 小时制。每日选题与游客清理共用。 */
export const timeOfDay = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/)
export const scheduleTimes = z.string().max(64)
  .transform(value => [...new Set(value.split(',').map(time => time.trim()))])
  .pipe(z.array(timeOfDay).min(1).max(3))
  .transform(times => times.sort().join(','))

export const operationsSchema = z.object({
  storageAuthorized: z.boolean(), reviewSharingAuthorized: z.boolean(), reviewEnabled: z.boolean(),
  enabled: z.boolean(), autoPublish: z.boolean(), at: scheduleTimes.default('08:00'),
  scheduleMode: z.enum(['fixed', 'interval']).default('fixed'),
  intervalMinutes: z.number().int().min(5).max(1440).default(60),
  count: z.coerce.number().int().min(1).max(3), category: z.enum(INTERESTS),
}).strict()

const stopped = Object.freeze({ storageAuthorized: false, reviewSharingAuthorized: false, reviewEnabled: false,
  enabled: false, autoPublish: false, at: '08:00', scheduleMode: 'fixed', intervalMinutes: 60, count: 3, category: '社会观察' })

export function createOperationsSettings({ runtime, defaultStorage, daily: dailyOverrides = {} }) {
  return () => {
    const saved = runtime.getOperations()
    if (saved !== null) {
      try {
        const result = operationsSchema.safeParse(JSON.parse(saved))
        if (result.success) return { source: 'admin', settings: result.data }
      } catch { /* A malformed record cannot restore real external traffic through env defaults. */ }
      return { source: 'admin', settings: stopped }
    }
    const reviewEnabled = runtime.get('REVIEW_LLM_ENABLED') === '1'
    const inputs = {
      enabled: runtime.get('DAILY_TOPICS_ENABLED') === '1', storageAuthorized: defaultStorage,
      autoPublish: runtime.get('DAILY_TOPICS_AUTO_PUBLISH') === '1', at: runtime.get('DAILY_TOPICS_AT') ?? '08:00',
      count: runtime.get('DAILY_TOPICS_COUNT') ?? 3, category: runtime.get('DAILY_TOPICS_CATEGORY') ?? '社会观察',
      reviewEnabled, reviewSharingAuthorized: reviewEnabled, ...dailyOverrides,
    }
    const result = operationsSchema.safeParse(inputs)
    return { source: 'env', settings: result.success ? result.data : stopped }
  }
}

// Only generated synthetic sample data. Connectivity can be checked before granting disclosure consent.
export const reviewCheckTopic = Object.freeze({
  title: '如何组织一场读书会？', category: '文化历史',
  hook: '两位模拟答主介绍了不同做法。', intro: '这是两条虚构的联调样例，不用于发布。',
  stances: [
    { label: '先读后聊', claim: '可以提前统一读一章。', evidence: '样例 A 提到他们先读同一章。', share: 50,
      sources: [{ id: 'fixture-a', excerpt: '我们提前读同一章，到场后讨论各自标注的段落。' }] },
    { label: '现场共读', claim: '也可以到场再一起读。', evidence: '样例 B 提到留出现场阅读时间。', share: 50,
      sources: [{ id: 'fixture-b', excerpt: '我们到场后先安静阅读十五分钟，再谈每人印象最深的一句。' }] },
  ],
})
