const $ = (s, root = document) => root.querySelector(s)
const $$ = (s, root = document) => [...root.querySelectorAll(s)]
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
const getToken = () => localStorage.getItem('kanshan-admin-token') || ''
const getRole = () => localStorage.getItem('kanshan-admin-role') || 'viewer'
const getUsername = () => localStorage.getItem('kanshan-admin-username') || ''
const roles = { viewer: 0, editor: 1, admin: 2 }
const roleNames = { admin: '管理员', editor: '编辑', viewer: '只读' }
const can = role => (roles[getRole()] ?? 0) >= roles[role]
const views = {
  dashboard: ['运营总览', 'viewer'], topics: ['话题管理', 'viewer'], create: ['新建话题', 'editor'], overview: ['数据与状态', 'viewer'], users: ['用户管理', 'viewer'],
  automation: ['自动运营', 'admin'], config: ['系统配置', 'admin'], accounts: ['后台账号', 'admin'], logs: ['操作日志', 'admin'], audit: ['认证审计', 'admin'],
}
const statusNames = { published: '已发布', draft: '待审核', blocked: '已屏蔽' }
const reviewStatusNames = { queued: '已排队', running: '审核中', pass: '模型通过', needs_review: '需复核', failed: '审核失败' }
const reviewStatusKey = value => Object.hasOwn(reviewStatusNames, value) ? value : 'none'
const pendingReview = state => ['queued', 'running'].includes(state?.review?.status)
const reviewCapabilityText = capability => typeof capability?.enabled === 'boolean' && typeof capability?.configured === 'boolean'
  ? `${capability.enabled ? '已启用' : '未启用'} · ${capability.configured ? '已配置' : '未配置'}`
  : '状态暂不可读'
let messageTimer
let topicItems = []
let topicFilter = 'all'
let cleanupPreviewReady = false
let auditItems = []
let auditFilter = 'all'
let statsData = null
let healthData = null
let userFilter = 'all'
let userSearchTimer
let userDetailId = null
let configItems = []
let configSaving = false

function showMsg(text, ok) {
  const el = $('#msg')
  clearTimeout(messageTimer)
  el.textContent = text
  el.className = `msg global-msg${text ? (ok ? ' ok' : ' err') : ''}`
  if (text) messageTimer = setTimeout(() => { el.className = 'msg global-msg'; el.textContent = '' }, ok ? 4000 : 6500)
}

async function api(path, opts = {}) {
  const token = getToken()
  const res = await fetch(path, {
    ...opts,
    headers: { ...(opts.body != null ? { 'Content-Type': 'application/json' } : {}), 'X-Admin-Token': token },
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    if (res.status === 401) {
      if (token && token === getToken()) void logout('登录已过期，请重新登录。')
      throw new Error('登录已过期')
    }
    throw new Error(data.error?.message || `HTTP ${res.status}`)
  }
  return data
}

function routeAllowed(view) {
  return Object.hasOwn(views, view) && can(views[view][1])
}

function applyView(focus = false) {
  const requested = location.hash.slice(1)
  const view = routeAllowed(requested) ? requested : 'dashboard'
  if (requested !== view) history.replaceState(null, '', `#${view}`)
  for (const panel of $$('[data-view]')) panel.hidden = panel.dataset.view !== view
  for (const link of $$('[data-view-link]')) {
    if (link.dataset.viewLink === view) link.setAttribute('aria-current', 'page')
    else link.removeAttribute('aria-current')
  }
  $('#view-name').textContent = views[view][0]
  document.title = `${views[view][0]} · 看山有见运营后台`
  if (focus) {
    window.scrollTo(0, 0)
    document.querySelector('[data-view]:not([hidden]) h1')?.focus({ preventScroll: true })
  }
}

/* 登录与权限：实际接口权限由服务端校验。 */
async function doLogin(event) {
  event.preventDefault()
  const msg = $('#login-msg')
  const button = $('#login-btn')
  if (button.disabled) return
  button.disabled = true
  button.textContent = '正在登录…'
  msg.className = 'msg'
  try {
    const res = await fetch('/admin/auth/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: $('#login-user').value.trim(), password: $('#login-pass').value }),
    })
    const data = await res.json()
    if (!res.ok) throw new Error(data.error?.message || '登录失败')
    localStorage.setItem('kanshan-admin-token', data.token)
    $('#login-pass').value = ''
    showApp(data.admin, true)
  } catch (error) {
    msg.textContent = error.message
    msg.className = 'msg err'
  } finally {
    button.disabled = false
    button.textContent = '登录'
  }
}

async function logout(reason = '') {
  const token = getToken()
  for (const key of ['token', 'role', 'username']) localStorage.removeItem(`kanshan-admin-${key}`)
  $('#app-page').classList.add('hidden')
  $('#login-page').classList.remove('hidden')
  $('#login-msg').textContent = reason
  $('#login-msg').className = reason ? 'msg err' : 'msg'
  previewSequence++
  $('#preview-panel').close()
  $('#password-dialog').close()
  for (const field of $$('#app-page input[type="password"], #config-list input')) field.value = ''
  resetCreateForm()
  $('#refresh-form').reset()
  $('#refresh-panel').open = false
  $('#admin-create-form').reset()
  $('#topic-search').value = ''
  topicFilter = 'all'
  auditFilter = 'all'
  renderAudit()
  topicItems = []
  $('#topic-list').replaceChildren()
  $('#topic-empty').classList.add('hidden')
  $('#topic-count').textContent = '正在加载话题…'
  for (const el of $$('[data-topic-count], .stats dd')) el.textContent = '—'
  for (const el of $$('.health-list dd')) { el.textContent = '读取中'; delete el.dataset.state }
  for (const id of ['admins-list', 'logs-list', 'config-list', 'upstream-results', 'guest-cleanup-result', 'refresh-result', 'audit-list', 'dashboard-queue-list', 'dashboard-activity', 'dashboard-services']) $(`#${id}`).replaceChildren()
  statsData = null
  healthData = null
  auditItems = []
  userDetailId = null
  $('#user-detail-dialog').close()
  $('#users-list').replaceChildren()
  cleanupPreviewReady = false
  operationsView = null
  $('#operations-form').hidden = true
  $('#operations-capabilities').replaceChildren()
  $('#operations-source').textContent = ''
  $('#operations-last-run').textContent = ''
  opsMessage('')
  $('[data-cleanup="apply"]').disabled = true
  $('#login-user').focus()
  showMsg('', true)
  document.title = '看山有见 · 运营后台'
  if (token) {
    try { await fetch('/admin/auth/logout', { method: 'POST', headers: { 'X-Admin-Token': token } }) } catch {}
  }
}

function showApp(session, focus = false) {
  localStorage.setItem('kanshan-admin-role', session.role)
  localStorage.setItem('kanshan-admin-username', session.username)
  $('#login-page').classList.add('hidden')
  $('#app-page').classList.remove('hidden')
  $('#refresh-panel').hidden = !can('editor')
  $('#create-shortcut').hidden = !can('editor')
  $('#admin-nav').hidden = !can('admin')
  $('#config-shortcut').hidden = !can('admin')
  $('#status-published-opt').disabled = !can('admin')
  $('#create-hint').hidden = getRole() !== 'editor'
  if (!can('admin')) $('#status-select').value = 'draft'
  $('#chip-name').textContent = getUsername()
  $('#chip-role').textContent = roleNames[getRole()] ?? roleNames.viewer
  $('#chip-avatar').textContent = [...getUsername()].slice(0, 2).join('') || '?'
  $('#dash-config-link').hidden = !can('admin')
  $('#dash-logs-link').hidden = !can('admin')
  $('#dashboard-date').textContent = new Intl.DateTimeFormat('zh-CN', { month: 'long', day: 'numeric', weekday: 'long', timeZone: 'Asia/Shanghai' }).format(new Date())
  for (const link of $$('[data-view-link]')) link.hidden = !routeAllowed(link.dataset.viewLink)
  applyView(focus)
  syncCreateFields()
  void loadAll()
}

/* 概览的统计和配置状态分别读现有接口，不把配置当成连通。 */
async function loadStats() {
  const token = getToken()
  const d = await api('/internal/admin/stats')
  if (token !== getToken()) return
  for (const name of ['users', 'topics', 'published', 'stances', 'messages']) {
    $(`#s-${name}`).textContent = Number.isFinite(d[name]) ? d[name].toLocaleString('zh-CN') : '—'
  }
  statsData = d
  renderDashboard()
}

async function loadHealth() {
  const token = getToken()
  const status = (id, value, on, off) => {
    const el = $(id)
    el.textContent = value === true ? on : value === false ? off : '暂不可读'
    el.dataset.state = value === true ? 'on' : 'off'
  }
  let data = null
  try {
    const res = await fetch('/health', { cache: 'no-store' })
    if (res.ok) data = await res.json()
  } catch { /* 未知状态不当作关闭 */ }
  if (token !== getToken()) return
  healthData = data
  status('#h-zhihu', data?.zhihuConfigured, '已配置', '未配置')
  status('#h-oauth', data?.oauthConfigured, '已配置', '未配置')
  status('#h-model', data?.modelConfigured, '已配置', '未配置')
  const reviewEl = $('#h-review-model')
  reviewEl.textContent = reviewCapabilityText(data?.reviewModel)
  reviewEl.dataset.state = data?.reviewModel?.enabled === true && data?.reviewModel?.configured === true ? 'on' : 'off'
  const daily = data?.dailyTopics
  const schedule = daily?.scheduleMode === 'interval' ? `每 ${daily.intervalMinutes} 分钟` : daily?.windows?.join(' / ') || daily?.at || '已启用'
  status('#h-daily', daily?.enabled, schedule, '未启用')
  status('#h-auto-publish', daily?.autoPublishReady, '已启用', daily?.autoPublish ? '等待审核或知乎配置' : '未启用')
  const last = daily?.lastAutoPublishedAt
  $('#h-last-auto').textContent = last ? new Date(last).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' }) : daily ? '暂无记录' : '暂不可读'
  renderDashboard()
}

