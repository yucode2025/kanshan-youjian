import { createHash } from 'node:crypto'
import { crisisPattern, topicSchema } from './model.js'

export const topicContentHash = (body, provenance) => createHash('sha256').update(provenance + '\0' + body).digest('hex')

// Conservative routing to manual review, not a safety classifier. Innocent matches may be held.
const manualTopics = /医疗|诊断|处方|服药|用药|疾病治疗|疫苗|心理危机|心理治疗|理财|投资|股票|炒币|基金|借贷|诉讼|法律建议|违法|武器|枪械|爆炸|制毒|未成年|身份证|人肉|突发伤亡|政治|选举/u

function answerId(url) {
  try {
    const parsed = new URL(url)
    if (parsed.protocol !== 'https:' || !['zhihu.com', 'www.zhihu.com'].includes(parsed.hostname) || parsed.port || parsed.username || parsed.password) return null
    const path = parsed.pathname.replace(/\/+$/, '')
    return /^(?:\/question\/\d+)?\/answer\/(\d+)$/.exec(path)?.[1] ?? null
  } catch { return null }
}

export function automaticHoldReason(body) {
  let validated
  try { validated = topicSchema.safeParse(JSON.parse(body)) } catch { return 'INVALID_TOPIC' }
  if (!validated.success) return 'INVALID_TOPIC'
  const topic = validated.data
  const text = [topic.title, topic.category, topic.hook, topic.intro, ...topic.stances.flatMap(s => [s.label, s.claim, s.evidence])].join('\n')
  if (crisisPattern.test(text) || manualTopics.test(text)) return 'EDITORIAL_CHECK'
  if (topic.stances.length < 2 || new Set(topic.stances.map(s => s.label.trim())).size < 2 || topic.answerCount < 2) return 'INSUFFICIENT_VIEWS'
  const perStance = topic.stances.map(stance => new Set(stance.sources.flatMap(source => {
    const id = answerId(source.url)
    return id && source.excerpt.trim().length >= 12 ? [id] : []
  })))
  // Every stance must have a different qualifying answer, not multiple links to one answer or search result.
  const used = new Set()
  const match = (i) => {
    if (i === perStance.length) return true
    for (const id of perStance[i]) {
      if (used.has(id)) continue
      used.add(id)
      if (match(i + 1)) return true
      used.delete(id)
    }
    return false
  }
  return match(0) ? null : 'INSUFFICIENT_ORIGINAL_ANSWERS'
}

export function finishAutomaticPublication({ db, item, topic, reviewStatus, ready, day, timestamp }) {
  const candidate = db.prepare("SELECT * FROM daily_topic_candidates WHERE topic_id=? AND status='waiting'").get(item.topic_id)
  if (!candidate) return
  const reason = !ready ? 'AUTOMATION_NOT_READY'
    : candidate.slot.slice(0, 10) !== day ? 'STALE_BATCH'
      : candidate.content_hash !== item.content_hash || topic.status !== 'draft' || topic.provenance !== 'zhihu' ? 'DRAFT_CHANGED'
        : reviewStatus !== 'pass' ? (reviewStatus === 'needs_review' ? 'MODEL_FLAGGED' : 'MODEL_FAILED')
          : automaticHoldReason(topic.body)
  if (reason) {
    db.prepare("UPDATE daily_topic_candidates SET status='held',reason=? WHERE topic_id=? AND status='waiting'").run(reason, item.topic_id)
    return
  }
  const { changes } = db.prepare("UPDATE topics SET status='published',updated_at=? WHERE id=? AND owner_id IS NULL AND status='draft' AND provenance='zhihu' AND body=?")
    .run(timestamp, item.topic_id, topic.body)
  if (changes) db.prepare("UPDATE daily_topic_candidates SET status='published',published_at=?,reason=NULL WHERE topic_id=? AND status='waiting'").run(timestamp, item.topic_id)
}
