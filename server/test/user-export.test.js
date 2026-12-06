import test from 'node:test'
import assert from 'node:assert/strict'
import { createApp } from '../src/app.js'
import { topic } from './fixtures.js'

async function setup(t) {
  const app = await createApp({ dbPath: ':memory:', rateLimit: 1000 })
  t.after(() => app.close())
  return app
}

test('用户导出完整个人内容，不包含会话、密码或运营数据', async t => {
  const app = await setup(t)
  const guest = await app.inject({ method: 'POST', url: '/api/auth/guest', payload: { nickname: '导出测试' } })
  const headers = { authorization: `Bearer ${guest.json().token}` }
  const userId = guest.json().user.id
  const other = await app.inject({ method: 'POST', url: '/api/auth/guest', payload: { nickname: '另一位用户' } })
  const otherHeaders = { authorization: `Bearer ${other.json().token}` }
  const created = await app.inject({ method: 'POST', url: '/api/interests', headers, payload: { interests: ['科技 AI', '求学深造'] } })
  assert.equal(created.statusCode, 200)
  app.db.prepare('INSERT INTO topics(id,body,status,provenance,updated_at) VALUES(?,?,?,?,?)').run(topic.id, JSON.stringify(topic), 'published', 'zhihu', new Date().toISOString())
  await app.inject({ method: 'POST', url: `/api/topics/${topic.id}/read`, headers, payload: {} })
  for (const [stanceId, note] of [['overview', '第一版想法'], ['undecided', '再核对出处']]) {
    const saved = await app.inject({ method: 'POST', url: `/api/topics/${topic.id}/stance`, headers, payload: { stanceId, note } })
    assert.equal(saved.statusCode, 200, saved.body)
  }
  const privateTopic = { ...topic, id: 'private-export', title: '我的自由探索' }
  app.db.prepare('INSERT INTO topics(id,body,status,provenance,updated_at,owner_id,expires_at) VALUES(?,?,?,?,?,?,?)').run(privateTopic.id, JSON.stringify(privateTopic), 'published', 'zhihu', new Date().toISOString(), userId, new Date(Date.now() + 86400000).toISOString())
  await app.inject({ method: 'POST', url: '/api/share', headers, payload: {} })
  const publicShare = await app.inject({ method: 'POST', url: `/api/topics/${topic.id}/share`, headers, payload: {} })
  assert.equal(publicShare.statusCode, 201, publicShare.body)
  app.db.prepare("INSERT INTO messages(id,user_id,topic_id,role,content,citations,safety,date) VALUES(?,?,?,?,?,?,0,?)").run('message-1', userId, privateTopic.id, 'user', '完整追问', '[]', new Date().toISOString())
  app.db.prepare("INSERT INTO messages(id,user_id,topic_id,role,content,citations,safety,date) VALUES(?,?,?,?,?,?,0,?)").run('other-message', other.json().user.id, privateTopic.id, 'user', '其他人的内容', '[]', new Date().toISOString())

  const response = await app.inject({ method: 'GET', url: '/api/me/export', headers })
  assert.equal(response.statusCode, 200, response.body)
  assert.equal(response.headers['cache-control'], 'private, no-store')
  const exported = response.json()
  assert.equal(exported.format, 'kanshan-user-export')
  assert.equal(exported.user.nickname, '导出测试')
  assert.equal(exported.records[0].note, '再核对出处')
  assert.equal(exported.stanceHistory[0].stanceLabel, topic.stances[0].label)
  assert.equal(exported.messages.length, 1)
  assert.equal(exported.messages[0].content, '完整追问')
  assert.equal(exported.readHistory.length, 1)
  assert.equal(exported.explorations[0].id, privateTopic.id)
  assert.equal(exported.shares.length, 1)
  assert.equal(exported.topicShares[0].topic.id, topic.id)
  assert(!JSON.stringify(exported).includes('其他人的内容'))
  assert(!('password_hash' in exported.user))
  const otherExport = (await app.inject({ method: 'GET', url: '/api/me/export', headers: otherHeaders })).json()
  assert.equal(otherExport.messages.length, 1)
  assert.equal(otherExport.messages[0].content, '其他人的内容')
  assert.equal(otherExport.records.length, 0)
  assert.equal(otherExport.topicShares.length, 0)
  assert(!JSON.stringify(otherExport).includes('完整追问'))
  assert.equal((await app.inject({ method: 'GET', url: '/api/me/export' })).statusCode, 401)
})