function renderDashboard() {
  const drafts = topicItems.filter(item => item.status === 'draft')
  const queue = [...drafts, ...topicItems.filter(item => item.status !== 'draft' && ['needs_review', 'failed'].includes(item.review_status))]
  $('#dash-drafts').textContent = drafts.length.toLocaleString('zh-CN')
  $('#dash-public-topics').textContent = topicItems.length.toLocaleString('zh-CN')
  $('#dash-users').textContent = Number.isFinite(statsData?.users) ? statsData.users.toLocaleString('zh-CN') : '—'
  $('#dash-shares').textContent = Number.isFinite(statsData?.shares) ? statsData.shares.toLocaleString('zh-CN') : '—'
  $('#dashboard-queue-list').innerHTML = queue.length ? queue.slice(0, 5).map(item => {
    const label = item.status === 'draft' ? (item.review_status === 'running' ? '审核中' : '等待审核') : (reviewStatusNames[item.review_status] || '需要复核')
    return `<div class="queue-item"><div><span class="badge draft">${esc(label)}</span><strong>${esc(item.title || item.id)}</strong><p>${esc(item.category || '未分类')} · ${esc(item.provenance === 'zhihu' ? '知乎来源' : '演示内容')}</p></div><button class="btn sm ghost" type="button" data-action="preview" data-id="${esc(item.id)}">查看</button></div>`
  }).join('') : '<div class="empty-state"><span class="empty-check" aria-hidden="true">✓</span><strong>内容队列已清空</strong><p>暂无待审核或需复核的公共话题。</p></div>'
  const services = [
    ['知乎开放平台', healthData?.zhihuConfigured, '内容检索'],
    ['生成模型', healthData?.modelConfigured, '观点与追问'],
    ['独立审核', healthData?.reviewModel?.enabled && healthData?.reviewModel?.configured, '内容审核'],
    ['知乎登录', healthData?.oauthConfigured, '账号连接'],
  ]
  $('#dashboard-services').innerHTML = services.map(([name, on, desc]) => `<div class="service-item"><span class="status-dot ${on ? 'on' : ''}" aria-hidden="true"></span><div><strong>${name}</strong><p>${desc}</p></div><span class="service-state ${on ? 'on' : ''}">${on ? '已就绪' : '待配置'}</span></div>`).join('')
}

/* 客户端只过滤公共话题列表，原接口和审核操作不变。 */
async function loadTopics() {
  const token = getToken()
  try {
    const d = await api('/internal/admin/topics')
    if (token !== getToken()) return
    topicItems = d.topics
    renderTopics()
    renderDashboard()
  } catch (error) {
    if (token === getToken()) $('#topic-count').textContent = '话题加载失败'
    throw error
  }
}

function renderTopics() {
  const query = $('#topic-search').value.trim().toLowerCase()
  const counts = { all: topicItems.length, draft: 0, published: 0, blocked: 0 }
  for (const item of topicItems) if (Object.hasOwn(statusNames, item.status)) counts[item.status]++
  for (const el of $$('[data-topic-count]')) el.textContent = counts[el.dataset.topicCount].toLocaleString('zh-CN')
  for (const el of $$('[data-topic-filter]')) el.setAttribute('aria-pressed', String(el.dataset.topicFilter === topicFilter))
  const visible = topicItems.filter(t => (topicFilter === 'all' || t.status === topicFilter) && (!query || [t.id, t.title, t.category].some(value => String(value ?? '').toLowerCase().includes(query))))
  visible.sort((a, b) => Number(b.status === 'draft') - Number(a.status === 'draft'))
  $('#topic-count').textContent = `显示 ${visible.length} / ${topicItems.length} 条`
  const empty = $('#topic-empty')
  empty.textContent = !topicItems.length ? '暂无公共话题。' : topicFilter === 'draft' && !query ? '没有待审核的话题。' : '没有符合条件的话题。'
  empty.classList.toggle('hidden', visible.length > 0)
  $('#topic-table-wrap').hidden = visible.length === 0
  $('#topic-list').innerHTML = visible.map(t => {
    const id = esc(t.id)
    const review = can('admin') && (t.status === 'draft' || t.status === 'blocked')
    const previewLabel = review ? (t.status === 'blocked' ? '审核恢复' : '审核') : '查看'
    const actions = [`<button class="btn sm ${review ? 'primary' : 'ghost'}" data-action="preview" data-id="${id}">${previewLabel}</button>`]
    if (can('editor') && t.status === 'published') actions.push(`<button class="btn sm warn" data-action="status" data-id="${id}" data-status="blocked">屏蔽</button>`)
    if (can('editor') && (t.status === 'published' || t.status === 'blocked')) actions.push(`<button class="btn sm ghost" data-action="status" data-id="${id}" data-status="draft">转草稿</button>`)
    const status = Object.hasOwn(statusNames, t.status) ? t.status : ''
    const isZhihu = t.provenance === 'zhihu'
    const auto = status !== 'draft' && t.auto_publish_status !== 'published' ? '' : autoPublicationLabel(t.auto_publish_status, t.auto_publish_reason)
    const autoBadge = auto ? '<span class="badge">'+esc(auto)+'</span>' : ''
    const reviewKey = reviewStatusKey(t.review_status)
    const updated = t.updated_at ? new Date(t.updated_at) : null
    const date = updated && !Number.isNaN(updated.getTime()) ? updated.toLocaleDateString('zh-CN') : '—'
    return `<tr role="row"><td role="cell" class="topic-info"><div class="topic-name">${esc(t.title || t.id)}</div><div class="topic-meta">${esc(t.category || '未分类')} · <code>${id}</code></div></td><td role="cell"><span class="badge ${status}">${statusNames[status] || '未知'}</span>${autoBadge}</td><td role="cell"><span class="badge ${isZhihu ? 'zhihu' : 'demo'}">${isZhihu ? '知乎' : '演示'}</span></td><td role="cell">${isZhihu ? `<span class="badge review-badge review-${reviewKey}">${reviewStatusNames[reviewKey] || '未送审'}</span>` : '<span class="hint">不适用</span>'}</td><td role="cell" class="updated">${date}</td><td role="cell" class="topic-actions"><div class="actions">${actions.join('')}</div></td></tr>`
  }).join('')
}

async function loadLogs() {
  if (!can('admin')) return
  const token = getToken()
  try {
    const d = await api('/internal/admin/logs?limit=100')
    if (token !== getToken()) return
    $('#logs-list').innerHTML = d.logs.map(l => `
      <div class="log-row">
        <div class="log-main">
          <span class="who">${esc(l.username)}</span>
          <span class="action">${esc(l.action)}</span>
          ${l.target_id ? `<code>${esc(l.target_id)}</code>` : ''}
        </div>
        <span class="time">${new Date(l.created_at).toLocaleString('zh-CN')}</span>
        ${l.detail ? `<div class="detail">${esc(JSON.stringify(l.detail))}</div>` : ''}
      </div>
    `).join('') || '<div class="empty">暂无操作日志</div>'
    $('#dashboard-activity').innerHTML = d.logs.length ? d.logs.slice(0, 6).map(item => `<div class="activity-item"><span class="activity-icon" aria-hidden="true"></span><div><strong>${esc(logActionLabel(item.action))}</strong><p>${esc(item.username)}${item.target_id ? ` · ${esc(item.target_id)}` : ''}</p></div><time datetime="${esc(item.created_at)}">${esc(formatRelativeTime(item.created_at))}</time></div>`).join('') : '<div class="empty">暂无操作记录</div>'
  } catch { /* 非 admin 会被 403，忽略 */ }
}

const LOG_LABELS = {
  'topic.create': '创建话题', 'topic.status': '更新话题状态', 'topic.refresh': '生成热榜草稿', 'topic.review': '提交模型审核',
  'config.update': '更新接口配置', 'config.clear': '清除接口配置', 'admin.create': '创建后台账号', 'admin.update': '更新后台账号',
  'admin.delete': '删除后台账号', 'operations.update': '更新自动运营', 'operations.review_check': '测试审核接口',
  'upstream.check': '执行上游联调', 'guest.cleanup': '清理游客记录',
  'user.sessions_revoke': '撤销用户会话', 'user.zhihu_unlink': '解绑用户知乎', 'user.delete': '删除用户及数据',
}
function logActionLabel(action) {
  if (LOG_LABELS[action]) return LOG_LABELS[action]
  if (action?.startsWith('guest.')) return '游客数据维护'
  return action || '后台操作'
}

