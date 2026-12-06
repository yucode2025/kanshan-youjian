import { openDatabase } from './db.js'
import { topic } from '../test/fixtures.js'

if (process.env.NODE_ENV === 'production') throw new Error('生产环境禁止导入演示内容')

const now = Date.now()
const iso = offsetMinutes => new Date(now - offsetMinutes * 60_000).toISOString()
const search = q => `https://www.zhihu.com/search?type=content&q=${encodeURIComponent(q)}`

const aiCsTopic = {
  id: 'demo-ai-cs',
  title: 'AI 都能写代码了，现在读计算机专业还值得吗？',
  category: '科技 AI',
  heat: '演示数据',
  hook: '技术变化很快，专业学习和职业选择可以怎样一起考虑？',
  intro: '大模型编码能力快速提升，部分公司调整初级岗位招聘，让很多准大学生和转专业的同学开始犹豫。争议的核心不是“程序员会不会消失”，而是入门门槛和成长路径会怎么变。',
  answerCount: 0,
  suggestions: ['初级岗位真的在减少吗？', '非科班现在转码还来得及吗？', '读 CS 应该重点学什么？'],
  stances: [
    {
      id: 'a', axis: 'for', label: '依然值得', share: 46,
      claim: 'AI 抬高了工程师的上限，懂底层原理的人反而更稀缺。',
      evidence: '演示观点：AI 生成的代码仍需要有人审查、调试和设计架构，这些能力依赖系统性计算机训练。',
      sources: [
        { id: 'demo-s1', author: '演示作者', votes: 0, excerpt: '仅供演示，不代表真实知乎观点。', url: search('AI 读计算机 值得') },
        { id: 'demo-s2', author: '演示作者', votes: 0, excerpt: '仅供演示，不作为事实依据。', url: search('AI 计算机专业 前景') },
      ],
    },
    {
      id: 'b', axis: 'mixed', label: '要看人', share: 38,
      claim: '只为高薪而来的人会更难，真正感兴趣的人机会更多。',
      evidence: '演示观点：招聘筛选更关注完整项目经验，以及候选人能否用 AI 提效。',
      sources: [{ id: 'demo-s3', author: '演示作者', votes: 0, excerpt: '仅供演示，不代表真实招聘数据。', url: search('校招 计算机 门槛') }],
    },
    {
      id: 'c', axis: 'against', label: '不建议盲选', share: 16,
      claim: '行业周期叠加 AI 替代，跟风报考的风险被低估了。',
      evidence: '演示观点：选择专业应结合兴趣、基础和长期学习能力，而不是只追逐热点。',
      sources: [{ id: 'demo-s4', author: '演示作者', votes: 0, excerpt: '仅供演示，不构成升学建议。', url: search('计算机 专业 选择') }],
    },
  ],
}

const db = openDatabase(process.env.DB_PATH ?? './data/kanshan.sqlite')
try {
  const topics = [
    { value: aiCsTopic, updatedAt: iso(0) },
    { value: { ...topic, id: 'demo-programming', title: '学编程时，先读完整项目还是先写代码？', category: '科技 AI' }, updatedAt: iso(1) },
    { value: { ...topic, id: 'demo-new-field', title: '进入新领域，先建立知识框架还是先做一个小项目？', category: '职场成长' }, updatedAt: iso(2) },
  ]
  const insert = db.prepare("INSERT OR IGNORE INTO topics(id,body,status,provenance,updated_at,owner_id,expires_at) VALUES(?,?,?,?,?,NULL,NULL)")
  for (const item of topics) insert.run(item.value.id, JSON.stringify(item.value), 'published', 'demo', item.updatedAt)
  console.log('已准备 3 条明确标注的虚构演示话题，首题与演示脚本保持一致；不含真实知乎内容，也不会覆盖已有内容。')
} finally { db.close() }
