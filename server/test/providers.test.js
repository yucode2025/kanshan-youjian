import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { createZhihuClient } from '../src/zhihu.js'
import { answerQuestion, answerWithZhihu } from '../src/model.js'
import { topic } from './fixtures.js'

test('Zhihu HTTP adapter uses exact parameters, authorization, caching and deduplication', async()=>{
  let calls=0
  const client=createZhihuClient('test-secret',async(url,options)=>{
    calls++
    assert.equal(options.headers.Authorization,'Bearer test-secret')
    assert.equal(options.redirect,'error')
    assert.match(options.headers['X-Request-Timestamp'],/^\d{10}$/)
    assert.equal(url.pathname,'/api/v1/content/zhihu_search')
    assert.equal(url.searchParams.get('Query'),'学习')
    assert.equal(url.searchParams.get('Count'),'10')
    return Response.json({Code:0,Data:{Items:[{Title:'摘要'}]}})
  })
  const [a,b]=await Promise.all([client.search('学习',10),client.search('学习',10)])
  assert.deepEqual(a,b)
  await client.search('学习',10)
  assert.equal(calls,1)
})

test('Zhihu errors stay errors, never become empty success lists',async()=>{
  const absent=createZhihuClient('')
  await assert.rejects(absent.hot(20),{statusCode:503})
  const client=createZhihuClient('secret',async()=>Response.json({Code:403,Message:'denied'}))
  await assert.rejects(client.hot(20),{code:'ZHIHU_BUSINESS_ERROR'})
})

test('Zhida request has only documented fields',async()=>{
  const client=createZhihuClient('secret',async(url,options)=>{
    assert.equal(url.pathname,'/v1/chat/completions')
    assert.deepEqual(JSON.parse(options.body),{model:'zhida-fast-1p5',messages:[{role:'user',content:'你好'}],stream:false})
    assert.equal(options.redirect,'error')
    return Response.json({choices:[{message:{content:'你好'}}]})
  })
  assert.equal((await client.answer('你好','zhida-fast-1p5')).choices[0].message.content,'你好')
})

test('LLM adapter accepts grounded source ids and rejects fabricated references',async t=>{
  let sourceIds=['s-overview']
  const server=createServer(async(req,res)=>{
    for await(const chunk of req) { void chunk }
    res.setHeader('Content-Type','application/json')
    res.end(JSON.stringify({choices:[{message:{content:JSON.stringify({content:'先了解整体结构。',sourceIds})}}]}))
  })
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  t.after(()=>new Promise(resolve=>server.close(resolve)))
  const config={modelUrl:`http://127.0.0.1:${server.address().port}`,modelKey:'test',modelName:'test'}
  const args={topic:{...topic,provenance:'zhihu'},question:'怎么开始？',history:[],config}
  const answer=await answerQuestion(args)
  assert.equal(answer.citations[0].sourceId,'s-overview')
  sourceIds=['fabricated']
  await assert.rejects(answerQuestion(args),{code:'MODEL_RESPONSE_FAILED'})
})

test('LLM adapter applies custom prompt, temperature, token limit and timeout without weakening grounding', async () => {
  let body
  const config = {
    modelUrl: 'https://model.example/v1', modelKey: 'test', modelName: 'custom-model',
    systemPrompt: '使用生活化例子，回答不超过三段。', temperature: '0.8', maxTokens: '1500', timeoutMs: '30000',
    modelTransport: async (_url, init) => {
      body = JSON.parse(init.body)
      assert.equal(init.redirect, 'error')
      return Response.json({ choices: [{ message: { content: JSON.stringify({ content: '自定义回复 [s-overview]', sourceIds: ['s-overview'] }) } }] })
    },
  }
  const result = await answerQuestion({ topic: { ...topic, provenance: 'zhihu' }, question: '怎么开始？', history: [], config })
  assert.equal(body.temperature, 0.8)
  assert.equal(body.max_tokens, 1500)
  assert.match(body.messages[1].content, /生活化例子/)
  assert.match(body.messages[0].content, /只能依据提供的资料作答/)
  assert.equal(result.citations[0].sourceId, 's-overview')
})

test('search sources preserve official VoteUpCount including zero and keep attribution URLs', async () => {
  const client = createZhihuClient('test', async () => Response.json({ Code: 0, Data: { Items: [
    { AuthorName: '作者甲', VoteUpCount: 128, ContentText: '摘要', Url: 'https://www.zhihu.com/answer/123?utm_source=official' },
    { AuthorName: '作者乙', VoteUpCount: 0, VoteCount: 99, ContentText: '摘要', Url: 'https://www.zhihu.com/answer/456' },
  ] } }))
  const sources = await client.searchSources('测试')
  assert.equal(sources[0].votes, 128)
  assert.equal(sources[1].votes, 0)
  assert.match(sources[0].url, /utm_source=official/)
})

test('Zhida accepts known citations and rejects unknown and demo citations', async () => {
  let content = '先看全局 [s-overview]'
  const zhihu = { answer: async () => ({ choices: [{ message: { content } }] }) }
  const args = { topic: { ...topic, provenance: 'zhihu' }, question: '如何学习', history: [], zhihu }
  assert.equal((await answerWithZhihu(args)).citations[0].sourceId, 's-overview')
  content = '引用不存在 [fabricated-source]'
  await assert.rejects(answerWithZhihu(args), { code: 'MODEL_RESPONSE_FAILED' })
  content = '演示不能引用 [s-overview]'
  await assert.rejects(answerWithZhihu({ ...args, topic: { ...topic, provenance: 'demo' } }), { code: 'MODEL_RESPONSE_FAILED' })
})