async function loadUsers() {
  const token = getToken()
  $('#users-count').textContent = '正在加载…'
  try {
    const params = new URLSearchParams({ type: userFilter, query: $('#user-search').value.trim() })
    const result = await api(`/internal/admin/users?${params}`)
    if (token !== getToken()) return
    for (const key of ['total','registered','guests','active','zhihu']) $(`#users-${key}`).textContent = result.summary[key].toLocaleString('zh-CN')
    for (const button of $$('[data-user-filter]')) button.setAttribute('aria-pressed', String(button.dataset.userFilter === userFilter))
    $('#users-count').textContent = `显示 ${result.users.length} 位用户`
    $('#users-empty').classList.toggle('hidden', result.users.length > 0)
    $('#users-list').innerHTML = result.users.map(user => `<tr><td><strong>${esc(user.nickname)}</strong><div class="topic-meta"><code>${esc(user.id)}</code></div></td><td><span class="badge ${user.guest ? '' : 'published'}">${user.guest ? '游客' : '注册账号'}</span>${user.zhihuBound ? '<span class="badge zhihu">已绑知乎</span>' : ''}${user.username ? `<div class="topic-meta">${esc(user.username)}</div>` : ''}</td><td><span class="user-engagement">${user.stances} 想法 · ${user.messages} 追问</span><div class="topic-meta">${user.explorations} 探索 · ${user.shares} 分享</div></td><td class="updated">${esc(formatRelativeTime(user.last_activity))}</td><td>${user.active_sessions ? `<span class="state on">${user.active_sessions} 个有效</span>` : '<span class="hint">无有效会话</span>'}</td><td><button type="button" class="btn sm ghost" data-user-detail="${esc(user.id)}">${can('admin') ? '管理' : '查看'}</button></td></tr>`).join('')
  } catch (error) { if (token === getToken()) { $('#users-count').textContent = '读取失败'; showMsg(`用户列表加载失败：${error.message}`, false) } }
}

function showUserDetail(user) {
  userDetailId = user.id
  $('#user-detail-title').textContent = user.nickname
  $('#user-detail-content').innerHTML = `<dl class="health-list"><div><dt>用户 ID</dt><dd><code>${esc(user.id)}</code></dd></div><div><dt>账号类型</dt><dd>${user.guest ? '游客' : '注册账号'}</dd></div><div><dt>登录账号</dt><dd>${esc(user.username || '未设置')}</dd></div><div><dt>知乎绑定</dt><dd>${user.zhihuBound ? '已绑定' : '未绑定'}</dd></div><div><dt>注册 / 创建时间</dt><dd>${esc(new Date(user.created_at).toLocaleString('zh-CN'))}</dd></div><div><dt>有效会话</dt><dd>${user.active_sessions} 个</dd></div><div><dt>兴趣</dt><dd>${esc(user.interests.join('、') || '未设置')}</dd></div><div><dt>好奇值</dt><dd>${user.curiosity}</dd></div></dl><div class="user-detail-metrics"><div><strong>${user.stances}</strong><span>想法记录</span></div><div><strong>${user.messages}</strong><span>追问消息</span></div><div><strong>${user.explorations}</strong><span>自由探索</span></div><div><strong>${user.shares}</strong><span>匿名分享</span></div></div><p class="note">这里不提供私人笔记或聊天正文查看。强制下线只撤销会话；解绑知乎会同时撤销会话；删除会永久删除该用户的笔记、追问、分享和账号。</p>`
  for (const button of [$('#user-revoke'), $('#user-unlink'), $('#user-delete')]) button.hidden = !can('admin')
  $('#user-revoke').disabled = !user.active_sessions
  $('#user-unlink').hidden = !can('admin') || !user.zhihuBound
  $('#user-detail-dialog').showModal()
}

async function manageUser(action) {
  const id = userDetailId
  if (!id || !can('admin')) return
  const nickname = $('#user-detail-title').textContent
  if (action === 'delete') {
    const confirmation = prompt(`永久删除用户「${nickname}」及其笔记、追问、分享和账号？此操作不可撤销。\n请输入用户昵称以确认：`)
    if (confirmation === null) return
    if (confirmation !== nickname) { showMsg('昵称不匹配，未删除用户', false); return }
  } else if (!confirm(action === 'revoke' ? `确定撤销「${nickname}」的所有会话吗？用户需要重新登录。` : `确定解除「${nickname}」的知乎绑定并撤销会话吗？不会删除知乎平台账号。`)) return
  for (const button of [$('#user-revoke'), $('#user-unlink'), $('#user-delete')]) button.disabled = true
  try {
    const suffix = action === 'revoke' ? '/sessions' : action === 'unlink' ? '/zhihu' : ''
    await api(`/internal/admin/users/${encodeURIComponent(id)}${suffix}`, { method: 'DELETE', ...(action === 'delete' ? { body: JSON.stringify({ confirmation: nickname }) } : {}) })
    $('#user-detail-dialog').close()
    userDetailId = null
    showMsg(action === 'delete' ? '用户及其关联数据已删除' : action === 'revoke' ? '已撤销该用户的所有会话' : '已解除知乎绑定并撤销会话', true)
    await Promise.all([loadUsers(), loadStats(), loadLogs(), loadAudit()])
  } catch (error) { showMsg(error.message, false) }
  finally { for (const button of [$('#user-revoke'), $('#user-unlink'), $('#user-delete')]) button.disabled = false }
}
function formatRelativeTime(value) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  const minutes = Math.floor((Date.now() - date.getTime()) / 60000)
  if (minutes >= 0 && minutes < 1) return '刚刚'
  if (minutes >= 0 && minutes < 60) return `${minutes} 分钟前`
  if (minutes >= 0 && minutes < 1440) return `${Math.floor(minutes / 60)} 小时前`
  return date.toLocaleDateString('zh-CN')
}

const AUDIT_LABELS = {
  'admin.login': '后台登录成功', 'admin.login_failed': '后台登录失败', 'admin.locked': '后台账号锁定', 'admin.logout': '退出后台',
  'user.login': '用户登录成功', 'user.login_failed': '用户登录失败', 'user.register': '用户注册', 'user.logout': '用户退出',
  'user.password': '用户修改密码', 'user.delete': '用户注销', 'oauth.login': '知乎授权登录', 'oauth.link': '绑定知乎账号',
}
function auditCategory(entry) {
  if (/fail|lock|invalid|denied/i.test(entry.action)) return 'failed'
  if (/login|logout/.test(entry.action)) return 'login'
  return 'account'
}
function renderAudit() {
  const visible = auditItems.filter(entry => auditFilter === 'all' || auditCategory(entry) === auditFilter)
  for (const button of $$('[data-audit-filter]')) button.setAttribute('aria-pressed', String(button.dataset.auditFilter === auditFilter))
  $('#audit-count').textContent = `显示 ${visible.length} / ${auditItems.length} 条`
  $('#audit-empty').classList.toggle('hidden', visible.length > 0)
  $('#audit-list').innerHTML = visible.map(entry => `<tr><td class="updated">${esc(new Date(entry.createdAt).toLocaleString('zh-CN'))}</td><td><strong>${esc(entry.username || '匿名 / 已删除')}</strong><div class="hint">${entry.subjectKind === 'admin' ? '后台账号' : '用户'}</div></td><td><span class="badge ${auditCategory(entry) === 'failed' ? 'blocked' : auditCategory(entry) === 'login' ? 'published' : ''}">${esc(AUDIT_LABELS[entry.action] || entry.action)}</span></td><td><code>${esc(entry.ip || '已清理')}</code></td><td class="audit-detail">${esc(entry.detail ? JSON.stringify(entry.detail) : '—')}</td></tr>`).join('')
}
async function loadAudit() {
  if (!can('admin')) return
  const token = getToken()
  try {
    const result = await api('/internal/admin/auth-audit?limit=100')
    if (token !== getToken()) return
    auditItems = result.entries
    renderAudit()
  } catch (error) { if (token === getToken()) { $('#audit-count').textContent = '读取失败'; showMsg(`认证审计加载失败：${error.message}`, false) } }
}

async function loadAll() {
  const token = getToken()
  try {
    await Promise.all([loadStats(), loadTopics(), loadHealth(), loadLogs(), loadAdmins(), loadConfig(), loadAudit(), loadUsers()])
  } catch (error) { if (token === getToken()) showMsg(error.message, false) }
}

async function refreshContent() {
  try { await Promise.all([loadStats(), loadTopics(), loadLogs()]) }
  catch (error) { if (getToken()) showMsg(`操作已提交，但刷新失败：${error.message}`, false) }
}

/* ---------- 账号管理 ---------- */
async function loadAdmins() {
  if (!can('admin')) return
  const token = getToken()
  try {
    const d = await api('/internal/admin/admins')
    if (token !== getToken()) return
    const tbody = $('#admins-list')
    tbody.innerHTML = ''
    $('#admins-empty').classList.toggle('hidden', d.admins.length > 0)
    const me = getUsername()
    for (const a of d.admins) {
      const tr = document.createElement('tr')
      const roleBadge = { admin: '<span class="role-badge admin">管理员</span>', editor: '<span class="role-badge editor">编辑</span>', viewer: '<span class="role-badge viewer">只读</span>' }[a.role]
      const statusBadge = a.disabled ? '<span class="badge blocked">已禁用</span>' : '<span class="badge published">正常</span>'
      const actions = []
      if (a.username !== me) {
        if (a.disabled) actions.push(`<button class="btn sm primary" data-action="enable" data-id="${a.id}">启用</button>`)
        else actions.push(`<button class="btn sm warn" data-action="disable" data-id="${a.id}">禁用</button>`)
        actions.push(`<button class="btn sm ghost" data-action="password" data-id="${esc(a.id)}" data-username="${esc(a.username)}">重置密码</button>`)
        actions.push(`<button class="btn sm danger" data-action="delete-admin" data-id="${a.id}" data-username="${esc(a.username)}">删除</button>`)
      } else {
        actions.push('<span class="self-tag">当前账号</span>')
      }
      tr.innerHTML = `<td><b>${esc(a.username)}</b></td><td>${roleBadge}</td><td>${statusBadge}</td><td>${esc(a.created_at?.slice(0,10) || '-')}</td><td>${esc(a.last_login_at?.slice(0,10) || '从未')}</td><td><div class="actions">${actions.join('')}</div></td>`
      tbody.appendChild(tr)
    }
  } catch (e) { showMsg('加载账号列表失败：' + e.message, false) }
}

