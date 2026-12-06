// 生产环境启动配置校验（spec 5.3 / 6.1）。
// 纯函数模块：validateConfig 返回违规清单而不抛出，供启动装配（app.js）与部署自检（selftest.js）复用同一规则集。

import os from 'node:os'
import { parseOrigins } from './lib/origins.js'
import { reviewEndpoint } from './review-model.js'
import { CHAT_SETTINGS, normalizeChatSetting } from './chat-settings.js'

// 各组「全有或全无」三元组（spec 6.1）：设了一半一定是配置错误，任何模式都应拦截。
export const TRIPLE_GROUPS = [
  { name: 'LLM', keys: ['LLM_BASE_URL', 'LLM_API_KEY', 'LLM_MODEL'] },
  { name: 'REVIEW_LLM', keys: ['REVIEW_LLM_BASE_URL', 'REVIEW_LLM_API_KEY', 'REVIEW_LLM_MODEL'] },
  { name: 'ZHIHU_OAUTH', keys: ['ZHIHU_OAUTH_APP_ID', 'ZHIHU_OAUTH_APP_KEY', 'ZHIHU_OAUTH_REDIRECT_URI'] },
]

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]'])

const isTempPath = value => {
  const normalized = value.trim().replace(/\\/g, '/').replace(/\/+$/, '')
  const roots = [os.tmpdir(), '/tmp', '/var/tmp', '/dev/shm'].map(p => p.replace(/\\/g, '/').replace(/\/+$/, ''))
  return roots.some(root => normalized === root || normalized.startsWith(`${root}/`))
}

/**
 * 校验环境变量配置，返回违规清单 [{ code, field, message }]。
 * code 取值与 selftest 检查项对齐：CONFIG_FORMAT / CONFIG_REQUIRED / CORS_PRODUCTION / TRIPLE_GROUPS / DB_PATH_PERSISTENT。
 * 非生产模式仅执行格式级规则；生产模式追加必填项、白名单收敛与 HTTPS 强制规则。
 */
export function validateConfig(env = process.env, mode = env.NODE_ENV ?? 'development') {
  const violations = []
  const production = mode === 'production'
  const has = key => typeof env[key] === 'string' && env[key].trim() !== ''
  const add = (code, field, message) => violations.push({ code, field, message })
  const parseUrl = (code, field, value) => {
    try { return new URL(value) } catch { add(code, field, '取值不是合法的 URL'); return null }
  }

  if (has('PORT')) {
    const port = Number(env.PORT)
    if (!Number.isInteger(port) || port < 1 || port > 65535) add('CONFIG_FORMAT', 'PORT', '端口必须为 1–65535 的整数')
  }

  if (has('NODE_ENV')) {
    const nodeEnv = env.NODE_ENV.trim()
    if (!['production', 'development', 'test'].includes(nodeEnv)) add('CONFIG_FORMAT', 'NODE_ENV', '取值必须为 production / development / test')
  }

  for (const group of TRIPLE_GROUPS) {
    const missing = group.keys.filter(key => !has(key))
    if (missing.length > 0 && missing.length < group.keys.length) {
      add('TRIPLE_GROUPS', group.name, `${group.keys.join(' / ')} 要么同时配置，要么全部留空；当前缺少 ${missing.join('、')}`)
    }
  }

  if (has('LLM_BASE_URL')) {
    const url = parseUrl('CONFIG_FORMAT', 'LLM_BASE_URL', env.LLM_BASE_URL.trim())
    if (url && production && url.protocol !== 'https:') add('CONFIG_FORMAT', 'LLM_BASE_URL', '生产环境模型端点必须使用 HTTPS')
  }

  if (has('REVIEW_LLM_ENABLED') && !['0', '1'].includes(env.REVIEW_LLM_ENABLED.trim())) add('CONFIG_FORMAT', 'REVIEW_LLM_ENABLED', '取值必须为 0 或 1')
  if (has('CHAT_PROVIDER_POLICY') && !['llm_only', 'zhihu_first', 'llm_first'].includes(env.CHAT_PROVIDER_POLICY.trim())) add('CONFIG_FORMAT', 'CHAT_PROVIDER_POLICY', '取值必须为 llm_only / zhihu_first / llm_first')
  for (const name of Object.keys(CHAT_SETTINGS)) {
    if (!has(name)) continue
    try { normalizeChatSetting(name, env[name].trim()) } catch { add('CONFIG_FORMAT', name, `${name} 超出允许范围或格式无效`) }
  }
  if (has('REVIEW_LLM_BASE_URL') && !reviewEndpoint(env.REVIEW_LLM_BASE_URL, { production })) add('CONFIG_FORMAT', 'REVIEW_LLM_BASE_URL', '必须使用有效 HTTPS 地址，且不得包含凭证、查询参数或片段；非生产可用回环 HTTP')

  if (!production) return violations

  if (!has('CORS_ORIGINS')) {
    add('CONFIG_REQUIRED', 'CORS_ORIGINS', '生产环境必须显式配置跨域来源白名单（逗号分隔的部署域名）')
  } else {
    const { origins, invalid } = parseOrigins(env.CORS_ORIGINS)
    for (const value of invalid) add('CORS_PRODUCTION', 'CORS_ORIGINS', `取值不是合法的 http(s) 来源：${value}`)
    for (const origin of origins) {
      if (LOCAL_HOSTS.has(new URL(origin).hostname)) add('CORS_PRODUCTION', 'CORS_ORIGINS', '生产白名单不得包含 localhost / 127.0.0.1 等本地开发地址')
    }
  }

  if (!has('DB_PATH')) add('CONFIG_REQUIRED', 'DB_PATH', '生产环境必须显式设置 SQLite 数据文件路径（持久化磁盘目录）')
  else if (isTempPath(env.DB_PATH)) add('DB_PATH_PERSISTENT', 'DB_PATH', '数据文件必须位于持久化磁盘目录，不得使用系统临时目录')

  if (has('ZHIHU_OAUTH_REDIRECT_URI')) {
    const url = parseUrl('CONFIG_FORMAT', 'ZHIHU_OAUTH_REDIRECT_URI', env.ZHIHU_OAUTH_REDIRECT_URI.trim())
    if (url && url.protocol !== 'https:') add('CONFIG_FORMAT', 'ZHIHU_OAUTH_REDIRECT_URI', '生产环境 OAuth 回调地址必须为 HTTPS 且与平台登记一致')
  }

  if (has('TRUST_PROXY')) {
    const trustProxy = env.TRUST_PROXY.trim().toLowerCase()
    if (['true', '*', '0.0.0.0/0', '::/0'].includes(trustProxy)) add('CONFIG_FORMAT', 'TRUST_PROXY', '禁止信任任意来源（true / * / 0.0.0.0/0 / ::/0）；仅填写本机反向代理地址（如 127.0.0.1,::1），否则 X-Forwarded-For 可被伪造')
  }

  return violations
}

// 启动装配挂点：存在违规时抛出携带配置项名称的异常，由进程入口以非零码终止启动。
export function assertConfig(env = process.env, mode = env.NODE_ENV ?? 'development') {
  const violations = validateConfig(env, mode)
  if (violations.length > 0) {
    throw new Error(`配置校验未通过（${violations.length} 项）：${violations.map(v => `${v.field}——${v.message}`).join('；')}`)
  }
}
