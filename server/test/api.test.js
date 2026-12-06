import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createApp } from '../src/app.js'
import { topic } from './fixtures.js'
import { request as httpRequest } from 'node:http'

async function setup(t, options = {}) {
  const app = await createApp({ dbPath: ':memory:', rateLimit: 1000, ...options })
  t.after(() => app.close())
  return app
}
async function guest(app) {
  const r = await app.inject({ method: 'POST', url: '/api/auth/guest', payload: { nickname: '测试用户' } })
  assert.equal(r.statusCode, 201)
  return { authorization: `Bearer ${r.json().token}` }
}
/** 创建并登录一个管理员，返回带 x-admin-token 的请求头（幂等：已存在则直接登录） */
async function adminHeaders(app, role = 'admin') {
  const { randomUUID, scryptSync } = await import('node:crypto')
  const salt = 'testsalt'
  const passwordHash = salt + ':' + scryptSync('test-pass', salt, 64).toString('hex')
  const existing = app.db.prepare('SELECT id FROM admins WHERE username=?').get('root')
  if (!existing) {
    app.db.prepare('INSERT INTO admins(id,username,password_hash,role,created_at) VALUES(?,?,?,?,?)').run(randomUUID(), 'root', passwordHash, role, new Date().toISOString())
  }
  const r = await app.inject({ method: 'POST', url: '/admin/auth/login', payload: { username: 'root', password: 'test-pass' } })
  assert.equal(r.statusCode, 201, r.body)
  return { 'x-admin-token': r.json().token }
}
async function publish(app, value = topic, role = 'admin') {
  const headers = await adminHeaders(app, role)
  const r = await app.inject({ method: 'POST', url: '/internal/topics', headers, payload: { topic: value, reviewed: true, provenance: 'zhihu', storageAuthorized: true, status: 'published' } })
  assert.equal(r.statusCode, 200, r.body)
}

test('auth, preferences, notes, idempotent scoring, shares and deletion', async t => {
  const app = await setup(t)
  assert.equal((await app.inject('/api/me')).statusCode, 401)
  assert.equal((await app.inject('/api/auth/zhihu/login')).statusCode, 503)
  const headers = await guest(app), other = await guest(app)
  const req = (method, url, payload) => app.inject({ method, url, payload, headers })
  assert.equal((await req('POST','/api/interests',{ interests:['科技 AI'] })).statusCode,400)
  assert.equal((await req('POST','/api/interests',{ interests:['科技 AI','求学深造'] })).statusCode,200)
  await publish(app)
  app.db.prepare("UPDATE topics SET provenance='zhihu' WHERE id=?").run(topic.id)
  assert.equal((await req('GET','/api/today')).json().picks.length,1)
  for(let i=0;i<2;i++) assert.equal((await req('POST',`/api/topics/${topic.id}/read`)).statusCode,200)
  for(let i=0;i<2;i++) assert.equal((await req('POST',`/api/topics/${topic.id}/stance`,{stanceId:'overview',note:'我的想法'})).statusCode,200)
  assert.equal((await req('GET','/api/me')).json().user.curiosity,7)
  assert.equal((await req('POST',`/api/topics/${topic.id}/stance`,{stanceId:'fake'})).statusCode,400)
  assert.equal((await req('GET','/api/notes')).json().records.length,1)
  assert.equal((await app.inject({url:'/api/notes',headers:other})).json().records.length,0)
  const share=(await req('POST','/api/share',{})).json()
  const again=(await req('POST','/api/share',{})).json()
  assert.equal(again.id, share.id)
  assert.ok(share.expiresAt > new Date().toISOString())
  assert.equal((await app.inject(`/api/shares/${share.id}`)).json().nickname,'一位好奇的读者')
  const mine = (await req('GET','/api/me/shares')).json()
  assert.equal(mine.shares[0].id, share.id)
  assert.equal(mine.shares[0].title, '我的思考小记')
  assert(!JSON.stringify(mine).includes('私人笔记'))
  assert(!JSON.stringify(share).includes('我的想法'))
  assert(!JSON.stringify(share).includes(topic.title))
  const weekly = (await req('GET','/api/review/weekly')).json()
  assert.equal(weekly.records[0].note, '我的想法')
  assert.equal(weekly.shareSummary, share.payload.summary)
  assert(!JSON.stringify(weekly.shareSummary).includes('我的想法'))
  assert(!JSON.stringify(weekly.shareSummary).includes(topic.title))
  assert.equal((await app.inject({method:'DELETE',url:`/api/shares/${share.id}`,headers:other})).statusCode,404)
  app.db.prepare('UPDATE shares SET expires_at=? WHERE id=?').run(new Date(Date.now() - 1000).toISOString(), share.id)
  assert.equal((await app.inject(`/api/shares/${share.id}`)).statusCode, 404)
  assert.equal(weekly.stats.stances,1)
  assert.equal((await req('POST','/api/events',{name:'app_open',props:{source:'test'}})).statusCode,200)
  assert.equal((await req('DELETE','/api/me')).statusCode,200)
  assert.equal((await req('GET','/api/me')).statusCode,401)
  assert.equal((await app.inject(`/api/shares/${share.id}`)).statusCode,404)
})