async function createAdmin(e) {
  e.preventDefault()
  try {
    await api('/internal/admin/admins', { method: 'POST', body: JSON.stringify({ username: $('#new-username').value.trim(), password: $('#new-password').value, role: $('#new-role').value }) })
    showMsg('账号创建成功', true)
    $('#new-username').value = ''; $('#new-password').value = ''
    loadAdmins()
  } catch (e2) { showMsg(e2.message, false) }
  return false
}

async function updateAdmin(id, patch, feedback = null) {
  try {
    await api(`/internal/admin/admins/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(patch) })
    showMsg('账号已更新', true)
    void loadAdmins()
    return true
  } catch (error) {
    if (feedback) feedback.textContent = error.message
    else showMsg(error.message, false)
    return false
  }
}

let passwordTarget = null
function resetPassword(id, username) {
  passwordTarget = id
  $('#password-account').textContent = `账号：${username}`
  $('#password-feedback').textContent = ''
  $('#password-form').reset()
  $('#password-dialog').showModal()
}

async function submitPassword(event) {
  event.preventDefault()
  const id = passwordTarget
  const input = $('#reset-password')
  const button = $('#password-submit')
  if (!id || button.disabled) return
  const feedback = $('#password-feedback')
  feedback.classList.add('err')
  feedback.textContent = ''
  button.disabled = true
  try {
    if (await updateAdmin(id, { password: input.value }, feedback) && passwordTarget === id) $('#password-dialog').close()
  } finally { button.disabled = false }
}

function deleteAdmin(id, username) {
  if (!confirm(`确定删除账号「${username}」吗？该账号的所有会话将立即失效。`)) return
  api(`/internal/admin/admins/${id}`, { method: 'DELETE' }).then(() => { showMsg('已删除', true); loadAdmins() }).catch(e => showMsg(e.message, false))
}

async function setStatus(id, status, feedback = null) {
  try {
    await api(`/internal/topics/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify({ status }) })
    showMsg(status === 'draft' ? '已转为草稿' : statusNames[status], true)
    void refreshContent()
    return true
  } catch (error) {
    if (feedback) { feedback.textContent = error.message; feedback.classList.add('err') }
    else showMsg(error.message, false)
    return false
  }
}

/* ---------- 系统配置 ---------- */
const CONFIG_LABELS = {
  CHAT_PROVIDER_POLICY: ['追问服务与候补策略', '决定知乎直答和自配模型的主用顺序；只有明确启用时才在主用失败后候补'],
  ZHIHU_ACCESS_SECRET: ['知乎 Access Secret', '热榜、搜索、直答与真实话题内容的来源'],
  ZHIHU_OAUTH_APP_ID: ['知乎 OAuth App ID', '知乎登录的应用 ID'],
  ZHIHU_OAUTH_APP_KEY: ['知乎 OAuth App Key', '知乎登录的应用密钥'],
  ZHIHU_OAUTH_REDIRECT_URI: ['知乎 OAuth 回调地址', '必须为 HTTPS，且与开放平台登记的地址完全一致'],
  LLM_BASE_URL: ['大模型接口地址', 'OpenAI 兼容接口，需包含 /v1（如需要），生产环境必须为 HTTPS'],
  LLM_API_KEY: ['大模型 API Key', '用于生成追问回复'],
  LLM_MODEL: ['大模型名称', '例如 gpt-4o-mini，以服务商提供的模型名为准'],
  LLM_SYSTEM_PROMPT: ['追加表达风格提示词', '仅影响自配模型追问，可描述语气、篇幅和表达偏好；不能关闭来源与安全约束'],
  LLM_TEMPERATURE: ['温度', '0–2，默认 0.5；越低通常越稳定，越高通常越发散'],
  LLM_MAX_TOKENS: ['最大输出 Tokens', '128–8000，默认 1200；过小将可能导致回答被截断'],
  LLM_TIMEOUT_MS: ['请求超时（毫秒）', '5000–55000，默认 45000；超时或取消不会继续调用候补'],
  REVIEW_LLM_BASE_URL: ['接口地址', '审核模型使用的 OpenAI 兼容接口地址'],
  REVIEW_LLM_API_KEY: ['API Key', '审核模型的独立密钥'],
  REVIEW_LLM_MODEL: ['模型名称', '以审核模型服务商提供的名称为准'],
}
const SOURCE_TEXT = { admin: '已在后台设置', env: '来自服务器环境变量', none: '未配置' }
const CHAT_POLICY_OPTIONS = [
  ['llm_only', '模型优先，失败不自动候补（默认）'],
  ['zhihu_first', '知乎直答优先，失败时候补自配模型'],
  ['llm_first', '自配模型优先，失败时候补知乎直答'],
]
const CONFIG_GROUPS = [
  ['内容来源 · 知乎开放平台', name => name === 'ZHIHU_ACCESS_SECRET', '提供真实知乎内容：热榜、搜索、话题来源与可选的知乎直答；与账号登录无关。', 'https://developer.zhihu.com/profile', '创建 Access Secret', [
    '使用报名知乎账号登录「知乎数据开放平台」，按页面引导创建一条 Access Secret。',
    '确认已开通热榜、站内搜索和直答能力，并遵守对应调用额度与内容使用规则。',
    '保存后前往本页「联调与数据清理 → 完整联调」，验证热榜、搜索和来源字段。',
  ]],
  ['AI 生成与追问', name => name === 'CHAT_PROVIDER_POLICY' || (name.startsWith('LLM_') && !name.startsWith('REVIEW_')), '自配模型负责观点归纳，也可负责追问。候补仅适用于追问，不替代知乎热榜、搜索和话题来源。', 'https://platform.openai.com/api-keys', '申请模型 API Key', [
    '在模型服务商控制台创建 API Key，并确认已开通所需模型和可用额度。',
    '填写 OpenAI 兼容接口地址（通常以 /v1 结尾）、API Key 和准确的模型名称。',
    '选择追问主用服务；启用候补时，主用服务失败才会调用另一项已配置服务，可能产生两次请求费用。',
  ]],
  ['独立内容审核', name => name.startsWith('REVIEW_LLM_'), '仅用于自动运营的内容审核，不参与用户追问；使用独立模型，避免生成模型自审。', 'https://help.aliyun.com/zh/model-studio/get-api-key', '查看密钥申请说明', [
    '在所选模型服务商控制台创建独立 API Key，并取得兼容接口地址和模型名称。',
    '填写后前往「自动运营」测试审核接口；测试只发送虚构素材。',
    '确认服务条款允许发送知乎摘录，再在「自动运营」中启用独立审核。',
  ]],
  ['账号登录 · 知乎 OAuth', name => name.startsWith('ZHIHU_OAUTH_'), '仅用于用户通过知乎账号登录或绑定；与知乎数据接口分开授权，此功能可选。', 'https://developer.zhihu.com/docs?key=zhihu_cli', '查看 OAuth 官方配置说明', [
    '按官方指南「2.2 如何接入 OAuth」在黑客松项目中获取 App ID 和 OAuth App Key，并配置回调地址。',
    '将站点公开地址加上 /login/zhihu，填入平台的 OAuth 回调地址白名单，并确保与后台配置完全一致。',
    '依次填写 App ID、App Key 与回调地址。仅保存本站配置不会自动开通平台权限。',
  ]],
]

function configGuide(heading, description, url, action, steps) {
  const id = `config-guide-${CONFIG_GROUPS.findIndex(group => group[0] === heading)}`
  return `<details class="config-guide" id="${id}"><summary><span><strong>在哪里申请？</strong><small>${esc(description)}</small></span><span class="guide-action">申请与配置 <span aria-hidden="true">→</span></span></summary><div class="guide-body"><div class="actions"><a class="btn sm primary" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(action)} <span aria-hidden="true">↗</span></a>${heading.includes('知乎') ? '<a class="btn sm ghost" href="https://rcnmkynuc7as.feishu.cn/wiki/WrJswoU8EiFbkzkzSuWcl9iDnom" target="_blank" rel="noopener noreferrer">黑客松技术指南 ↗</a>' : ''}</div><ol>${steps.map(step => `<li>${esc(step)}</li>`).join('')}</ol><p class="hint">如平台页面未开放注册或申请入口，请通过赛事官方小助手或技术支持渠道获取权限，本站无法代为申请。</p></div></details>`
}

