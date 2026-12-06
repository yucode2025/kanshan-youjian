// 游客记录清理 CLI。默认只预览；加 --apply 才真正删除。
//   npm run guests:cleanup             预览：会清理多少条游客记录与过期会话
//   npm run guests:cleanup -- --apply  执行删除（规则与每日定时任务相同）
// 环境变量来源与 npm start 一致（node --env-file-if-exists=.env）。会像服务启动时一样执行幂等迁移。
import { cleanupGuests } from './guest-cleanup.js'
import { openDatabase } from './db.js'

const apply = process.argv.includes('--apply')
const dbPath = process.env.DB_PATH?.trim() || './data/kanshan.sqlite'
const db = openDatabase(dbPath)
try {
  const result = cleanupGuests(db, { dryRun: !apply })
  const what = `游客记录 ${result.guests} 条（含表态 ${result.stances} 条、追问 ${result.messages} 条），过期会话 ${result.expiredSessions} 条`
  console.log(result.guests || result.expiredSessions
    ? apply ? `已清理：${what}。` : `待清理：${what}。此为预览，加 --apply 执行删除。`
    : '没有可清理的游客记录或过期会话。')
  if (result.oldestCreatedAt) console.log(`最早一条游客记录创建于 ${result.oldestCreatedAt}`)
} finally {
  db.close()
}
