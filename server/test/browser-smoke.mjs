// Local release smoke. Chromium and two separately built frontend modes are required.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { extname, join, resolve, sep } from 'node:path'
import { createApp } from '../src/app.js'

const [demoArg, apiArg] = process.argv.slice(2)
if (!demoArg || !apiArg) throw Error('Usage: node server/test/browser-smoke.mjs <mock-dist> <api-dist>')
const demoDir = resolve(demoArg), apiDir = resolve(apiArg)
process.env.NODE_ENV = 'test'
const chrome = process.env.CHROME_PATH || ['C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome', '/usr/bin/chromium', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find(existsSync)
if (!chrome) throw Error('Set CHROME_PATH to Chrome or Chromium')
const mime = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.png': 'image/png' }
async function asset(dir, raw) {
  const url = new URL(raw, 'http://127.0.0.1')
  const file = !extname(url.pathname) ? join(dir, 'index.html') : resolve(dir, `.${url.pathname}`)
  if (!file.startsWith(dir + sep)) throw Error('Invalid path')
  return { body: await readFile(file), type: mime[extname(file)] ?? 'application/octet-stream' }
}

let demoApiCalls = 0
const demo = createServer(async (req, res) => {
  if (req.url.startsWith('/api/')) { demoApiCalls++; res.writeHead(500).end(); return }
  try { const { type, body } = await asset(demoDir, req.url); res.writeHead(200, { 'Content-Type': type }).end(body) } catch { res.writeHead(404).end() }
})
const demoOrigin = await new Promise((ok, fail) => { demo.once('error', fail); demo.listen(0, '127.0.0.1', () => ok(`http://127.0.0.1:${demo.address().port}`)) })
const name = '学习新技能时，先看教程还是先做练习？'
const sources = [1, 2].map(i => ({ Title: `答复 ${i}`, Author: { Name: `测试答主 ${i}` }, VoteUpCount: 12 * i,
  ContentText: i === 1 ? '我会先读目录了解方法，再尝试做一道练习题。' : '我习惯先动手做一个小项目，再根据问题查教程。', Url: `https://www.zhihu.com/question/123/answer/${120 + i}` }))
const modelReply = content => Response.json({ choices: [{ message: { content: JSON.stringify(content) } }] })
const generated = { hook: '两种学习顺序，各有适用场景。', intro: '仅整理两条回答中描述的经验。', suggestions: ['这两种方法可以结合吗？'], stances: [
  { label: '先看框架', claim: '先了解教程结构再实践。', evidence: '答主描述了自己先看目录的过程。', share: 50, axis: 'for', sourceIds: ['zs1'] },
  { label: '先动手', claim: '先做小项目再查教程。', evidence: '答主描述了实践遇到问题后查资料。', share: 50, axis: 'against', sourceIds: ['zs2'] },
] }
const calls = { hot: 0, search: 0, generation: 0, review: 0, chat: 0 }
let app, browser, ws
try {
  app = await createApp({ dbPath: ':memory:', webIndexPath: join(apiDir, 'index.html'), rateLimit: 1000,
    env: { DAILY_TOPICS_ENABLED: '1', DAILY_TOPICS_AUTO_PUBLISH: '1', DAILY_TOPICS_COUNT: '1', DAILY_TOPICS_AT: '00:00', ZHIHU_STORAGE_AUTHORIZED: '1', REVIEW_LLM_ENABLED: '1', REVIEW_LLM_BASE_URL: 'https://review.example/v1', REVIEW_LLM_API_KEY: 'local-fixture-review', REVIEW_LLM_MODEL: 'fixture-reviewer' },
    modelUrl: 'https://model.example/v1', modelKey: 'local-fixture-model', modelName: 'fixture-model', zhihuSecret: 'local-fixture-zhihu',
    zhihuTransport: async url => {
      if (url.pathname.endsWith('/hot_list')) { calls.hot++; return Response.json({ Code: 0, Data: { Items: [{ Title: name, Hot: '样例热度', Url: 'https://www.zhihu.com/question/123' }] } }) }
      if (url.pathname.endsWith('/zhihu_search')) { calls.search++; return Response.json({ Code: 0, Data: { Items: sources } }) }
      throw Error('Unexpected fixture URL')
    },
    modelTransport: async (_url, { body }) => {
      const req = JSON.parse(body)
      if (req.messages[0].content.includes('只按要求输出观点光谱')) { calls.generation++; return modelReply(generated) }
      calls.chat++
      return modelReply({ content: '可先看看目录，再试做一题。[zs1]', sourceIds: ['zs1'] })
    },
    reviewTransport: async () => { calls.review++; return modelReply({ status: 'pass', summary: '摘录支持当前归纳。', issues: [] }) },
  })
  app.get('/*', async (req, reply) => {
    try { const { type, body } = await asset(apiDir, req.url); return reply.type(type).send(body) }
    catch { return reply.code(404).send() }
  })
  await app.jobs.tick()
  await app.topicReviews.tick()
  assert.deepEqual(calls, { hot: 1, search: 1, generation: 1, review: 1, chat: 0 })
  const origin = await app.listen({ port: 0, host: '127.0.0.1' })
  const dir = await mkdtemp(join(tmpdir(), 'kanshan-release-chrome-'))
  browser = spawn(chrome, ['--headless=new', '--remote-debugging-port=0', '--no-first-run', '--disable-background-networking', '--disable-default-apps', `--user-data-dir=${dir}`, 'about:blank'], { stdio: 'ignore', windowsHide: true })
  const until = async (check, label) => {
    let last
    for (let i = 0; i < 100; i++) {
      try { const val = await check(); if (val) return val } catch (error) { last = error }
      await new Promise(ok => setTimeout(ok, 100))
    }
    throw Error(`Timed out: ${label}`, { cause: last })
  }
  const port = (await until(() => readFile(join(dir, 'DevToolsActivePort'), 'utf8'), 'Chrome DevTools')).split(/\r?\n/)[0]
  const targets = await until(() => fetch(`http://127.0.0.1:${port}/json/list`).then(r => r.json()), 'Chrome target')
  ws = new WebSocket(targets.find(item => item.type === 'page').webSocketDebuggerUrl)
  await new Promise((ok, fail) => { ws.addEventListener('open', ok, { once: true }); ws.addEventListener('error', fail, { once: true }) })
  let seq = 0
  const pending = new Map(), failures = [], requests = []
  ws.addEventListener('message', event => {
    const data = JSON.parse(event.data)
    if (data.method === 'Runtime.exceptionThrown') failures.push(data.params.exceptionDetails.exception?.description ?? data.params.exceptionDetails.text)
    if (data.method === 'Network.requestWillBeSent') requests.push(data.params.request.url)
    if (!pending.has(data.id)) return
    const { ok, fail } = pending.get(data.id)
    pending.delete(data.id)
    if (data.error) fail(Error(data.error.message)); else ok(data.result)
  })
  const cdp = (method, params = {}) => new Promise((ok, fail) => { const id = ++seq; pending.set(id, { ok, fail }); ws.send(JSON.stringify({ id, method, params })) })
  const js = async expression => {
    const { result, exceptionDetails } = await cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (exceptionDetails) throw Error(exceptionDetails.exception?.description || exceptionDetails.text)
    return result.value
  }
  const wait = (expression, label) => until(() => js(expression), label)
  const text = (selector, expected) => wait(`document.querySelector(${JSON.stringify(selector)})?.textContent.includes(${JSON.stringify(expected)})`, `${selector}: ${expected}`)
  const path = expected => wait(`location.pathname === ${JSON.stringify(expected)}`, expected)
  const nav = async url => { await cdp('Page.navigate', { url }); await path(new URL(url).pathname) }
  const click = async selector => {
    await wait(`!!document.querySelector(${JSON.stringify(selector)})?.getClientRects().length`, selector)
    await js(`document.querySelector(${JSON.stringify(selector)}).click()`)
  }
  const button = async label => {
    const expr = `[...document.querySelectorAll('button')].find(e => e.textContent.includes(${JSON.stringify(label)}) && !e.disabled && e.getClientRects().length)`
    await wait(`!!${expr}`, label); await js(`${expr}.click()`)
  }
  const fill = (selector, value) => js(`(() => { const el=document.querySelector(${JSON.stringify(selector)}); Object.getOwnPropertyDescriptor(el.tagName==='TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, 'value').set.call(el, ${JSON.stringify(value)}); el.dispatchEvent(new Event('input',{bubbles:true})); })()`)
  const clear = async site => { await cdp('Storage.clearDataForOrigin', { origin: site, storageTypes: 'all' }); await js('sessionStorage.clear()') }
  const assertWidth = async () => assert(await js('document.documentElement.scrollWidth <= innerWidth + 1'))
  const save = async note => { await click('[role="radio"]'); await fill('#reading-stance-note', note); await button('记下我的看法'); await text('.reading-saved', note) }
  const ask = async question => { await fill('#ask-input', question); await click('.reading-send'); await text('.reading-transcript .reading-user-message', question); await wait(`!!document.querySelector('.reading-transcript .bubble .pre')?.textContent`, 'answer') }
  const explore = async question => {
    await fill('#explore-question', question); await button('查找观点'); await text('h1', question); return js('location.pathname')
  }
  const share = async () => {
    await js('window.__share = ""')
    await click('.reading-share-controls button')
    return wait('window.__share', 'SDK share URL')
  }
  await cdp('Page.enable'); await cdp('Runtime.enable'); await cdp('Network.enable')
  await cdp('Page.addScriptToEvaluateOnNewDocument', { source: `Object.defineProperty(navigator, 'share', { configurable:true, value: async value => { window.__share = value.url } });` })
  await cdp('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true, screenWidth: 390, screenHeight: 844 })

  await nav(`${demoOrigin}/login`)
  await button('一键体验')
  await path('/'); await text('.edition-feature h3', 'AI 都能写代码'); await assertWidth()
  await click('.edition-feature'); await text('h1', 'AI 都能写代码')
  await save('演示测试意见'); await ask('初级岗位真的在减少吗？')
  await nav(`${demoOrigin}/explore`)
  await text('h1', '问看山')
  const demoQuestion = '怎样安排小组读书讨论？'
  const demoPath = await explore(demoQuestion)
  await save('演示探索笔记'); await ask('有没有其他解释？')
  await nav(`${demoOrigin}${demoPath}`); await text('h1', demoQuestion); await text('.reading-saved', '演示探索笔记')
  await text('.reading-transcript', '有没有其他解释？')
  await nav(`${demoOrigin}/notes`)
  await wait(`!!document.querySelector('a.note-row[href="${demoPath}"]')`, 'demo note link')
  await nav(`${demoOrigin}/questions`)
  await wait(`!!document.querySelector('a.note-row[href="${demoPath}"]')`, 'demo question link')
  await nav(`${demoOrigin}/explore`); await text('h1', '问看山')
  assert.notEqual(await explore('读书小组怎样轮流记录？'), demoPath)
  await nav(`${demoOrigin}${demoPath}`); await text('h1', demoQuestion)
  const demoShare = await share()
  await clear(demoOrigin); await nav(demoShare); await text('h1', demoQuestion)
  await button('还没想好'); await click('.entry-topic-actions a.primary'); await button('一键体验')
  await path(demoPath); await text('.reading-saved', '还没想好')
  assert.equal(demoApiCalls, 0)
  assert(requests.filter(url => /^https?:/.test(url)).every(url => new URL(url).origin === demoOrigin))
  console.log('PASS demo: no API, two isolated explorations, direct reload, notes, chat and cross-session share claim')

  await nav(origin); await text('.edition-feature h3', name); await text('h2', '今日热议'); await assertWidth()
  assert(await js('Boolean(localStorage.getItem("kanshan-token"))'))
  assert.equal(calls.generation, 1)
  assert.equal(calls.hot, 2)
  await click('.edition-feature'); await text('h1', name)
  assert.equal(calls.generation, 2)
  await save('仅为内测的普通意见'); await ask('先动手和先看框架如何结合？')
  await wait(`!!document.querySelector('.reading-transcript .inline-citation[href]')`, 'inline source link')
  const publicPath = await js('location.pathname')
  await nav(origin + publicPath); await text('.reading-saved', '仅为内测的普通意见')
  await text('.reading-transcript', '先动手和先看框架如何结合？')
  const apiShare = await share()
  assert.match((await fetch(apiShare).then(r => r.text())), /og:title/)
  await nav(`${origin}/me`); await text('h1', '我的')
  await cdp('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: dir, eventsEnabled: true })
  const downloads = []
  const onDownload = event => {
    const data = JSON.parse(event.data)
    if (data.method === 'Browser.downloadProgress') downloads.push(data.params)
  }
  ws.addEventListener('message', onDownload)
  await button('导出我的数据')
  const download = await until(() => downloads.find(item => item.state === 'completed'), 'downloaded export')
  const exported = JSON.parse(await readFile(download.filePath, 'utf8'))
  ws.removeEventListener('message', onDownload)
  assert.equal(exported.format, 'kanshan-user-export')
  assert.equal(exported.records[0].note, '仅为内测的普通意见')
  assert(exported.messages.some(message => message.content === '先动手和先看框架如何结合？'))
  await text('.notice', '已导出服务端保存的完整个人数据')
  await fill('#entry-me-account ~ .entry-me-panel input[autocomplete="username"]', 'local_beta_reader')
  await fill('#entry-me-account ~ .entry-me-panel input[type="password"]', 'Fixture-beta-1234')
  await button('注册并保存当前记录'); await text('.entry-me-profile', 'local_beta_reader')
  await clear(origin); await nav(`${origin}/login`); await text('h1', '登录看山有见')
  await fill('input[autocomplete="username"]', 'local_beta_reader'); await fill('input[autocomplete="current-password"]', 'Fixture-beta-1234'); await button('登录并恢复数据')
  await wait(`location.pathname !== '/login' && !!localStorage.getItem('kanshan-token')`, 'completed account login')
  await nav(`${origin}/notes`); await text('a.note-row', '仅为内测的普通意见')
  await nav(`${origin}/explore`); await text('h1', '问看山')
  const privateQuestion = '怎样安排一次小组阅读？'
  const privatePath = await explore(privateQuestion)
  await nav(origin + privatePath); await text('h1', privateQuestion)
  const ownerSession = await js('localStorage.getItem("kanshan-token")')
  await clear(origin); await nav(apiShare); await text('h1', name)
  await button('还没想好'); await button('进入看山有见'); await wait(`location.pathname.startsWith('/topic/')`, 'claimed private topic'); await text('.reading-saved', '还没想好')
  const claimedPath = await js('location.pathname')
  assert(claimedPath === publicPath || claimedPath.startsWith(`${publicPath}-u`))
  assert(!(await js(`document.querySelector('.reading-saved').textContent.includes('仅为内测的普通意见')`)))
  await nav(origin + privatePath); await text('h1', '暂时无法打开这篇话题')
  await js(`localStorage.setItem('kanshan-token', ${JSON.stringify(ownerSession)})`)
  await nav(origin + publicPath); await text('.reading-saved', '仅为内测的普通意见')
  assert.equal(await share(), apiShare)
  await button('撤销这次分享')
  await text('.reading-toast', '分享已撤销')
  assert.equal((await fetch(apiShare)).status, 404)
  await nav(apiShare); await text('h1', '分享暂不可用')
  assert.equal(calls.review, 1)
  assert(calls.search >= 2 && calls.chat >= 1)
  assert.deepEqual(failures, [])
  console.log('PASS API: scheduled review and publication, automatic guest, real HTTP/SSE, notes, account restore, exploration, clean-browser share claim')
  await Promise.race([cdp('Browser.close').catch(() => {}), new Promise(ok => setTimeout(ok, 500))])
} finally {
  ws?.close()
  if (browser && browser.exitCode === null) browser.kill()
  await app?.close()
  await new Promise(ok => demo.close(ok))
}
