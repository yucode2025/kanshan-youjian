// 认证审计：登录成功/失败/锁定/登出留痕。不记录密码、token 或请求体。
export function auditAuth(db, { subjectKind, subjectId = null, username = null, action, ip = null, detail = null }) {
  const serialized = detail === null || detail === undefined
    ? null
    : typeof detail === 'string' ? detail : JSON.stringify(detail)
  db.prepare('INSERT INTO auth_audit(subject_kind,subject_id,username,action,ip,detail,created_at) VALUES(?,?,?,?,?,?,?)')
    .run(subjectKind, subjectId, username, action, ip, serialized, new Date().toISOString())
}