test('today excludes public demo samples but keeps reviewed Zhihu topics', async t => {
  const app = await setup(t)
  const headers = await guest(app)
  await publish(app)
  app.db.prepare("UPDATE topics SET provenance='demo' WHERE id=?").run(topic.id)
  app.db.prepare("INSERT INTO topics(id,body,status,provenance,updated_at) VALUES(?,?,'published','zhihu',?)").run('real-hot', JSON.stringify({ ...topic, id: 'real-hot', title: '真实知乎热议' }), new Date().toISOString())
  const today = (await app.inject({ url: '/api/today', headers })).json()
  assert.deepEqual(today.picks.map(item => item.id), ['real-hot'])
  assert.equal(today.picks[0].provenance, 'zhihu')
  assert.equal((await app.inject({ url: `/api/topics/${topic.id}/card`, headers })).statusCode, 404)
  app.db.prepare('INSERT INTO stances(user_id,topic_id,stance_id,stance_label,note,date,axis) VALUES((SELECT id FROM users WHERE nickname=?),?,?,?,?,?,?)').run('测试用户', topic.id, 'overview', '先看全局', '保留旧笔记', new Date().toISOString(), 'for')
  assert.equal((await app.inject({ url: `/api/topics/${topic.id}/card`, headers })).json().provenance, 'demo')
  assert.equal((await app.inject({ url: '/api/today', headers })).json().picks.length, 1)
})

test('JSON chat and SSE persist messages and enforce per-user quota', async t => {
  const app = await setup(t, { chatLimit: 2, answerQuestion: async () => ({content:'先明确目标，再选择方法。',citations:[],safety:false}) })
  const headers=await guest(app)
  await publish(app)
  const url=`/api/topics/${topic.id}/chat`
  const first=await app.inject({method:'POST',url,headers,payload:{question:'怎么选？'}})
  assert.equal(first.statusCode,200,first.body)
  const stream=await app.inject({method:'POST',url,headers:{...headers,accept:'text/event-stream'},payload:{question:'还有呢？'}})
  assert.equal(stream.statusCode,200)
  assert.match(stream.headers['content-type'],/text\/event-stream/)
  assert.match(stream.body,/"done":true/)
  const history=await app.inject({url:`/api/topics/${topic.id}/messages`,headers})
  const messages = history.json().messages
  assert.equal(messages.length,4)
  const terminal = JSON.parse(stream.body.trim().split('\n').at(-1).slice(6))
  assert.equal(terminal.userMessageId, messages[2].id)
  assert.equal(terminal.messageId, messages[3].id)
  assert.equal((await app.inject({method:'POST',url,headers,payload:{question:'再问'}})).statusCode,429)
})

