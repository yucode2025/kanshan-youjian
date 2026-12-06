import { DatabaseSync } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

export function openDatabase(path) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true })
  const db = new DatabaseSync(path)
  db.exec(`
    PRAGMA foreign_keys = ON;
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY, nickname TEXT NOT NULL, guest INTEGER NOT NULL DEFAULT 1,
      interests TEXT NOT NULL DEFAULT '[]', settings TEXT NOT NULL DEFAULT '{"voice":false}',
      curiosity INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
      hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at TEXT NOT NULL, zhihu_verified INTEGER NOT NULL DEFAULT 0 CHECK(zhihu_verified IN (0,1))
    );
    CREATE TABLE IF NOT EXISTS user_credentials (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      username TEXT NOT NULL UNIQUE COLLATE NOCASE, password_hash TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS oauth_accounts (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      zhihu_uid TEXT NOT NULL UNIQUE
    );
    CREATE TABLE IF NOT EXISTS oauth_states (
      hash TEXT PRIMARY KEY, cookie_hash TEXT NOT NULL, expires_at TEXT NOT NULL,
      user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
      session_hash TEXT REFERENCES sessions(hash) ON DELETE CASCADE
    );
    -- 浏览器提醒已下线：清掉旧库里的设备推送订阅。表里只有推送地址，没有用户内容。
    DROP TABLE IF EXISTS push_subscriptions;
    CREATE TABLE IF NOT EXISTS scheduled_jobs (
      id TEXT PRIMARY KEY, completed_day TEXT, lease_until TEXT, next_attempt TEXT,
      last_error TEXT, updated_at TEXT
    );
    CREATE TABLE IF NOT EXISTS topics (
      id TEXT PRIMARY KEY, body TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'draft',
      provenance TEXT NOT NULL, updated_at TEXT NOT NULL,
      owner_id TEXT REFERENCES users(id) ON DELETE CASCADE,
      expires_at TEXT
    );
    CREATE TABLE IF NOT EXISTS topic_reviews (
      topic_id TEXT PRIMARY KEY REFERENCES topics(id) ON DELETE CASCADE,
      content_hash TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('queued','running','pass','needs_review','failed')),
      report TEXT, model TEXT, error_code TEXT, lease_token TEXT, lease_until TEXT,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS topic_reviews_queue ON topic_reviews(status, updated_at);
    CREATE TABLE IF NOT EXISTS daily_topic_candidates (
      topic_id TEXT PRIMARY KEY REFERENCES topics(id) ON DELETE CASCADE,
      slot TEXT NOT NULL, content_hash TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('manual','waiting','held','published')),
      reason TEXT, published_at TEXT
    );
    CREATE INDEX IF NOT EXISTS daily_candidates_slot ON daily_topic_candidates(slot, status);
    CREATE TABLE IF NOT EXISTS reads (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      topic_id TEXT NOT NULL REFERENCES topics(id), date TEXT NOT NULL,
      PRIMARY KEY(user_id, topic_id)
    );
    CREATE TABLE IF NOT EXISTS stances (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      topic_id TEXT NOT NULL REFERENCES topics(id), stance_id TEXT NOT NULL,
      stance_label TEXT NOT NULL, note TEXT NOT NULL, date TEXT NOT NULL,
      axis TEXT CHECK(axis IN ('for','against','mixed','undecided')),
      PRIMARY KEY(user_id, topic_id)
    );
    CREATE TABLE IF NOT EXISTS stance_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      topic_id TEXT NOT NULL, stance_label TEXT NOT NULL, replaced_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS stance_history_topic ON stance_history(user_id, topic_id, id);
    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      topic_id TEXT NOT NULL REFERENCES topics(id), role TEXT NOT NULL,
      content TEXT NOT NULL, citations TEXT NOT NULL DEFAULT '[]', safety INTEGER NOT NULL DEFAULT 0,
      date TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS messages_user_date ON messages(user_id, date);
    CREATE INDEX IF NOT EXISTS messages_user_topic ON messages(user_id, topic_id);
    CREATE TABLE IF NOT EXISTS chat_usage (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, day TEXT NOT NULL,
      count INTEGER NOT NULL DEFAULT 0, kind TEXT NOT NULL DEFAULT 'chat',
      PRIMARY KEY(user_id, day, kind)
    );
    CREATE TABLE IF NOT EXISTS shares (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      payload TEXT NOT NULL, created_at TEXT NOT NULL, expires_at TEXT
    );
    CREATE TABLE IF NOT EXISTS topic_shares (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      topic_id TEXT NOT NULL, body TEXT NOT NULL,
      views INTEGER NOT NULL DEFAULT 0, claims INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL, expires_at TEXT
    );
    CREATE INDEX IF NOT EXISTS topic_shares_user ON topic_shares(user_id, created_at);
    CREATE TABLE IF NOT EXISTS topic_share_claims (
      share_id TEXT NOT NULL REFERENCES topic_shares(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL,
      PRIMARY KEY(share_id, user_id)
    );
    CREATE TABLE IF NOT EXISTS events (
      id INTEGER PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL, topic_id TEXT, props TEXT NOT NULL, date TEXT NOT NULL
    );
    /* 运营后台账号体系：独立管理员、角色分级、操作审计 */
    CREATE TABLE IF NOT EXISTS admins (
      id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'editor' CHECK(role IN ('admin','editor','viewer')),
      disabled INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL, last_login_at TEXT,
      failed_attempts INTEGER NOT NULL DEFAULT 0, locked_until TEXT
    );
    CREATE TABLE IF NOT EXISTS admin_sessions (
      hash TEXT PRIMARY KEY, admin_id TEXT NOT NULL REFERENCES admins(id) ON DELETE CASCADE,
      expires_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS admin_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      admin_id TEXT NOT NULL REFERENCES admins(id) ON DELETE CASCADE,
      action TEXT NOT NULL, target_id TEXT, detail TEXT, created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS admin_logs_admin ON admin_logs(admin_id, created_at);
    /* 认证审计：登录成功/失败/锁定/登出留痕；账号删除时清除审计中的个人标识，仅保留匿名化事件 */
    CREATE TABLE IF NOT EXISTS auth_audit (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      subject_kind TEXT NOT NULL CHECK(subject_kind IN ('user','admin','anonymous')),
      subject_id TEXT, username TEXT, action TEXT NOT NULL, ip TEXT, detail TEXT, created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS auth_audit_created ON auth_audit(created_at);
    CREATE INDEX IF NOT EXISTS auth_audit_subject ON auth_audit(subject_kind, subject_id, created_at);
    /* 运营后台可配置的密钥：值以 AES-256-GCM 密文保存，槽位名作为 AAD 绑定；updated_by 为修改的管理员 */
    CREATE TABLE IF NOT EXISTS app_secrets (
      slot TEXT PRIMARY KEY, sealed TEXT NOT NULL, updated_at TEXT NOT NULL, updated_by TEXT
    );
    /* 非机密的运行配置（如每日选题开关、时间、分类） */
    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL, updated_by TEXT
    );
    /* 现场生成光谱的全局缓存：按问题哈希共享，30 天内所有用户命中即返回，显著降低 LLM+搜索成本。 */
    CREATE TABLE IF NOT EXISTS explore_cache (
      key TEXT PRIMARY KEY, body TEXT NOT NULL, created_at TEXT NOT NULL, expires_at TEXT NOT NULL
    );
  `)
  // Small, additive migrations keep existing installations usable without a migration service.
  transaction(db, () => {
    migrate(db, 'sessions', 'zhihu_verified', 'INTEGER NOT NULL DEFAULT 0 CHECK(zhihu_verified IN (0,1))')
    migrate(db, 'topics', 'owner_id', 'TEXT REFERENCES users(id) ON DELETE CASCADE')
    migrate(db, 'topics', 'expires_at', 'TEXT')
    migrate(db, 'scheduled_jobs', 'completed_slot', 'TEXT')
    migrate(db, 'scheduled_jobs', 'attempt_slot', 'TEXT')
    migrate(db, 'scheduled_jobs', 'lease_token', 'TEXT')
    migrate(db, 'stances', 'axis', "TEXT CHECK(axis IN ('for','against','mixed','undecided'))")
    migrate(db, 'shares', 'expires_at', 'TEXT')
    db.prepare('UPDATE shares SET expires_at=? WHERE expires_at IS NULL').run(new Date(Date.now() + 90 * 86400000).toISOString())
    migrate(db, 'admins', 'disabled', 'INTEGER NOT NULL DEFAULT 0')
    migrate(db, 'admins', 'failed_attempts', 'INTEGER NOT NULL DEFAULT 0')
    migrate(db, 'admins', 'locked_until', 'TEXT')
    const usageColumns = db.prepare('PRAGMA table_info(chat_usage)').all()
    if (usageColumns.length && !usageColumns.some(column => column.name === 'kind')) {
      db.exec('ALTER TABLE chat_usage RENAME TO chat_usage_legacy')
      db.exec(`CREATE TABLE chat_usage (
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, day TEXT NOT NULL,
        count INTEGER NOT NULL DEFAULT 0, kind TEXT NOT NULL DEFAULT 'chat',
        PRIMARY KEY(user_id, day, kind)
      )`)
      db.prepare('INSERT INTO chat_usage(user_id,day,count,kind) SELECT user_id,day,count,\'chat\' FROM chat_usage_legacy').run()
      db.exec('DROP TABLE chat_usage_legacy')
    }
    db.exec('CREATE INDEX IF NOT EXISTS topics_owner ON topics(owner_id, updated_at)')
  })
  return db
}

function migrate(db, table, column, definition) {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all()
  if (!columns.some(item => item.name === column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`)
}

export function transaction(db, work) {
  db.exec('BEGIN IMMEDIATE')
  try {
    const value = work()
    db.exec('COMMIT')
    return value
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}