async function loadConfig() {
  if (!can('admin')) return
  const token = getToken()
  try {
    const d = await api('/internal/admin/config')
    if (token !== getToken()) return
    const previous = configDrafts($('#config-list'))
    const advanced = $('#config-list [data-chat-settings]')?.open ?? false
    const activeName = document.activeElement?.closest?.('.config-form')?.dataset.configName
    const guides = new Map($$('.config-guide').map(guide => [guide.id, guide.open]))
    configItems = d.items
    $('#config-key-warning').classList.toggle('hidden', d.secretKeyConfigured)
    const renderItem = item => {
      const [label, desc] = CONFIG_LABELS[item.name] ?? [item.name, '']
      const state = item.configured ? `<span class="state on">${esc(SOURCE_TEXT[item.source] || '已配置')}</span>` : `<span class="state off">${SOURCE_TEXT.none}</span>`
      const input = item.secret ? 'password' : 'text'
      const placeholder = item.name === 'ZHIHU_OAUTH_REDIRECT_URI' ? `${location.origin}/login/zhihu` : item.secret ? (item.configured ? '已配置，留空保持不变；输入新密钥可替换' : '输入密钥') : (item.configured ? '已配置，留空保持不变；输入新值可替换' : '输入值')
      const chatValue = d.chatSettings?.[item.name]
      const control = item.name === 'CHAT_PROVIDER_POLICY'
        ? `<select id="config-input-${esc(item.name)}" name="value" data-saved-value="${esc(d.chatProviderPolicy)}">${CHAT_POLICY_OPTIONS.map(([value, label]) => `<option value="${value}"${value === d.chatProviderPolicy ? ' selected' : ''}>${esc(label)}</option>`).join('')}</select>`
        : chatValue !== undefined
          ? item.name === 'LLM_SYSTEM_PROMPT'
            ? `<textarea id="config-input-${esc(item.name)}" name="value" data-saved-value="${esc(chatValue)}" maxlength="2000" rows="3" placeholder="留空使用默认风格，例如：回答控制在三段以内，多使用生活化例子。">${esc(chatValue)}</textarea>`
            : `<input id="config-input-${esc(item.name)}" type="number" name="value" data-saved-value="${esc(chatValue)}" value="${esc(chatValue)}" ${item.name === 'LLM_TEMPERATURE' ? 'min="0" max="2" step="0.1"' : item.name === 'LLM_MAX_TOKENS' ? 'min="128" max="8000" step="1"' : 'min="5000" max="55000" step="1000"'} />`
          : `<input id="config-input-${esc(item.name)}" type="${input}" name="value" ${item.value === undefined ? '' : `data-saved-value="${esc(item.value)}" value="${esc(item.value)}"`} placeholder="${esc(placeholder)}" autocomplete="${item.secret ? 'new-password' : 'off'}" maxlength="2000" />`
      return `
        <div class="config-item" data-name="${esc(item.name)}">
          <div><div class="name">${esc(label)}</div><div class="desc">${esc(desc)}</div></div>
          ${state}
          <div class="config-form" data-config-name="${esc(item.name)}" data-secret="${item.secret}">
            <label class="sr-only" for="config-input-${esc(item.name)}">${esc(label)}</label>
            ${control}
            ${item.source === 'admin' ? `<button type="button" class="btn sm ghost" data-clear="${esc(item.name)}">清除后台设置</button>` : ''}
          </div>
        </div>`
    }
    const groups = [...CONFIG_GROUPS, ['其他配置', name => !CONFIG_GROUPS.some(([, matches]) => matches(name))]]
    $('#config-list').innerHTML = groups.map(([heading, matches, hint, url, action, steps]) => {
      const items = d.items.filter(item => matches(item.name))
      const standard = items.filter(item => !['LLM_SYSTEM_PROMPT', 'LLM_TEMPERATURE', 'LLM_MAX_TOKENS', 'LLM_TIMEOUT_MS'].includes(item.name))
      const advancedItems = items.filter(item => !standard.includes(item))
      const advancedSection = advancedItems.length ? `<details class="chat-settings" data-chat-settings${advanced ? ' open' : ''}><summary><strong>高级模型参数</strong><small>仅影响自配模型追问；默认值可直接使用</small><span aria-hidden="true">展开 / 收起</span></summary>${advancedItems.map(renderItem).join('')}</details>` : ''
      return items.length ? `<section class="config-group" data-config-group="${esc(heading)}"><h3 class="config-group-title">${heading}</h3>${steps ? configGuide(heading, hint, url, action, steps) : hint ? `<p class="hint config-group-hint">${esc(hint)}</p>` : ''}${standard.map(renderItem).join('')}${advancedSection}<div class="config-group-actions"><span class="config-group-status hint" role="status"></span><button type="button" class="btn ghost" data-save-group="${esc(heading)}">保存本组</button></div></section>` : ''
    }).join('')
    if (!d.items.find(item => item.name === 'ZHIHU_OAUTH_REDIRECT_URI')?.configured) {
      const callback = $('#config-input-ZHIHU_OAUTH_REDIRECT_URI')
      callback.value = `${location.origin}/login/zhihu`
      callback.dataset.suggested = 'true'
    }
    for (const { name, value } of previous) {
      const input = $(`#config-input-${name}`)
      if (!input) continue
      input.value = value
      delete input.dataset.suggested
    }
    for (const [id, open] of guides) { const guide = $(`#${id}`); if (guide) guide.open = open }
    if (activeName) $(`#config-input-${activeName}`)?.focus({ preventScroll: true })
    syncConfigDraftState()
  } catch (error) { if (token === getToken()) showMsg('加载系统配置失败：' + error.message, false) }
}

const opsFields = ['storageAuthorized', 'reviewSharingAuthorized', 'reviewEnabled', 'enabled', 'autoPublish']
const opsPath = '/internal/admin/operations'
let operationsLoading = false
let operationsView = null

function opsMessage(message, error = false) {
  const el = $('#operations-feedback')
  el.textContent = message
  el.classList.toggle('err', error)
}

function syncScheduleFields() {
  const form = $('#operations-form')
  const interval = form.elements.scheduleMode.value === 'interval'
  $('#operations-fixed-row').hidden = interval
  $('#operations-interval-row').hidden = !interval
  form.elements.at.disabled = interval
  form.elements.intervalMinutes.disabled = !interval
}

function showOperations(result) {
  operationsView = result
  const { settings, capabilities, source, lastRun, dailyBusy, nextIntervalAt } = result
  const form = $('#operations-form')
  for (const key of opsFields) form.elements[key].checked = settings[key]
  for (const key of ['at', 'count', 'category', 'scheduleMode', 'intervalMinutes']) form.elements[key].value = settings[key]
  syncScheduleFields()
  form.hidden = false
  $('#operations-source').textContent = source === 'admin' ? '来自后台设置' : '来自默认值或服务器配置'
  const states = [
    ['知乎开放平台', capabilities.zhihuConfigured, '已配置', '未配置'],
    ['生成与追问', capabilities.modelConfigured || capabilities.zhihuConfigured, capabilities.modelConfigured ? '自配模型' : '将尝试知乎直答', '未配置'],
    ['独立审核接口', capabilities.reviewConfigured, '已配置', '未配置'],
    ['任务进程', capabilities.schedulerRunning, '运行中', '未启动'],
  ]
  $('#operations-capabilities').innerHTML = states.map(([label, on, positive, negative]) => `<div><dt>${label}</dt><dd data-state="${on ? 'on' : 'off'}">${on ? positive : negative}</dd></div>`).join('')
  const stamp = value => value?.replace('T', ' ') || ''
  const next = nextIntervalAt ? new Date(nextIntervalAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false }) : ''
  const dates = [dailyBusy && '本批正在运行', lastRun?.completed_slot && `上次完成：${stamp(lastRun.completed_slot)}（北京时间）`,
    !dailyBusy && next && `最早下次运行：${next}（北京时间）`, lastRun?.last_error && `最近失败：${lastRun.last_error}`].filter(Boolean)
  $('#operations-last-run').textContent = dates.join(' · ') || '暂无定时任务记录。配置状态不代表真实联调通过。'
  $('#operations-review-check').disabled = !capabilities.reviewConfigured
}

async function loadOperations() {
  if (!can('admin')) return
  const token = getToken()
  try {
    const result = await api(opsPath)
    if (token === getToken()) showOperations(result)
  } catch (error) { if (token === getToken()) opsMessage(error.message, true) }
}

async function saveOperations(event) {
  event.preventDefault()
  if (operationsLoading) return
  const form = event.currentTarget
  const settings = Object.fromEntries(opsFields.map(key => [key, form.elements[key].checked]))
  const previous = operationsView?.settings
  if (settings.autoPublish && !previous?.autoPublish && !confirm('启用后，未来符合规则的定时话题将自动发布给所有用户。确定开启？')) return
  const token = getToken()
  operationsLoading = true
  $('#operations-save').disabled = true
  opsMessage('正在保存…')
  try {
    const scheduleMode = form.elements.scheduleMode.value
    const data = await api(opsPath, { method: 'PUT', body: JSON.stringify({ ...settings, scheduleMode,
      at: scheduleMode === 'fixed' ? form.elements.at.value : previous?.at ?? '08:00',
      intervalMinutes: scheduleMode === 'interval' ? Number(form.elements.intervalMinutes.value) : previous?.intervalMinutes ?? 60,
      count: Number(form.elements.count.value), category: form.elements.category.value }) })
    if (token !== getToken()) return
    showOperations(data)
    opsMessage('已保存，即刻生效。')
    void loadHealth()
  } catch (error) { if (token === getToken()) opsMessage(error.message, true) }
  finally { operationsLoading = false; $('#operations-save').disabled = false }
}

async function checkOperationsReviewer() {
  const button = $('#operations-review-check')
  const token = getToken()
  button.disabled = true
  opsMessage('正在用虚构素材测试审核接口，不读取知乎或用户数据…')
  try {
    await api(`${opsPath}/review-check`, { method: 'POST' })
    if (token === getToken()) opsMessage('审核接口已连通，并通过结构化响应检查。')
  } catch (error) { if (token === getToken()) opsMessage(error.message, true) }
  finally { button.disabled = !operationsView?.capabilities.reviewConfigured }
}

/* ---------- 上游联调自检与游客清理（系统配置面板内的操作区） ---------- */
const CHECK_TEXT = { PASS: '通过', FAIL: '未通过', SKIP: '跳过' }