test('closing an SSE connection aborts the model and releases the quota and topic lock', { timeout: 5000 }, async t => {
  let calls = 0
  const aborted = Promise.withResolvers()
  const app = await setup(t, {
    chatLimit: 1,
    answerQuestion: ({ signal }) => {
      if (++calls > 1) return { content: '重试成功', citations: [], safety: false }
      return new Promise((_, reject) => signal.addEventListener('abort', () => {
        reject(signal.reason)
        aborted.resolve()
      }, { once: true }))
    },
  })
  const headers = await guest(app)
  await publish(app)
  const base = await app.listen({ host: '127.0.0.1', port: 0 })
  const url = `/api/topics/${topic.id}/chat`
  const controller = new AbortController()
  const response = await fetch(base + url, {
    method: 'POST',
    headers: { ...headers, accept: 'text/event-stream', 'content-type': 'application/json' },
    body: JSON.stringify({ question: '断开连接' }),
    signal: controller.signal,
  })
  assert.equal(response.status, 200)
  controller.abort()
  await Promise.race([aborted.promise, new Promise((_, reject) => {
    const timer = setTimeout(() => reject(new Error('Model was not aborted')), 1500)
    timer.unref()
  })])

  const retry = await app.inject({ method: 'POST', url, headers, payload: { question: '再次追问' } })
  assert.equal(retry.statusCode, 200, retry.body)
  const history = await app.inject({ url: `/api/topics/${topic.id}/messages`, headers })
  assert.deepEqual(history.json().messages.map(message => message.content), ['再次追问', '重试成功'])
})

test('failed chat refunds quota and only serializes the same topic', async t => {
  let calls = 0
  const pending = []
  const app = await setup(t, { answerQuestion: ({ topic: current }) => {
    calls++
    if (current.id === 'topic-other') return { content: '另一题', citations: [], safety: false }
    return new Promise(resolve => { pending.push(resolve) })
  } })
  const headers = await guest(app)
  await publish(app)
  await publish(app, { ...topic, id: 'topic-other', title: '另一题' })

  const first = app.inject({ method: 'POST', url: `/api/topics/${topic.id}/chat`, headers, payload: { question: '第一题' } })
  while (!pending.length) await new Promise(resolve => setImmediate(resolve))
  const same = await app.inject({ method: 'POST', url: `/api/topics/${topic.id}/chat`, headers, payload: { question: '同题并发' } })
  assert.equal(same.statusCode, 409)
  const other = await app.inject({ method: 'POST', url: '/api/topics/topic-other/chat', headers, payload: { question: '另一题' } })
  assert.equal(other.statusCode, 200, other.body)

  pending[0]({ content: '完成', citations: [], safety: false })
  assert.equal((await first).statusCode, 200)
  assert.equal(calls, 2)
  assert.equal(app.db.prepare("SELECT count FROM chat_usage WHERE kind='chat'").get().count, 2)
})

test('model failure releases quota instead of consuming the daily allowance', async t => {
  const app = await setup(t, { answerQuestion: async () => { throw new Error('model failed') } })
  const headers = await guest(app)
  await publish(app)
  const response = await app.inject({ method: 'POST', url: `/api/topics/${topic.id}/chat`, headers, payload: { question: '会失败' } })
  assert.equal(response.statusCode, 500)
  assert.equal(app.db.prepare("SELECT count FROM chat_usage WHERE kind='chat'").get().count, 0)
})

test('chat context includes the user stance, note and interests', async t => {
  let seen = null
  const app = await setup(t, { answerQuestion: async ({ userMemory }) => { seen = userMemory; return { content: '记得你的想法。', citations: [], safety: false } } })
  const headers = await guest(app)
  await app.inject({ method: 'POST', url: '/api/interests', headers, payload: { interests: ['科技 AI', '求学深造'] } })
  await publish(app)
  await app.inject({ method: 'POST', url: `/api/topics/${topic.id}/stance`, headers, payload: { stanceId: 'overview', note: '我还在比较不同路径' } })
  const response = await app.inject({ method: 'POST', url: `/api/topics/${topic.id}/chat`, headers, payload: { question: '你觉得呢？' } })
  assert.equal(response.statusCode, 200, response.body)
  assert.equal(seen.stance.label, topic.stances[0].label)
  assert.equal(seen.stance.note, '我还在比较不同路径')
  assert.deepEqual(seen.interests, ['科技 AI', '求学深造'])
})

