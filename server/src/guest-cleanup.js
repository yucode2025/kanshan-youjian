// 未绑定账号的游客清理。
// 游客没有重新登录的途径：会话全部过期后，其记录对任何人都不再可达。
// 这类记录在超过宽限期后定时删除，以控制库体积；仍有效的分享链接对应的游客保留到链接自然过期。
// 已注册账号、已绑定知乎的账号，以及会话仍在有效期内的游客，永远不在清理范围内。
import { transaction } from './db.js'
import { auditAuth } from './auth-audit.js'

export const DEFAULT_GRACE_DAYS = 7
const DAY = 86400000

/** 与 DELETE /api/me 相同的删除动作：账号及其关联数据级联删除，审计事件保留但移除个人标识。 */
export function purgeUser(db, id) {
  db.prepare("UPDATE auth_audit SET subject_id=NULL, username=NULL, ip=NULL WHERE subject_kind='user' AND subject_id=?").run(id)
  db.prepare('DELETE FROM users WHERE id=?').run(id)
}

/**
 * 可清理的游客：未注册、未绑定知乎；最后一个会话的过期时间早于宽限期截止；没有仍未过期的分享链接。
 * 三重条件都按「不满足即保留」处理，任何一条数据缺失都不会导致误删。
 */
export function findStaleGuests(db, { now = new Date(), graceMs = DEFAULT_GRACE_DAYS * DAY } = {}) {
  const iso = now.toISOString()
  const cutoff = new Date(now.getTime() - graceMs).toISOString()
  return db.prepare(`
    SELECT u.id, u.created_at,
      (SELECT count(*) FROM stances s WHERE s.user_id=u.id) AS stances,
      (SELECT count(*) FROM messages m WHERE m.user_id=u.id) AS messages
    FROM users u
    WHERE u.guest=1
      AND NOT EXISTS (SELECT 1 FROM user_credentials c WHERE c.user_id=u.id)
      AND NOT EXISTS (SELECT 1 FROM oauth_accounts o WHERE o.user_id=u.id)
      AND u.created_at <= ?
      AND COALESCE((SELECT max(s.expires_at) FROM sessions s WHERE s.user_id=u.id), '') <= ?
      AND NOT EXISTS (SELECT 1 FROM topic_shares t WHERE t.user_id=u.id AND t.expires_at > ?)
      AND NOT EXISTS (SELECT 1 FROM shares h WHERE h.user_id=u.id AND h.expires_at > ?)
    ORDER BY u.created_at`).all(cutoff, cutoff, iso, iso)
}

/**
 * 清理不可达的游客记录与已过期的会话行。默认只预览（dryRun），不改动任何数据。
 * 过期会话行对所有账号一并清理：鉴权只认未过期的会话，删除它们不影响任何在用登录。
 */
export function cleanupGuests(db, { dryRun = true, now = new Date(), graceMs = DEFAULT_GRACE_DAYS * DAY } = {}) {
  const iso = now.toISOString()
  const guests = findStaleGuests(db, { now, graceMs })
  const summary = {
    guests: guests.length,
    stances: guests.reduce((n, guest) => n + guest.stances, 0),
    messages: guests.reduce((n, guest) => n + guest.messages, 0),
    oldestCreatedAt: guests[0]?.created_at ?? null,
  }
  const expiredSessions = db.prepare('SELECT count(*) AS n FROM sessions WHERE expires_at<=?').get(iso).n
  if (dryRun) return { dryRun: true, ...summary, expiredSessions }
  let removed = 0
  transaction(db, () => {
    db.prepare('DELETE FROM sessions WHERE expires_at<=?').run(iso)
    for (const guest of guests) {
      purgeUser(db, guest.id)
      removed++
    }
    if (removed) auditAuth(db, { subjectKind: 'user', action: 'guest.cleanup', detail: { count: removed } })
  })
  return { dryRun: false, ...summary, guests: removed, expiredSessions }
}