async function runUpstreamCheck(generation) {
  const list = $('#upstream-results')
  const buttons = document.querySelectorAll('[data-check]')
  buttons.forEach(button => { button.disabled = true })
  list.innerHTML = '<li>正在联调，最多约 50 秒，请不要关闭页面…</li>'
  try {
    const d = await api('/internal/admin/upstream-check', { method: 'POST', body: JSON.stringify({ generation }) })
    const checks = d.checks ?? []
    // 全部跳过等于什么都没验证：不能报“通过”，要提示先配置密钥。
    const failed = checks.filter(check => check.status === 'FAIL').length
    const passed = checks.filter(check => check.status === 'PASS').length
    list.innerHTML = checks.map(check => `<li class="${check.status.toLowerCase()}"><b>${esc(check.code)}</b>${CHECK_TEXT[check.status] ?? esc(check.status)} · ${esc(check.detail)}${check.fix ? `<br><span class="fix">修复：${esc(check.fix)}</span>` : ''}</li>`).join('')
    if (failed) showMsg(`联调有 ${failed} 项未通过，请查看下方说明`, false)
    else if (!passed) showMsg('没有实际联调的项目：请先保存知乎或模型密钥', false)
    else showMsg(`联调通过（${passed} 项通过${checks.length > passed ? `，${checks.length - passed} 项跳过` : ''}）`, true)
  } catch (error) {
    list.innerHTML = ''
    showMsg(error.message, false)
  } finally { buttons.forEach(button => { button.disabled = false }) }
}

async function guestCleanup(apply) {
  if (apply && (!cleanupPreviewReady || !confirm('确定执行清理吗？系统将重新检查清理范围并删除符合条件的游客记录，不可恢复。'))) return
  const token = getToken()
  const out = $('#guest-cleanup-result')
  const buttons = $$('[data-cleanup]')
  cleanupPreviewReady = false
  buttons.forEach(button => { button.disabled = true })
  out.classList.remove('err')
  out.textContent = apply ? '正在清理…' : '正在预览…'
  try {
    const r = await api('/internal/admin/guest-cleanup', { method: 'POST', body: JSON.stringify({ apply }) })
    if (token !== getToken()) return
    cleanupPreviewReady = !apply && (r.guests > 0 || r.expiredSessions > 0)
    const what = `${r.guests} 条游客记录（表态 ${r.stances} 条、追问 ${r.messages} 条），过期会话 ${r.expiredSessions} 条`
    if (!r.guests && !r.expiredSessions) out.textContent = '没有可清理的记录。'
    else out.textContent = apply ? `已清理：${what}。` : `预览：${what}。确认后才能执行清理。`
    if (apply) void loadStats().catch(() => {})
  } catch (error) {
    if (token === getToken()) { out.textContent = error.message; out.classList.add('err') }
  } finally {
    buttons.forEach(button => { button.disabled = button.dataset.cleanup === 'apply' && !cleanupPreviewReady })
  }
}

/** 自动清理的时间与宽限期由服务器环境变量决定，打开面板时读取实际值。 */
async function loadCleanupRule() {
  const desc = $('#guest-cleanup-desc')
  try {
    const { guestCleanup: rule } = await api('/internal/jobs')
    if (!rule?.enabled) { desc.textContent = '自动清理当前已关闭（GUEST_CLEANUP_ENABLED=0），仍可在此预览或手动执行。'; return }
    desc.textContent = `每天 ${rule.at} 自动执行：只清理未注册、未绑定知乎，且会话已全部过期超过 ${rule.graceDays} 天的游客；仍有有效分享链接的游客会保留。可先预览再手动执行。`
  } catch { /* 规则说明读不到时保留默认文案，不影响操作 */ }
}

const CONFIG_SETS = [
  { title: '账号登录 · 知乎 OAuth', keys: ['ZHIHU_OAUTH_APP_ID', 'ZHIHU_OAUTH_APP_KEY', 'ZHIHU_OAUTH_REDIRECT_URI'] },
  { title: 'AI 生成与追问', keys: ['LLM_BASE_URL', 'LLM_API_KEY', 'LLM_MODEL'] },
  { title: '独立内容审核', keys: ['REVIEW_LLM_BASE_URL', 'REVIEW_LLM_API_KEY', 'REVIEW_LLM_MODEL'] },
]

function configFeedback(message, error = false) {
  const feedback = $('#config-feedback')
  feedback.textContent = message
  feedback.classList.toggle('err', error)
}

function configDraft(row) {
  const input = row.querySelector('[name="value"]')
  const name = row.dataset.configName
  const value = input.value.trim()
  return input.dataset.suggested !== 'true' && (value || name === 'LLM_SYSTEM_PROMPT') && value !== (input.dataset.savedValue ?? '')
    ? { name, value }
    : null
}

function configDrafts(scope) {
  return $$('.config-form', scope).map(configDraft).filter(Boolean)
}

function syncConfigDraftState() {
  let total = 0
  for (const row of $$('#config-list .config-form')) {
    const dirty = Boolean(configDraft(row))
    row.classList.toggle('has-draft', dirty)
    if (dirty) total++
  }
  for (const group of $$('#config-list [data-config-group]')) {
    const count = group.querySelectorAll('.config-form.has-draft').length
    group.querySelector('.config-group-status').textContent = count ? `${count} 项待保存` : '仅提交已填写或已修改的项目；其余保持原值。'
    group.querySelector('[data-save-group]').disabled = configSaving || !count
  }
  $('#config-pending-count').textContent = total ? `（${total}）` : ''
  for (const button of $$('[data-save-config]')) button.disabled = configSaving || !total
}

function validateConfigDraft(items) {
  const drafts = new Map(items.map(item => [item.name, item.value]))
  const configured = new Set(configItems.filter(item => item.configured).map(item => item.name))
  for (const group of CONFIG_SETS) {
    if (!group.keys.some(name => drafts.has(name))) continue
    const missing = group.keys.filter(name => !drafts.has(name) && !configured.has(name))
    if (missing.length) {
      const names = missing.map(name => CONFIG_LABELS[name]?.[0] ?? name).join('、')
      throw new Error(`${group.title}需要完整配置，请补充：${names}。空白项表示保留已有配置，不代表已配置。`)
    }
  }
  if (drafts.has('ZHIHU_OAUTH_REDIRECT_URI')) {
    const callback = drafts.get('ZHIHU_OAUTH_REDIRECT_URI')
    try {
      const url = new URL(callback)
      if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) throw new Error()
    } catch { throw new Error('知乎 OAuth 回调地址必须使用 HTTPS，且不能包含凭证、查询参数或片段。') }
  }
}

async function saveConfig(groupName = null) {
  if (configSaving) return
  const scope = groupName ? $(`#config-list [data-config-group="${groupName}"]`) : $('#config-list')
  const items = configDrafts(scope)
  const oauthInput = $('#config-input-ZHIHU_OAUTH_REDIRECT_URI')
  if (oauthInput.dataset.suggested === 'true' && oauthInput.value.trim() && items.some(item => item.name.startsWith('ZHIHU_OAUTH_'))) {
    items.push({ name: 'ZHIHU_OAUTH_REDIRECT_URI', value: oauthInput.value.trim() })
  }
  if (!items.length) {
    configFeedback(groupName ? '本组没有需要保存的修改；空白项会保持原值。' : '请先填写需要保存的配置，再点击“保存全部配置”。')
    return
  }
  configSaving = true
  syncConfigDraftState()
  for (const clear of $$('#config-list [data-clear]')) clear.disabled = true
  configFeedback(`正在保存 ${items.length} 项配置…`)
  try {
    validateConfigDraft(items)
    const token = getToken()
    const result = await api('/internal/admin/config', { method: 'PUT', body: JSON.stringify({ items }) })
    if (token !== getToken()) return
    for (const item of items) {
      const input = $(`#config-input-${item.name}`)
      if (input.dataset.savedValue !== undefined) input.dataset.savedValue = item.value
      else if (input.value.trim() === item.value) input.value = ''
    }
    showMsg(`已保存 ${result.saved} 项配置，下一次请求即生效`, true)
    await Promise.all([loadConfig(), loadHealth()])
    if (token !== getToken()) return
    const remaining = configDrafts($('#config-list')).length
    configFeedback(`保存成功：本次共 ${result.saved} 项。${remaining ? `另有 ${remaining} 项未提交，内容已保留。` : ''}请使用下方“上游联调自检”验证真实连接。`)
  } catch (error) {
    configFeedback(`保存未完成：${error.message} 已填写内容仍保留。服务端校验失败时不会写入任何修改；如遇网络中断，请刷新核对状态后重试。`, true)
  } finally {
    configSaving = false
    syncConfigDraftState()
    for (const clear of $$('#config-list [data-clear]')) clear.disabled = false
  }
}

async function clearConfig(name) {
  if (configSaving) return
  if (!confirm(`确定清除「${name}」的后台设置吗？将回落到服务器环境变量（如有）。`)) return
  try {
    await api(`/internal/admin/config/${encodeURIComponent(name)}`, { method: 'DELETE' })
    showMsg('已清除后台设置', true)
    void loadConfig()
    void loadHealth()
  } catch (e) { showMsg(e.message, false) }
}

/* 新建话题表单 */
let stanceCount = 0
function syncCreateFields() {
  const zhihu = $('#provenance-select').value === 'zhihu'
  $('#storage-row').classList.toggle('hidden', !zhihu)
  $('#create-form [name="storageAuthorized"]').required = zhihu
  $('#create-btn').textContent = $('#status-select').value === 'published' ? '发布话题' : '保存草稿'
}

function syncStanceFields() {
  const stances = $$('#stances [data-stance]')
  let total = 0
  stances.forEach((block, index) => {
    block.querySelector('h3').textContent = `观点 ${index + 1}`
    block.querySelector('[data-remove-stance]').disabled = stances.length <= 2
    total += Number(block.querySelector('[data-share]').value) || 0
  })
  $('#add-stance-btn').disabled = stances.length >= 5
  $('#create-weight').textContent = `权重合计：${total.toLocaleString('zh-CN', { maximumFractionDigits: 2 })} / 100%`
}