test('no configured model returns explicit error; crisis response does not require model', async t => {
  const app = await setup(t, { modelKey: '', modelUrl: '', modelName: '', zhihuSecret: '' })
  const headers=await guest(app)
  await publish(app)
  const send=question=>app.inject({method:'POST',url:`/api/topics/${topic.id}/chat`,headers,payload:{question}})
  assert.equal((await send('怎么学习')).statusCode,503)
  const crisis=await send('我不想活了')
  assert.equal(crisis.statusCode,200)
  assert.equal(crisis.json().message.safety,true)
  assert.match(crisis.json().message.content,/12356/)
})

test('crisis input is answered without any model configured, in JSON and SSE modes', async t => {
  const app = await setup(t, { modelKey: '', modelUrl: '', modelName: '', zhihuSecret: '' })
  const headers = await guest(app)
  await publish(app)
  const json = await app.inject({ method: 'POST', url: `/api/topics/${topic.id}/chat`, headers, payload: { question: '我不想活了' } })
  assert.equal(json.statusCode, 200, json.body)
  assert.equal(json.json().message.safety, true)
  assert.match(json.json().message.content, /12356/)
  const stream = await app.inject({ method: 'POST', url: `/api/topics/${topic.id}/chat`, headers: { ...headers, accept: 'text/event-stream' }, payload: { question: '我不想活了' } })
  assert.equal(stream.statusCode, 200, stream.body)
  const frames = stream.body.trim().split('\n\n').map(v => JSON.parse(v.slice(6)))
  assert.match(frames[0].text, /12356/)
  assert.equal(frames.at(-1).done, true)
  assert.equal(frames.at(-1).safety, true)
})

test('topic messages support cursor pagination', async t => {
  const app = await setup(t)
  const headers = await guest(app)
  await publish(app)
  const userId = (await app.inject({ url: '/api/me', headers })).json().user.id
  const insert = app.db.prepare("INSERT INTO messages(id,user_id,topic_id,role,content,citations,safety,date) VALUES(?,?,?,?,?, '[]', 0, ?)")
  for (let i = 0; i < 25; i++) insert.run(`m${i}`, userId, topic.id, i % 2 ? 'kanshan' : 'user', `消息${i}`, new Date(Date.now() + i).toISOString())
  const first = await app.inject({ url: `/api/topics/${topic.id}/messages?limit=10`, headers })
  assert.equal(first.statusCode, 200, first.body)
  assert.equal(first.json().messages.length, 10)
  assert.equal(first.json().messages[0].content, '消息15')
  const cursor = first.json().nextCursor
  const second = await app.inject({ url: `/api/topics/${topic.id}/messages?limit=10&before=${cursor}`, headers })
  assert.equal(second.statusCode, 200, second.body)
  assert.equal(second.json().messages.length, 10)
  assert.equal(second.json().messages[0].content, '消息5')
  assert.equal(second.json().nextCursor, 'm5')
  const invalid = await app.inject({ url: `/api/topics/${topic.id}/messages?before=missing`, headers })
  assert.equal(invalid.statusCode, 400)
})

test('analytics events tolerate expired topic ids without losing the event', async t => {
  const app = await setup(t)
  const headers = await guest(app)
  const response = await app.inject({ method: 'POST', url: '/api/events', headers, payload: { name: 'topic_open', topicId: 'expired-topic', props: { source: 'test' } } })
  assert.equal(response.statusCode, 200, response.body)
  const row = app.db.prepare("SELECT * FROM events WHERE name='topic_open'").get()
  assert.equal(row.topic_id, null)
  assert.equal(JSON.parse(row.props).topic_missing, true)
})

