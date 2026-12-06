// 运行时配置解析：数据库中的加密值优先，其次环境变量。
// 配置项的生效不依赖进程重启；调用方在每次需要时取值，保存后下一次调用即使用新值。
import { openSecret, parseMasterKey, sealSecret } from './secret-box.js'

export const SECRET_SLOTS = {
  ZHIHU_ACCESS_SECRET: 'zhihu.access_secret',
  ZHIHU_OAUTH_APP_ID: 'zhihu.oauth_app_id',
  ZHIHU_OAUTH_APP_KEY: 'zhihu.oauth_app_key',
  LLM_API_KEY: 'llm.api_key',
  REVIEW_LLM_API_KEY: 'review_llm.api_key',
}

export const PLAIN_SETTINGS = {
  CHAT_PROVIDER_POLICY: 'chat.provider_policy',
  LLM_SYSTEM_PROMPT: 'llm.system_prompt',
  LLM_TEMPERATURE: 'llm.temperature',
  LLM_MAX_TOKENS: 'llm.max_tokens',
  LLM_TIMEOUT_MS: 'llm.timeout_ms',
  LLM_BASE_URL: 'llm.base_url',
  LLM_MODEL: 'llm.model',
  REVIEW_LLM_BASE_URL: 'review_llm.base_url',
  REVIEW_LLM_MODEL: 'review_llm.model',
  ZHIHU_OAUTH_REDIRECT_URI: 'zhihu.oauth_redirect_uri',
}

export function createRuntimeConfig({ db, env = process.env, masterKey = env.KANSHAN_SECRET_KEY }) {
  const key = masterKey ? parseMasterKey(masterKey) : null

  const readPlain = name => {
    const row = db.prepare('SELECT value FROM app_settings WHERE key=?').get(PLAIN_SETTINGS[name])
    if (row) return row.value
    return env[name]?.trim() || null
  }

  const readSecret = name => {
    const row = db.prepare('SELECT sealed FROM app_secrets WHERE slot=?').get(SECRET_SLOTS[name])
    if (row) {
      if (!key) throw Object.assign(new Error('已保存的密钥无法解密：未配置 KANSHAN_SECRET_KEY'), { code: 'SECRET_KEY_MISSING' })
      return openSecret(key, SECRET_SLOTS[name], row.sealed)
    }
    return env[name]?.trim() || null
  }

  const status = name => {
    const stored = SECRET_SLOTS[name]
      ? Boolean(db.prepare('SELECT 1 FROM app_secrets WHERE slot=?').get(SECRET_SLOTS[name]))
      : Boolean(db.prepare('SELECT 1 FROM app_settings WHERE key=?').get(PLAIN_SETTINGS[name]))
    const fromEnv = Boolean(env[name]?.trim())
    return { configured: stored || fromEnv, source: stored ? 'admin' : fromEnv ? 'env' : 'none' }
  }

  return {
    secretKeyConfigured: Boolean(key),
    getOperations() {
      return db.prepare('SELECT value FROM app_settings WHERE key=?').get('operations.topic_pipeline')?.value ?? null
    },
    operationsRevision() {
      return db.prepare('SELECT updated_at FROM app_settings WHERE key=?').get('operations.topic_pipeline')?.updated_at ?? null
    },
    saveOperations(settings, actor) {
      db.prepare('INSERT INTO app_settings(key,value,updated_at,updated_by) VALUES(?,?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at, updated_by=excluded.updated_by')
        .run('operations.topic_pipeline', JSON.stringify(settings), new Date().toISOString(), actor)
    },
    get: name => (SECRET_SLOTS[name] ? readSecret(name) : PLAIN_SETTINGS[name] ? readPlain(name) : env[name]?.trim() || null),
    status,
    setSecret(name, value, actor) {
      if (!SECRET_SLOTS[name]) throw Object.assign(new Error('不支持的密钥项'), { code: 'SETTING_UNKNOWN' })
      if (!key) throw Object.assign(new Error('未配置 KANSHAN_SECRET_KEY，无法加密保存密钥'), { code: 'SECRET_KEY_MISSING' })
      const sealed = sealSecret(key, SECRET_SLOTS[name], value)
      db.prepare('INSERT INTO app_secrets(slot,sealed,updated_at,updated_by) VALUES(?,?,?,?) ON CONFLICT(slot) DO UPDATE SET sealed=excluded.sealed, updated_at=excluded.updated_at, updated_by=excluded.updated_by')
        .run(SECRET_SLOTS[name], sealed, new Date().toISOString(), actor)
    },
    clearSecret(name) {
      db.prepare('DELETE FROM app_secrets WHERE slot=?').run(SECRET_SLOTS[name])
    },
    setPlain(name, value, actor) {
      if (!PLAIN_SETTINGS[name]) throw Object.assign(new Error('不支持的配置项'), { code: 'SETTING_UNKNOWN' })
      db.prepare('INSERT INTO app_settings(key,value,updated_at,updated_by) VALUES(?,?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at, updated_by=excluded.updated_by')
        .run(PLAIN_SETTINGS[name], value, new Date().toISOString(), actor)
    },
    clearPlain(name) {
      db.prepare('DELETE FROM app_settings WHERE key=?').run(PLAIN_SETTINGS[name])
    },
  }
}
