import { openDatabase } from './db.js'
import { createZhihuClient } from './zhihu.js'
import { refreshDailyTopics } from './daily-topics.js'
import { exploreQuestion } from './model.js'
import { createRuntimeConfig } from './lib/runtime-config.js'
import { createTopicReviews } from './topic-reviews.js'
import { createOperationsSettings } from './operations-settings.js'

const args = process.argv.slice(2)
if (args.includes('--help')) {
  console.log('npm run topics:refresh -- --storage-authorized [--category=社会观察] [--count=3]\n仅在已获知乎内容存储授权后使用；生成草稿后进入 /admin 审核发布。')
} else if (!args.includes('--storage-authorized')) {
  console.error('须先确认知乎内容存储授权，再传入 --storage-authorized；未调用上游或写入数据。')
  process.exitCode = 1
} else {
  const db = openDatabase(process.env.DB_PATH ?? './data/kanshan.sqlite')
  try {
    const option = name => args.find(v => v.startsWith(`--${name}=`))?.slice(name.length + 3)
    const runtime = createRuntimeConfig({ db })
    const operations = createOperationsSettings({ runtime, defaultStorage: true })
    const revision = runtime.operationsRevision()
    const allowed = () => revision === runtime.operationsRevision() && operations().settings.storageAuthorized
    if (!allowed()) throw Object.assign(new Error('后台已关闭知乎内容存储授权；未调用上游。'), { statusCode: 409 })
    const reviews = createTopicReviews({ db, runtime, enabled: () => {
      const current = operations().settings
      return current.reviewEnabled && current.reviewSharingAuthorized
    }, production: process.env.NODE_ENV === 'production' })
    const result = await refreshDailyTopics({
      enqueueReview: reviews.enqueue, shouldContinue: allowed,
      db, zhihu: createZhihuClient(runtime.get('ZHIHU_ACCESS_SECRET')), storageAuthorized: true,
      generate: args => exploreQuestion({ ...args, config: { modelUrl: runtime.get('LLM_BASE_URL'), modelKey: runtime.get('LLM_API_KEY'), modelName: runtime.get('LLM_MODEL') } }),
      category: option('category') ?? '社会观察', count: Number(option('count') ?? 3),
    })
    console.log(JSON.stringify(result, null, 2))
    if (result.created.length + result.skipped.length < Number(option('count') ?? 3)) process.exitCode = 1
  } catch (error) {
    console.error(error.statusCode ? error.message : '生成失败，请检查参数、知乎凭证与模型输出。')
    process.exitCode = 1
  } finally { db.close() }
}