test('admin protection, input validation, blocked topics and logout',async t=>{
  const app=await setup(t)
  const adminH=await adminHeaders(app)
  assert.equal((await app.inject({method:'POST',url:'/internal/topics',payload:{}})).statusCode,401)
  const bad=structuredClone(topic);bad.stances[0].sources[0].url='https://evil.example/answer'
  const r=await app.inject({method:'POST',url:'/internal/topics',headers:adminH,payload:{topic:bad,reviewed:true,provenance:'zhihu'}})
  assert.equal(r.statusCode,400)
  await publish(app)
  const headers=await guest(app)
  await app.inject({method:'PATCH',url:`/internal/topics/${topic.id}`,headers:await adminHeaders(app),payload:{status:'blocked'}})
  assert.equal((await app.inject({url:`/api/topics/${topic.id}/card`,headers})).statusCode,404)
  assert.equal((await app.inject({method:'POST',url:'/api/auth/logout',headers})).statusCode,200)
  assert.equal((await app.inject({url:'/api/me',headers})).statusCode,401)
})

test('logout accepts an actual empty HTTP request without Content-Type', async t => {
  const app = await setup(t)
  const headers = await guest(app)
  const address = await app.listen({ host: '127.0.0.1', port: 0 })
  const response = await new Promise((resolve, reject) => {
    const req = httpRequest(address + '/api/auth/logout', { method: 'POST', headers }, res => {
      let body = ''
      res.on('data', chunk => { body += chunk })
      res.on('end', () => resolve({ statusCode: res.statusCode, body }))
    })
    req.on('error', reject)
    req.end()
  })
  assert.deepEqual(response, { statusCode: 200, body: '{"ok":true}' })
})

test('database survives application restart',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'kanshan-test-'))
  let app
  try {
    app=await createApp({dbPath:join(dir,'db.sqlite')})
    const headers=await guest(app)
    await app.close()
    app=await createApp({dbPath:join(dir,'db.sqlite')})
    assert.equal((await app.inject({url:'/api/me',headers})).statusCode,200)
  }finally{await app?.close();rmSync(dir,{recursive:true,force:true})}
})

test('explore generates spectrum via zhihu chain, caches, enforces quota', async t => {
  const fakeSources = [
    { id: 'zs1', author: '甲', votes: 100, excerpt: '值得', url: 'https://www.zhihu.com/q/1' },
    { id: 'zs2', author: '乙', votes: 80, excerpt: '不值得', url: 'https://www.zhihu.com/q/2' },
  ]
  const app = await setup(t, {
    exploreWithZhihu: async () => ({
      hook: '测试吸引点', intro: '测试介绍',
      stances: [
        { id: 'a', label: '值得', claim: '值得', evidence: '依据', share: 50, axis: 'for', sources: [fakeSources[0]] },
        { id: 'b', label: '不值得', claim: '不值得', evidence: '依据', share: 50, axis: 'against', sources: [fakeSources[1]] },
      ],
      suggestions: ['追问1'],
      sources: fakeSources,
      answer: '测试回答',
    }),
    exploreDailyLimit: 2,
    zhihuSecret: '',
    modelUrl: '', modelKey: '', modelName: '',
  })
  const headers = await guest(app)
  const q = { question: '测试问题' }
  const r1 = await app.inject({ method: 'POST', url: '/api/explore', headers, payload: q })
  assert.equal(r1.statusCode, 200, r1.body)
  const t1 = r1.json()
  assert.equal(t1.topic.provenance, 'zhihu')
  assert.equal(t1.topic.stances.length, 2)
  assert.equal(t1.cached, undefined)
  const topicUrl = `/api/topics/${t1.topic.id}`
  assert.equal((await app.inject({ url: `${topicUrl}/card`, headers })).statusCode, 200)
  const other = await guest(app)
  assert.equal((await app.inject({ url: `${topicUrl}/card`, headers: other })).statusCode, 404)
  const stance = await app.inject({ method: 'POST', url: `${topicUrl}/stance`, headers, payload: { stanceId: 'a', note: '我的理由' } })
  assert.equal(stance.statusCode, 200, stance.body)
  assert.equal(stance.json().record.axis, 'for')
  assert.equal((await app.inject({ method: 'POST', url: `${topicUrl}/chat`, headers, payload: { question: '为什么？' } })).statusCode, 503)
  const r2 = await app.inject({ method: 'POST', url: '/api/explore', headers, payload: q })
  assert.equal(r2.json().cached, true)
  const r3 = await app.inject({ method: 'POST', url: '/api/explore', headers, payload: { question: '另一个问题' } })
  assert.equal(r3.statusCode, 200)
  const r4 = await app.inject({ method: 'POST', url: '/api/explore', headers, payload: { question: '第三个问题' } })
  assert.equal(r4.statusCode, 429)
})

