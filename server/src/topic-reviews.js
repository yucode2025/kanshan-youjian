import { randomUUID } from 'node:crypto'
import { transaction } from './db.js'
import { requestTopicReview, reviewEndpoint } from './review-model.js'

import { topicContentHash as hash } from './auto-publication.js'
const fail = (statusCode, code, message) => Object.assign(new Error(message), { statusCode, code })
const knownErrors = new Set(['REVIEW_BAD_CONFIG', 'REVIEW_TIMEOUT', 'REVIEW_UPSTREAM', 'REVIEW_INVALID_RESULT'])

export function createTopicReviews({ db, runtime, enabled = false, transport = fetch, production = false, onComplete, log }) {
  const config = () => ({ modelUrl: runtime.get('REVIEW_LLM_BASE_URL'), modelKey: runtime.get('REVIEW_LLM_API_KEY'), modelName: runtime.get('REVIEW_LLM_MODEL') })
  const configured = () => {
    try {
      const { modelUrl, modelKey, modelName } = config()
      return Boolean(modelKey && modelName && reviewEndpoint(modelUrl, { production }))
    } catch { return false }
  }
  const isEnabled = () => typeof enabled === 'function' ? Boolean(enabled()) : enabled
  const capability = () => ({ enabled: isEnabled(), configured: configured() })
  const check = topic => requestTopicReview({ topic, ...config(), transport, production })
  const select = db.prepare('SELECT * FROM topic_reviews WHERE topic_id=?')
  const readTopic = db.prepare('SELECT id,body,provenance,status FROM topics WHERE id=? AND owner_id IS NULL')
  const get = (id, topic = readTopic.get(id)) => {
    if (!topic) return null
    const row = select.get(id)
    if (!row || row.content_hash !== hash(topic.body, topic.provenance)) return null
    return { status: row.status, ...(row.report && JSON.parse(row.report)), ...(row.model && { model: row.model }), updatedAt: row.updated_at, ...(row.error_code && { error: row.error_code }) }
  }
  const enqueue = (id, { manual = false, withinTransaction = false } = {}) => {
    if (!isEnabled() || (manual && !configured())) {
      if (manual) throw fail(503, 'REVIEW_NOT_AVAILABLE', '审核模型未启用或配置不完整')
      return null
    }
    const put = () => {
      const topic = readTopic.get(id)
      if (!topic || topic.status !== 'draft' || topic.provenance !== 'zhihu') {
        if (manual) throw fail(topic ? 409 : 404, 'REVIEW_DRAFT_REQUIRED', '只能送审公共的知乎草稿')
        return null
      }
      const signature = hash(topic.body, topic.provenance)
      const previous = select.get(id)
      if (previous?.content_hash === signature && (!manual || previous.status === 'queued' || previous.status === 'running')) return get(id, topic)
      db.prepare(`INSERT INTO topic_reviews(topic_id,content_hash,status,updated_at) VALUES(?,?,'queued',?)
        ON CONFLICT(topic_id) DO UPDATE SET content_hash=excluded.content_hash, status='queued', updated_at=excluded.updated_at,
        report=NULL, model=NULL, error_code=NULL, lease_token=NULL, lease_until=NULL`).run(id, signature, new Date().toISOString())
      return get(id, topic)
    }
    return withinTransaction ? put() : transaction(db, put)
  }
  let timer, active, closed = false
  const claim = () => transaction(db, () => {
    const now = new Date()
    const iso = now.toISOString()
    // A crashed request may already have been billed upstream. Do not silently retry it.
    db.prepare("UPDATE topic_reviews SET status='failed',error_code='REVIEW_INTERRUPTED',updated_at=?,lease_token=NULL,lease_until=NULL WHERE status='running' AND lease_until<=?").run(iso, iso)
    db.prepare("UPDATE daily_topic_candidates SET status='held',reason='MODEL_FAILED' WHERE status='waiting' AND topic_id IN (SELECT topic_id FROM topic_reviews WHERE status='failed' AND error_code='REVIEW_INTERRUPTED')").run()
    db.prepare("DELETE FROM topic_reviews WHERE status='queued' AND NOT EXISTS(SELECT 1 FROM topics WHERE id=topic_id AND owner_id IS NULL AND provenance='zhihu' AND status='draft')").run()
    // One review per database at a time, even when instances share a database.
    if (db.prepare("SELECT 1 FROM topic_reviews WHERE status='running' LIMIT 1").get()) return null
    const row = db.prepare("SELECT r.topic_id,r.content_hash,t.body,t.provenance FROM topic_reviews r JOIN topics t ON t.id=r.topic_id WHERE r.status='queued' ORDER BY r.updated_at,r.topic_id LIMIT 1").get()
    if (!row) return null
    if (row.content_hash !== hash(row.body, row.provenance)) {
      db.prepare('DELETE FROM topic_reviews WHERE topic_id=?').run(row.topic_id)
      return null
    }
    const lease = randomUUID()
    db.prepare("UPDATE topic_reviews SET status='running',lease_token=?,lease_until=?,updated_at=? WHERE topic_id=?")
      .run(lease, new Date(now.getTime() + 120000).toISOString(), iso, row.topic_id)
    return { ...row, lease }
  })
  async function run() {
    const item = claim()
    if (!item) return
    let model = null, report = null, error = null
    try {
      let live
      try { live = config() } catch { throw fail(503, 'REVIEW_BAD_CONFIG', '配置无法读取') }
      model = live.modelName?.slice(0, 120) || null
      report = await requestTopicReview({ topic: JSON.parse(item.body), ...live, transport, production })
    } catch (cause) { error = knownErrors.has(cause.code) ? cause.code : 'REVIEW_UPSTREAM' }
    transaction(db, () => {
      const current = readTopic.get(item.topic_id)
      if (!current || hash(current.body, current.provenance) !== item.content_hash) {
        db.prepare('DELETE FROM topic_reviews WHERE topic_id=? AND lease_token=?').run(item.topic_id, item.lease)
        db.prepare("UPDATE daily_topic_candidates SET status='held',reason='DRAFT_CHANGED' WHERE topic_id=? AND status='waiting' AND content_hash=?").run(item.topic_id, item.content_hash)
        return
      }
      const reviewStatus = report?.status ?? 'failed'
      const { changes } = db.prepare(`UPDATE topic_reviews SET status=?,report=?,model=?,error_code=?,updated_at=?,lease_token=NULL,lease_until=NULL
        WHERE topic_id=? AND lease_token=?`).run(reviewStatus, report ? JSON.stringify(report) : null, model, error, new Date().toISOString(), item.topic_id, item.lease)
      if (changes) onComplete?.({ item, topic: current, reviewStatus })
    })
  }
  const tick = () => {
    if (!isEnabled() || closed) return Promise.resolve()
    if (!active) active = run().finally(() => { active = null })
    return active
  }
  return {
    capability, check, enqueue, get, tick,
    clear: id => db.prepare('DELETE FROM topic_reviews WHERE topic_id=?').run(id),
    start() {
      if (closed || timer) return
      const safeTick = () => { void tick().catch(() => log?.warn({ code: 'REVIEW_WORKER_FAILED' }, 'Topic review worker failed')) }
      timer = setInterval(safeTick, 3000)
      timer.unref()
      safeTick()
    },
    async stop() { closed = true; clearInterval(timer); await active },
  }
}