function addStance(focus = false) {
  if ($$('#stances [data-stance]').length >= 5) return
  const i = stanceCount++
  const block = document.createElement('section')
  block.dataset.stance = String(i)
  block.className = 'stance-block'
  block.innerHTML = `
    <div class="panel-head"><h3>观点</h3><button type="button" class="btn sm ghost" data-remove-stance>移除</button></div>
    <div class="two">
      <div class="form-row"><label for="sid-${i}">观点 ID</label><input id="sid-${i}" name="sid_${i}" value="${i < 26 ? String.fromCharCode(i + 97) : `stance-${i + 1}`}" required maxlength="50" pattern="[a-zA-Z0-9_\\-]+" /></div>
      <div class="form-row"><label for="label-${i}">观点名称</label><input id="label-${i}" name="label_${i}" required maxlength="50" /></div>
    </div>
    <div class="form-row"><label for="claim-${i}">核心主张</label><textarea id="claim-${i}" name="claim_${i}" required maxlength="1000" rows="2"></textarea></div>
    <div class="form-row"><label for="evidence-${i}">依据</label><textarea id="evidence-${i}" name="evidence_${i}" required maxlength="2000" rows="2"></textarea></div>
    <div class="two">
      <div class="form-row"><label for="share-${i}">样本权重（%）</label><input id="share-${i}" name="share_${i}" data-share type="number" min="0" max="100" step="any" required /></div>
      <div class="form-row"><label for="axis-${i}">倾向</label><select id="axis-${i}" name="axis_${i}"><option value="for">支持</option><option value="against">反对</option><option value="mixed">看情况</option></select></div>
    </div>
    <div class="form-row"><label for="sources-${i}">来源 <span class="hint">每行一条 JSON</span></label><textarea id="sources-${i}" name="sources_${i}" placeholder='{"id":"s1","author":"作者","votes":0,"excerpt":"回答摘要","url":"https://www.zhihu.com/question/123/answer/456"}' required rows="2"></textarea></div>`
  $('#stances').appendChild(block)
  syncStanceFields()
  if (focus) $(`#label-${i}`).focus()
}

function resetCreateForm() {
  $('#create-form').reset()
  $('#stances').replaceChildren()
  stanceCount = 0
  addStance()
  addStance()
  syncCreateFields()
}

async function submitCreate(event) {
  event.preventDefault()
  const button = $('#create-btn')
  if (button.disabled) return
  const f = new FormData(event.target)
  const stances = []
  for (const block of $$('#stances [data-stance]')) {
    const i = block.dataset.stance
    let sources
    try { sources = f.get(`sources_${i}`).trim().split('\n').filter(line => line.trim()).map(line => JSON.parse(line)) }
    catch { showMsg(`观点 ${stances.length + 1} 的来源 JSON 格式错误`, false); block.querySelector(`[name="sources_${i}"]`).focus(); return }
    stances.push({
      id: f.get(`sid_${i}`), label: f.get(`label_${i}`), claim: f.get(`claim_${i}`),
      evidence: f.get(`evidence_${i}`), share: Number(f.get(`share_${i}`)), axis: f.get(`axis_${i}`), sources,
    })
  }
  const sum = stances.reduce((n, s) => n + s.share, 0)
  if (Math.abs(sum - 100) > 0.1) { showMsg(`权重总和为 ${sum}，必须为 100%`, false); return }
  const topic = {
    id: f.get('id'), title: f.get('title'), category: f.get('category'), heat: f.get('heat'),
    hook: f.get('hook'), intro: f.get('intro'), answerCount: Number(f.get('answerCount')),
    stances, suggestions: f.get('suggestions').split('\n').map(s => s.trim()).filter(Boolean),
  }
  const payload = { topic, provenance: f.get('provenance'), reviewed: true, storageAuthorized: f.get('storageAuthorized') === 'on', status: f.get('status') }
  button.disabled = true
  try {
    const r = await api('/internal/topics', { method: 'POST', body: JSON.stringify(payload) })
    showMsg(r.status === 'published' ? `已发布「${topic.title}」` : `已保存草稿「${topic.title}」`, true)
    resetCreateForm()
    topicFilter = r.status === 'published' ? 'published' : 'draft'
    $('#topic-search').value = ''
    location.hash = 'topics'
    await refreshContent()
  } catch (error) { showMsg(error.message, false) }
  finally { button.disabled = false }
}

let modelReviewState = null
let modelReviewBusy = false
const autoHoldLabels = {
  AUTOMATION_NOT_READY: '配置未就绪', STALE_BATCH: '批次已过期', DRAFT_CHANGED: '话题已修改',
  MANUAL_OVERRIDE: '人工已接管', MODEL_FLAGGED: '模型标记需复核', MODEL_FAILED: '模型审核失败',
  EDITORIAL_CHECK: '敏感主题需人工核对', INSUFFICIENT_VIEWS: '不同观点不足',
  INSUFFICIENT_ORIGINAL_ANSWERS: '不同原始回答不足', INVALID_TOPIC: '话题结构未通过检查',
}
function autoPublicationLabel(status, reason) {
  if (status === 'waiting') return '等待自动发布检查'
  if (status === 'published') return '曾自动发布'
  if (status === 'held') return '未自动发布：' + (autoHoldLabels[reason] ?? '待人工核对')
  return ''
}
const modelIssueLabels = { source_support: '依据不足', misrepresentation: '可能曲解原意', sample_weight: '样本口径', editorial_risk: '编辑风险' }
const modelErrorLabels = {
  REVIEW_BAD_CONFIG: '审核模型配置不完整或地址无效。', REVIEW_TIMEOUT: '审核超时，可重新送审。',
  REVIEW_UPSTREAM: '审核接口暂不可用，请检查配置或稍后重试。', REVIEW_INVALID_RESULT: '审核接口返回的格式或引用无效，未采纳结果。',
  REVIEW_DISABLED: '当前已停用审核或已撤回授权。',
  REVIEW_INTERRUPTED: '上次审核中断，请手动重试。',
}

function renderModelReview(state) {
  const { review, reviewCapability, status, provenance, autoPublication } = state
  $('#model-auto-publication').textContent = autoPublicationLabel(autoPublication?.status, autoPublication?.reason)
  const badge = $('#model-review-status')
  const key = reviewStatusKey(review?.status)
  badge.className = `badge review-badge review-${key}`
  badge.textContent = reviewStatusNames[key] || (provenance === 'zhihu' ? '未送审' : '不适用')
  $('#model-review-capability').textContent = provenance !== 'zhihu' ? '只审核公共知乎草稿。' : reviewCapabilityText(reviewCapability)
  const stamp = review?.updatedAt && new Date(review.updatedAt)
  $('#model-review-meta').textContent = [review?.model, stamp && !Number.isNaN(stamp.getTime()) ? stamp.toLocaleString('zh-CN') : ''].filter(Boolean).join(' · ')
  $('#model-review-summary').textContent = review?.summary || ''
  const issueList = $('#model-review-issues')
  issueList.replaceChildren()
  for (const issue of review?.issues ?? []) {
    const row = document.createElement('li')
    const title = document.createElement('strong')
    title.textContent = `${issue.severity === 'high' ? '高优先级' : '提示'} · ${modelIssueLabels[issue.category] || '待复核'}`
    const body = document.createElement('p')
    body.textContent = issue.explanation
    row.append(title, body)
    if (issue.sourceIds?.length) {
      const refs = document.createElement('p')
      refs.className = 'hint'
      refs.textContent = `来源 ID：${issue.sourceIds.join('、')}`
      row.append(refs)
    }
    issueList.append(row)
  }
  $('#model-review-error').textContent = review?.error ? modelErrorLabels[review.error] ?? '审核未完成，可重新送审。' : ''
  const submit = $('#model-review-submit')
  submit.hidden = !(provenance === 'zhihu' && status === 'draft' && can('editor') && reviewCapability?.enabled && reviewCapability?.configured) || pendingReview(state)
  submit.textContent = review ? '重新送审' : '送审'
  $('#model-review-refresh').hidden = !pendingReview(state)
  for (const button of [submit, $('#model-review-refresh')]) button.disabled = modelReviewBusy
}

async function updateModelReview(send) {
  if (!previewId || !modelReviewState || modelReviewBusy) return
  const id = previewId, sequence = previewSequence, token = getToken()
  const matches = () => token === getToken() && id === previewId && sequence === previewSequence
  modelReviewBusy = true
  renderModelReview(modelReviewState)
  const feedback = $('#model-review-feedback')
  feedback.classList.remove('err')
  feedback.textContent = send ? '正在提交…' : '正在读取…'
  try {
    const response = await api(`/internal/topics/${encodeURIComponent(id)}${send ? '/review' : ''}`, send ? { method: 'POST' } : undefined)
    if (!matches()) return
    modelReviewState = { ...modelReviewState, ...response }
    const item = topicItems.find(t => t.id === id)
    if (item) {
      item.review_status = response.review?.status ?? null
      if (!send) {
        item.status = response.status
        item.auto_publish_status = response.autoPublication?.status ?? null
        item.auto_publish_reason = response.autoPublication?.reason ?? null
      }
    }
    if (!send && response.status === 'published') $('#preview-publish').hidden = true
    renderTopics()
    feedback.textContent = send ? '已加入审核队列，可稍后刷新结果。' : '审核状态已更新。'
  } catch (error) {
    if (matches()) { feedback.classList.add('err'); feedback.textContent = error.message }
  } finally {
    if (matches()) { modelReviewBusy = false; renderModelReview(modelReviewState) }
  }
}