test('explore returns 404 when no zhihu sources found', async t => {
  const app = await setup(t, {
    zhihuSecret: '',
    exploreWithZhihu: async () => {
      const e = new Error('没有找到相关的知乎回答，换个问法试试')
      e.statusCode = 404
      e.code = 'NO_SOURCES'
      throw e
    },
  })
  const headers = await guest(app)
  const r = await app.inject({ method: 'POST', url: '/api/explore', headers, payload: { question: '冷门到没人讨论的问题' } })
  assert.equal(r.statusCode, 404)
  assert.equal(r.json().error.code, 'NO_SOURCES')
})

test('chat and explore quotas are independent and all messages can be restored', async t => {
  const app = await setup(t, {
    chatLimit: 1, exploreDailyLimit: 1, zhihuSecret: '',
    answerQuestion: async () => ({ content: '测试回复', citations: [], safety: false }),
    exploreWithZhihu: async () => ({
      hook: '探索', intro: '测试', suggestions: [], sources: [{ id: 's1', author: '甲', votes: 1, excerpt: '摘要', url: 'https://www.zhihu.com/q/1' }],
      stances: [
        { id: 'a', label: '观点甲', claim: '甲', evidence: '依据', share: 50, axis: 'for', sources: [{ id: 's1', author: '甲', votes: 1, excerpt: '摘要', url: 'https://www.zhihu.com/q/1' }] },
        { id: 'b', label: '观点乙', claim: '乙', evidence: '依据', share: 50, axis: 'against', sources: [{ id: 's1', author: '甲', votes: 1, excerpt: '摘要', url: 'https://www.zhihu.com/q/1' }] },
      ],
    }),
  })
  const headers = await guest(app)
  await publish(app)
  assert.equal((await app.inject({ method: 'POST', url: '/api/explore', headers, payload: { question: '独立额度' } })).statusCode, 200)
  assert.equal((await app.inject({ method: 'POST', url: `/api/topics/${topic.id}/chat`, headers, payload: { question: '仍可追问' } })).statusCode, 200)
  const all = await app.inject({ url: '/api/messages', headers })
  assert.equal(all.statusCode, 200)
  assert.equal(all.json().messages.length, 2)
  assert.equal(all.json().messages[0].topicTitle, topic.title)
  assert.equal((await app.inject({ method: 'POST', url: '/api/explore', headers, payload: { question: '第二个问题' } })).json().error.code, 'EXPLORE_QUOTA')
  assert.equal((await app.inject({ method: 'POST', url: `/api/topics/${topic.id}/chat`, headers, payload: { question: '第二次' } })).json().error.code, 'CHAT_QUOTA')
})

