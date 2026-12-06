import { TOPICS } from './mockData'
import type { Topic } from '../types'

const storageKey = 'kanshan-demo-explorations-v1'
const prefix = 'explore-demo-'
const local = new Map<string, DemoExploration>()
const maxTopics = 80

type DemoExploration = { title: string; templateId: string }

function cleanTitle(value: string) { return value.trim().normalize('NFC') }
function idFor(title: string) {
  // Stable local identity without embedding the user's question in the normal detail URL.
  let hash = 0xcbf29ce484222325n
  for (const byte of new TextEncoder().encode(title)) hash = BigInt.asUintN(64, (hash ^ BigInt(byte)) * 0x100000001b3n)
  return prefix + hash.toString(16).padStart(16, '0')
}

function readStored(): DemoExploration[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(storageKey) ?? '[]')
    if (!Array.isArray(value)) return []
    return value.slice(-maxTopics).filter((v): v is DemoExploration =>
      typeof v?.title === 'string' && v.title.length > 0 && v.title.length <= 200 && typeof v.templateId === 'string')
  } catch { return [] }
}

function makeTopic(title: string, template: Topic): Topic {
  return {
    ...template, id: idFor(title), title, category: '自由探索', heat: '演示生成', provenance: 'demo',
    hook: `演示：以下是「${title}」的样例观点。`,
    intro: `演示模式未检索知乎。以下观点沿用本地样例「${template.title}」，不是针对当前问题的真实研究。`,
  }
}

function remember(title: string, templateId: string) {
  const id = idFor(title)
  local.delete(id)
  local.set(id, { title, templateId })
  if (local.size > maxTopics) local.delete(local.keys().next().value!)
  try {
    const list = readStored().filter(item => idFor(item.title) !== id)
    list.push({ title, templateId })
    localStorage.setItem(storageKey, JSON.stringify(list.slice(-maxTopics)))
  } catch { /* A limited in-memory copy still supports navigation when storage is unavailable. */ }
}

export function findDemoTopic(id: string): Topic | undefined {
  const standard = TOPICS.find(item => item.id === id)
  if (standard || !id.startsWith(prefix)) return standard
  const record = local.get(id) ?? readStored().find(item => idFor(item.title) === id)
  const template = record && TOPICS.find(item => item.id === record.templateId)
  return record && template ? makeTopic(record.title, template) : undefined
}

export function createDemoExploration(question: string): Topic {
  const title = cleanTitle(question).slice(0, 200)
  const existing = findDemoTopic(idFor(title))
  if (existing) return existing
  const lower = title.toLowerCase()
  const candidates = TOPICS.filter(t => [t.title, t.hook, t.category].some(text => text.toLowerCase().includes(lower)))
  const template = candidates[0] ?? TOPICS[0]
  remember(title, template.id)
  return makeTopic(title, template)
}

export function demoShareTemplate(id: string): string | undefined {
  if (!id.startsWith(prefix)) return undefined
  return (local.get(id) ?? readStored().find(item => idFor(item.title) === id))?.templateId
}

/** Restore only a locally trusted template. Do not accept links, excerpts or sources from share URLs. */
export function restoreDemoShare({ topicId, title: rawTitle, templateId }: { topicId: string; title: string; templateId?: string }): Topic | undefined {
  if (!topicId.startsWith(prefix)) return findDemoTopic(topicId)
  const title = cleanTitle(rawTitle)
  if (!title || title.length > 200 || idFor(title) !== topicId) return undefined
  const template = TOPICS.find(item => item.id === templateId)
  if (!template) return findDemoTopic(topicId)
  remember(title, template.id)
  return makeTopic(title, template)
}
