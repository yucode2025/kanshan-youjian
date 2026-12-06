// 部署自检 CLI（spec 5.3/5.7）：配置完整性、白名单收敛、密钥越界扫描，可选真实上游联调。
// 只读：不写库，以后台加密配置优先、环境变量兜底（与线上的取值顺序一致）。
//   --with-upstream    2 次知乎请求（热榜 limit=10、搜索 1 次）+ 最多 2 次模型连通请求（临时故障重试一次）
//   --with-generation  在上一项基础上追加端到端生成：1 次观点光谱 + 1 次带引用的追问（未配置模型时走知乎直答）
// 环境变量来源与 npm start 完全一致（node --env-file-if-exists=.env）。

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, extname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DatabaseSync } from 'node:sqlite'
import { validateConfig } from './config-check.js'
import { createRuntimeConfig } from './lib/runtime-config.js'
import { createLiveZhihuClient } from './zhihu.js'
import { exploreQuestion } from './model.js'
import { createChatRouter } from './chat-router.js'
import { runUpstreamChecks } from './upstream-check.js'

const serverRoot = join(dirname(fileURLToPath(import.meta.url)), '..')
const webRoot = join(serverRoot, '..', 'web')
// --with-generation 隐含 --with-upstream：端到端生成必须先能连通上游。
const withUpstream = process.argv.includes('--with-upstream') || process.argv.includes('--with-generation')
const withGeneration = process.argv.includes('--with-generation')

let failed = 0
const report = (status, code, detail, fix) => {
  if (status === 'FAIL') failed++
  console.log(`${status} ${code} ${detail}${status === 'FAIL' && fix ? `（修复：${fix}）` : ''}`)
}

/* ---- 后台保存的配置：以只读方式打开数据库读取，打不开时回落到环境变量 ---- */
let runtime = null, runtimeNote = ''
try {
  const dbPath = process.env.DB_PATH?.trim()
  if (dbPath && dbPath !== ':memory:' && existsSync(dbPath)) {
    runtime = createRuntimeConfig({ db: new DatabaseSync(dbPath, { readOnly: true }), env: process.env })
  }
} catch (error) {
  runtime = null
  runtimeNote = `无法读取数据库中的后台配置（${error.code ?? 'UNKNOWN'}），本次只按环境变量判断`
}
const setting = name => (runtime ? runtime.get(name) : process.env[name]?.trim() || null)

/* ---- 0. NODE_ENV_PRODUCTION：生产强校验只在 production 模式生效，必须显式声明 ---- */
if (process.env.NODE_ENV === 'production') {
  report('PASS', 'NODE_ENV_PRODUCTION', 'NODE_ENV=production，生产强校验已生效')
} else {
  report('FAIL', 'NODE_ENV_PRODUCTION', `NODE_ENV=${process.env.NODE_ENV ?? '未设置'}，CORS 收敛 / DB 持久化 / HTTPS 强制等生产规则不会生效`, '在 /etc/kanshan/kanshan.env 或 deploy/kanshan.service 中设置 NODE_ENV=production')
}

/* ---- 1. 配置规则检查：复用 config-check 的生产规则集，按检查项分组报告 ---- */
const FIX_HINTS = {
  CONFIG_REQUIRED: '在 server/.env 中显式设置该项后重试',
  CORS_PRODUCTION: '将 CORS_ORIGINS 收敛为部署域名（如 https://your-domain），移除本地开发地址',
  TRIPLE_GROUPS: '补齐该组全部变量，或将该组全部留空',
  DB_PATH_PERSISTENT: '将 DB_PATH 指向持久化磁盘目录（如 /var/lib/kanshan/kanshan.sqlite）',
  CONFIG_FORMAT: '修正该项取值格式后重试',
}
const PASS_NOTES = {
  CONFIG_REQUIRED: '生产必填项均已显式配置',
  CORS_PRODUCTION: '跨域白名单已收敛，未含本地开发地址',
  TRIPLE_GROUPS: '三元组均满足「全有或全无」',
  DB_PATH_PERSISTENT: '数据文件路径指向持久化目录',
  CONFIG_FORMAT: '环境变量格式校验全部通过',
}
const violations = validateConfig(process.env, 'production')
for (const code of ['CONFIG_REQUIRED', 'CORS_PRODUCTION', 'TRIPLE_GROUPS', 'DB_PATH_PERSISTENT', 'CONFIG_FORMAT']) {
  const items = violations.filter(v => v.code === code)
  if (!items.length) report('PASS', code, PASS_NOTES[code])
  else for (const v of items) report('FAIL', code, `${v.field}——${v.message}`, FIX_HINTS[code])
}