test('topic share is public, idempotent, claimable and revocable', async t => {
  const app = await setup(t)
  const alice = await guest(app), bob = await guest(app)
  await publish(app)
  const share = (await app.inject({ method: 'POST', url: `/api/topics/${topic.id}/share`, headers: alice })).json()
  assert.ok(share.path.startsWith('/t/'))
  const again = await app.inject({ method: 'POST', url: `/api/topics/${topic.id}/share`, headers: alice })
  assert.equal(again.json().id, share.id)
  const pub = await app.inject(`/api/topic-shares/${share.id}`)
  assert.equal(pub.statusCode, 200)
  assert.equal(pub.json().topic.id, topic.id)
  const claim = await app.inject({ method: 'POST', url: `/api/topic-shares/${share.id}/claim`, headers: bob, payload: { stanceId: 'overview', note: '被朋友说动' } })
  assert.equal(claim.statusCode, 200, claim.body)
  assert.equal(claim.json().topic.id, topic.id)
  assert.equal(claim.json().record.stanceLabel, '先看全局')
  assert.equal(claim.json().record.axis, undefined)
  assert.equal(claim.json().curiosity, 5)
  const repeat = await app.inject({ method: 'POST', url: `/api/topic-shares/${share.id}/claim`, headers: bob, payload: { stanceId: 'overview', note: '被朋友说动' } })
  assert.equal(repeat.statusCode, 200, repeat.body)
  assert.equal(repeat.json().topic.id, claim.json().topic.id)
  assert.equal(app.db.prepare('SELECT claims FROM topic_shares WHERE id=?').get(share.id).claims, 1)
  assert.equal((await app.inject({ method: 'POST', url: `/api/topic-shares/${share.id}/claim`, headers: bob, payload: { stanceId: 'fake' } })).statusCode, 400)
  assert.equal((await app.inject({ method: 'DELETE', url: `/api/topic-shares/${share.id}`, headers: bob })).statusCode, 404)
  assert.equal((await app.inject({ method: 'DELETE', url: `/api/topic-shares/${share.id}`, headers: alice })).statusCode, 200)
  assert.equal((await app.inject(`/api/topic-shares/${share.id}`)).statusCode, 404)
})

test('topic share HTML is 200 with OG when valid and a friendly noindex 404 when missing, expired or revoked', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'kanshan-share-html-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const shell = join(dir, 'index.html')
  writeFileSync(shell, '<!doctype html><html><head><title>看山有见</title><meta name="description" content="默认说明" /><meta name="twitter:card" content="summary" /><meta property="og:title" content="默认" /></head><body><div id="root"></div></body></html>')
  const app = await setup(t, { webIndexPath: shell, origins: 'https://kanshan.example.com' })
  const alice = await guest(app), bob = await guest(app)
  await publish(app)
  const share = (await app.inject({ method: 'POST', url: `/api/topics/${topic.id}/share`, headers: alice })).json()

  const valid = await app.inject({ url: `/t/${share.id}` })
  assert.equal(valid.statusCode, 200)
  assert.match(valid.headers['content-type'], /text\/html/)
  assert.ok(valid.body.includes(`<title>${topic.title} · 看山有见</title>`))
  assert.ok(valid.body.includes('property="og:title"'))
  assert.ok(valid.body.includes(`property="og:url" content="https://kanshan.example.com/t/${share.id}"`))
  assert.ok(valid.body.includes('<div id="root"></div>'))

  const assertGone = async id => {
    const page = await app.inject({ url: `/t/${id}` })
    assert.equal(page.statusCode, 404)
    assert.match(page.headers['content-type'], /text\/html/)
    assert.equal(page.headers['cache-control'], 'no-cache')
    assert.ok(page.body.includes('<title>分享已失效 · 看山有见</title>'))
    assert.ok(page.body.includes('name="robots" content="noindex"'))
    assert.ok(page.body.includes('分享链接不存在或已过期'))
    assert.ok(page.body.includes('<div id="root">'))
    assert.ok(!page.body.includes(topic.title))
    assert.ok(!page.body.includes(topic.hook))
    assert.ok(!page.body.includes('og:'))
    assert.ok(!page.body.includes('twitter:'))
  }

  await assertGone('not-a-real-share')

  app.db.prepare('UPDATE topic_shares SET expires_at=? WHERE id=?').run(new Date(Date.now() - 1000).toISOString(), share.id)
  await assertGone(share.id)

  const fresh = (await app.inject({ method: 'POST', url: `/api/topics/${topic.id}/share`, headers: alice })).json()
  assert.equal((await app.inject({ method: 'DELETE', url: `/api/topic-shares/${fresh.id}`, headers: alice })).statusCode, 200)
  await assertGone(fresh.id)
  assert.equal((await app.inject({ url: `/api/topic-shares/${fresh.id}` })).statusCode, 404)
  assert.equal((await app.inject({ method: 'POST', url: `/api/topic-shares/${fresh.id}/claim`, headers: bob, payload: {} })).statusCode, 404)
})