let previewId = null
let previewSequence = 0
async function previewTopic(id) {
  const sequence = ++previewSequence
  const token = getToken()
  try {
    const state = await api(`/internal/topics/${encodeURIComponent(id)}`)
    const { topic, status, provenance } = state
    if (token !== getToken() || sequence !== previewSequence) return
    const root = $('#preview-content')
    root.replaceChildren()
    const stanceRoot = $('#preview-stances')
    stanceRoot.replaceChildren()
    const add = (tag, text, parent = root, className = '') => {
      const el = document.createElement(tag)
      el.textContent = text
      if (className) el.className = className
      parent.appendChild(el)
      return el
    }
    const isZhihu = provenance === 'zhihu'
    add('h3', topic.title)
    add('p', `${topic.category} · ${isZhihu ? '知乎来源' : '演示样例'} · ${statusNames[status] || '状态未知'}`, root, 'meta')
    add('p', topic.hook, root, 'hook')
    add('p', topic.intro)
    for (const stance of topic.stances) {
      const block = add('div', '', stanceRoot, 'stance')
      const heading = add('h4', stance.label, block)
      add('span', `样本覆盖权重 ${stance.share}%`, heading, 'weight')
      add('p', stance.claim, block)
      add('p', `依据：${stance.evidence}`, block)
      for (const source of stance.sources) {
        const link = add('a', `${source.author}${isZhihu && source.votes > 0 ? ` · ${source.votes} 人赞同` : ''}：${source.excerpt}`, block, 'source')
        if (isZhihu) add('span', `来源 ${source.id}`, link, 'source-ref')
        link.href = source.url
        link.target = '_blank'
        link.rel = 'noopener noreferrer'
      }
    }
    previewId = id
    modelReviewState = state
    modelReviewBusy = false
    $('#model-review-feedback').textContent = ''
    renderModelReview(state)
    const publish = $('#preview-publish')
    publish.hidden = !can('admin') || !['draft', 'blocked'].includes(status)
    publish.textContent = status === 'blocked' ? '确认审核并恢复' : '确认审核并发布'
    $('#preview-title').textContent = publish.hidden ? '话题预览' : '话题审核'
    $('#preview-feedback').textContent = ''
    $('#preview-panel').showModal()
    $('#preview-body').scrollTop = 0
  } catch (error) { if (token === getToken()) showMsg(error.message, false) }
}

async function refreshTopics(event) {
  event.preventDefault()
  const button = $('#refresh-btn')
  const output = $('#refresh-result')
  if (button.disabled) return
  button.disabled = true
  output.classList.remove('err')
  output.textContent = '正在检索热榜和生成草稿，请稍候…'
  try {
    const result = await api('/internal/topics/refresh', { method: 'POST', body: JSON.stringify({ storageAuthorized: $('#refresh-authorized').checked, category: $('#refresh-category').value }) })
    output.textContent = `新增 ${result.created.length} 条草稿，已有 ${result.skipped.length} 条，失败 ${result.errors.length} 条。`
    topicFilter = 'draft'
    $('#topic-search').value = ''
    await refreshContent()
  } catch (error) { output.classList.add('err'); output.textContent = error.message }
  finally { button.disabled = false }
}

$('#login-form').addEventListener('submit', doLogin)
$('#create-form').addEventListener('submit', submitCreate)
$('#admin-create-form').addEventListener('submit', createAdmin)
$('#refresh-form').addEventListener('submit', refreshTopics)
$('#password-form').addEventListener('submit', submitPassword)
$('#logout-btn').addEventListener('click', () => void logout())
$('#refresh-all-btn').addEventListener('click', async event => {
  const button = event.currentTarget
  button.disabled = true
  button.textContent = '刷新中…'
  try { await loadAll(); showMsg('后台数据已刷新', true) }
  finally { button.disabled = false; button.textContent = '刷新数据' }
})
$('#audit-refresh').addEventListener('click', () => void loadAudit())
$('#users-refresh').addEventListener('click', () => void loadUsers())
$('[data-user-filter]').parentElement.addEventListener('click', event => {
  const button = event.target.closest('[data-user-filter]')
  if (button) { userFilter = button.dataset.userFilter; void loadUsers() }
})
$('#user-search').addEventListener('input', () => { clearTimeout(userSearchTimer); userSearchTimer = setTimeout(() => void loadUsers(), 250) })
$('#users-list').addEventListener('click', async event => {
  const button = event.target.closest('[data-user-detail]')
  if (!button) return
  try {
    const result = await api(`/internal/admin/users?${new URLSearchParams({ query: button.dataset.userDetail })}`)
    const user = result.users.find(item => item.id === button.dataset.userDetail)
    if (user) showUserDetail(user)
    else showMsg('用户不存在，可能已被删除', false)
  } catch (error) { showMsg(error.message, false) }
})
$('#user-detail-close').addEventListener('click', () => $('#user-detail-dialog').close())
$('#user-detail-dialog').addEventListener('close', () => { userDetailId = null })
$('#user-revoke').addEventListener('click', () => void manageUser('revoke'))
$('#user-unlink').addEventListener('click', () => void manageUser('unlink'))
$('#user-delete').addEventListener('click', () => void manageUser('delete'))
$('[data-audit-filter]').parentElement.addEventListener('click', event => {
  const button = event.target.closest('[data-audit-filter]')
  if (button) { auditFilter = button.dataset.auditFilter; renderAudit() }
})
document.addEventListener('click', event => {
  const card = event.target.closest('[data-dashboard-filter]')
  if (card) { topicFilter = card.dataset.dashboardFilter; location.hash = 'topics'; renderTopics() }
})
$('#add-stance-btn').addEventListener('click', () => addStance(true))
$('#stances').addEventListener('input', event => { if (event.target.matches('[data-share]')) syncStanceFields() })
$('#stances').addEventListener('click', event => {
  const button = event.target.closest('[data-remove-stance]')
  if (!button || $$('#stances [data-stance]').length <= 2) return
  button.closest('[data-stance]').remove()
  syncStanceFields()
  $('#add-stance-btn').focus()
})
$('#provenance-select').addEventListener('change', syncCreateFields)
$('#status-select').addEventListener('change', syncCreateFields)
$('#topic-search').addEventListener('input', renderTopics)
$('.filters').addEventListener('click', event => {
  const button = event.target.closest('[data-topic-filter]')
  if (button) { topicFilter = button.dataset.topicFilter; renderTopics() }
})
$('.skip-link').addEventListener('click', event => { event.preventDefault(); $('#admin-main').focus() })
window.addEventListener('hashchange', () => { if (!$('#app-page').classList.contains('hidden')) applyView(true) })
$('#preview-close').addEventListener('click', () => $('#preview-panel').close())
$('#model-review-submit').addEventListener('click', () => void updateModelReview(true))
$('#model-review-refresh').addEventListener('click', () => void updateModelReview(false))
$('#preview-panel').addEventListener('close', () => {
  previewId = null
  modelReviewState = null
  modelReviewBusy = false
  $('#preview-content').replaceChildren()
  $('#preview-stances').replaceChildren()
})
$('#preview-publish').addEventListener('click', async event => {
  const id = previewId
  const button = event.currentTarget
  if (!id || button.disabled || button.hidden) return
  const feedback = $('#preview-feedback')
  feedback.textContent = ''
  button.disabled = true
  try { if (await setStatus(id, 'published', feedback) && previewId === id) $('#preview-panel').close() }
  finally { button.disabled = false }
})
$('#password-close').addEventListener('click', () => $('#password-dialog').close())
$('#password-dialog').addEventListener('close', () => { passwordTarget = null; $('#password-form').reset() })
document.addEventListener('input', event => {
  if (event.target.closest?.('#config-list .config-form')) {
    delete event.target.dataset.suggested
    syncConfigDraftState()
  }
})
document.addEventListener('click', event => {
  const saveGroup = event.target.closest('[data-save-group]')
  if (saveGroup) { void saveConfig(saveGroup.dataset.saveGroup); return }
  if (event.target.closest('[data-save-config]')) { void saveConfig(); return }
  const clear = event.target.closest('[data-clear]')
  if (clear) { void clearConfig(clear.dataset.clear); return }
  const check = event.target.closest('[data-check]')
  if (check) { void runUpstreamCheck(check.dataset.check === 'full'); return }
  const cleanup = event.target.closest('[data-cleanup]')
  if (cleanup) { void guestCleanup(cleanup.dataset.cleanup === 'apply'); return }
  const button = event.target.closest('[data-action]')
  if (!button) return
  const { action, id, status, username } = button.dataset
  if (action === 'preview') void previewTopic(id)
  else if (action === 'status') {
    if (status === 'blocked' && !confirm('屏蔽后，前台将不再展示此话题。确定屏蔽？')) return
    button.disabled = true
    void setStatus(id, status).finally(() => { button.disabled = false })
  } else if (action === 'enable' || action === 'disable') void updateAdmin(id, { disabled: action === 'disable' })
  else if (action === 'password') resetPassword(id, username)
  else if (action === 'delete-admin') deleteAdmin(id, username)
})

$('#operations-form').addEventListener('change', event => {
  if (event.target.id === 'operations-mode') syncScheduleFields()
  const fields = event.currentTarget.elements
  if (!fields.storageAuthorized.checked) fields.enabled.checked = false
  if (!fields.reviewSharingAuthorized.checked) fields.reviewEnabled.checked = false
  if (!fields.enabled.checked || !fields.reviewEnabled.checked) fields.autoPublish.checked = false
})
$('#operations-form').addEventListener('submit', saveOperations)
$('#operations-review-check').addEventListener('click', () => void checkOperationsReviewer())
resetCreateForm()
if (getToken()) {
  api('/admin/auth/me').then(({ admin }) => showApp(admin)).catch(() => { if (getToken()) void logout('无法恢复后台会话，请重新登录。') })
}