/* ---- 2. VITE_NO_SECRET：扫描 web/.env*，VITE_ 变量禁止承载密钥形态内容 ---- */
const SECRET_PREFIXES = ['sk-', 'pk_', 'eyJ', 'AIza', 'xox', 'ghp_', 'gho_', 'sk_live', 'pk_live', 'AKIA', 'ya29.', 'Bearer ']
const isSecretLike = value => {
  const v = value.trim()
  if (v.length < 8 || /^https?:\/\//i.test(v) || /^(0|1|true|false|on|off)$/i.test(v)) return false
  if (SECRET_PREFIXES.some(p => v.startsWith(p))) return true
  return v.length >= 24 && /^[A-Za-z0-9_\-+/=]+$/.test(v)
}
const envFiles = readdirSync(webRoot).filter(name => name === '.env' || name.startsWith('.env.'))
const viteHits = []
for (const file of envFiles) {
  for (const line of readFileSync(join(webRoot, file), 'utf8').split(/\r?\n/)) {
    const match = line.match(/^\s*(VITE_[A-Z0-9_]+)\s*=\s*(.+?)\s*$/)
    if (match && isSecretLike(match[2])) viteHits.push(`${file} 中的 ${match[1]}`)
  }
}
if (viteHits.length) report('FAIL', 'VITE_NO_SECRET', `发现密钥形态内容：${viteHits.join('、')}`, '将密钥移出 VITE_ 变量，改放 server/.env（前端构建期可见的变量不得承载密钥）')
else report('PASS', 'VITE_NO_SECRET', `已扫描 web/.env*（${envFiles.length} 个文件），VITE_ 变量未承载密钥`)

/* ---- 3. DIST_NO_SECRET：扫描 web/dist 产物是否含服务端密钥文本 ---- */
const distDir = join(webRoot, 'dist')
const SECRET_ENV_KEYS = ['ZHIHU_ACCESS_SECRET', 'LLM_API_KEY', 'REVIEW_LLM_API_KEY', 'ZHIHU_OAUTH_APP_KEY', 'ADMIN_INIT_PASS']
const secrets = SECRET_ENV_KEYS.map(key => [key, setting(key)?.trim()]).filter(([, value]) => value && value.length >= 8)
if (runtimeNote) console.log(`NOTE  RUNTIME_CONFIG  ${runtimeNote}`)
if (!existsSync(distDir)) {
  report('SKIP', 'DIST_NO_SECRET', 'web/dist 不存在（尚未构建），跳过产物扫描')
} else if (!secrets.length) {
  report('SKIP', 'DIST_NO_SECRET', '未配置任何服务端密钥，无泄漏比对对象')
} else {
  const textExts = new Set(['.js', '.css', '.html', '.json', '.svg', '.txt', '.map', '.xml'])
  const files = []
  const walk = dir => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name)
      if (statSync(path).isDirectory()) walk(path)
      else if (textExts.has(extname(name).toLowerCase())) files.push(path)
    }
  }
  walk(distDir)
  const hits = []
  for (const file of files) {
    const content = readFileSync(file, 'utf8')
    for (const [key, secret] of secrets) {
      if (content.includes(secret)) { hits.push(`${relative(distDir, file)} 含 ${key} 的值`); break }
    }
  }
  if (hits.length) report('FAIL', 'DIST_NO_SECRET', hits.join('、'), '重新构建前端并确认密钥未在构建期注入产物')
  else report('PASS', 'DIST_NO_SECRET', `已扫描 ${files.length} 个产物文件，未发现服务端密钥文本`)
}

/* ---- 4. 上游联调：热榜、搜索、来源字段、模型连通；--with-generation 追加光谱与追问的端到端生成 ---- */
const model = { modelUrl: setting('LLM_BASE_URL'), modelKey: setting('LLM_API_KEY'), modelName: setting('LLM_MODEL') }
const zhihu = createLiveZhihuClient(() => setting('ZHIHU_ACCESS_SECRET'))
const answer = createChatRouter({ modelConfig: () => ({ ...model, chatPolicy: setting('CHAT_PROVIDER_POLICY') }), zhihu })
const checks = await runUpstreamChecks({
  zhihu, model,
  generate: args => exploreQuestion({ ...args, config: model }),
  answer,
  withUpstream, withGeneration,
})
for (const check of checks) report(check.status, check.code, check.detail, check.fix)

console.log(failed ? `SELFTEST FAIL（${failed} 项未通过）` : 'SELFTEST PASS')
process.exitCode = failed ? 1 : 0