test('shared explore topic materializes as private copy owned by the friend', async t => {
  const stubSources = [
    { id: 'zs1', author: '甲', votes: 1, excerpt: '值得', url: 'https://www.zhihu.com/q/1' },
    { id: 'zs2', author: '乙', votes: 1, excerpt: '不值得', url: 'https://www.zhihu.com/q/2' },
  ]
  const app = await setup(t, {
    zhihuSecret: '',
    exploreWithZhihu: async () => ({
      hook: '探索', intro: '测试', suggestions: [], sources: stubSources,
      stances: [
        { id: 'a', label: '值得', claim: '甲', evidence: '依据', share: 50, axis: 'for', sources: [stubSources[0]] },
        { id: 'b', label: '不值得', claim: '乙', evidence: '依据', share: 50, axis: 'against', sources: [stubSources[1]] },
      ],
    }),
  })
  const alice = await guest(app), bob = await guest(app)
  const explore = (await app.inject({ method: 'POST', url: '/api/explore', headers: alice, payload: { question: '分享私有话题' } })).json().topic
  const share = (await app.inject({ method: 'POST', url: `/api/topics/${explore.id}/share`, headers: alice })).json()
  const claim = await app.inject({ method: 'POST', url: `/api/topic-shares/${share.id}/claim`, headers: bob, payload: { stanceId: 'a' } })
  assert.equal(claim.statusCode, 200, claim.body)
  const claimedTopic = claim.json().topic
  assert.match(claimedTopic.id, /-u[0-9a-f]{16}$/)
  assert.equal(claim.json().record.axis, 'for')
  const repeat = await app.inject({ method: 'POST', url: `/api/topic-shares/${share.id}/claim`, headers: bob })
  assert.equal(repeat.statusCode, 200, repeat.body)
  assert.equal(repeat.json().topic.id, claimedTopic.id)
  assert.equal(app.db.prepare('SELECT claims FROM topic_shares WHERE id=?').get(share.id).claims, 1)
  assert.equal((await app.inject({ url: `/api/topics/${claimedTopic.id}/card`, headers: bob })).statusCode, 200)
  assert.equal((await app.inject({ url: `/api/topics/${claimedTopic.id}/card`, headers: alice })).statusCode, 404)
})
test('health exposes per-capability status without secrets', async t => {
  const unconfigured = await setup(t)
  const empty = (await unconfigured.inject('/health')).json()
  assert.equal(empty.ok, true)
  assert.equal(empty.modelConfigured, false)
  assert.equal(empty.zhihuConfigured, false)
  assert.equal(empty.oauthConfigured, false)
  assert.deepEqual(empty.dailyTopics, { enabled: false, storageAuthorized: false, at: '08:00', windows: ['08:00'], scheduleMode: 'fixed', intervalMinutes: 60, autoPublish: false, autoPublishReady: false, lastAutoPublishedAt: null })

  const configured = await setup(t, {
    zhihuSecret: 'zhihu-secret-value',
    daily: { enabled: true, storageAuthorized: true, at: '07:30', count: 3, category: '社会观察' },
  })
  const body = (await configured.inject('/health')).json()
  assert.equal(body.zhihuConfigured, true)
  assert.deepEqual(body.dailyTopics, { enabled: true, storageAuthorized: true, at: '07:30', windows: ['07:30'], scheduleMode: 'fixed', intervalMinutes: 60, autoPublish: false, autoPublishReady: false, lastAutoPublishedAt: null })
  assert.ok(typeof body.jobs === 'object' && body.jobs !== null)
  assert.ok(!JSON.stringify(body).includes('PRIVATE-KEY-SECRET'))
  assert.ok(!JSON.stringify(body).includes('zhihu-secret-value'))
})
