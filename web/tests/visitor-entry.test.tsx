// 所属路径：新访客进入
// 前置状态：API 数据层（VITE_USE_API=1），完整应用（含路由守卫）；访客浏览器中没有会话
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { Topic } from '../src/types'

const TOKEN_KEY = 'kanshan-token'
const SIGNED_OUT_KEY = 'kanshan-signed-out'

const topic: Topic = {
  id: 'demo-ai-cs',
  title: 'AI 都能写代码了，现在读计算机专业还值得吗？',
  category: '科技 AI',
  heat: '1286 万热度',
  hook: '技术变化很快，专业学习和职业选择可以怎样一起考虑？',
  intro: '大模型编码能力快速提升……',
  answerCount: 2140,
  suggestions: ['初级岗位真的在减少吗？'],
  provenance: 'demo',
  stances: [
    {
      id: 'a', label: '依然值得', claim: 'AI 抬高了工程师的上限。', evidence: '多位一线工程师提到……', share: 60, axis: 'for',
      sources: [{ id: 's1', author: '后端老兵', votes: 18234, excerpt: '会写代码从来不是门槛。', url: 'https://www.zhihu.com/answer/1' }],
    },
    {
      id: 'c', label: '不建议盲选', claim: '跟风报考的风险被低估了。', evidence: '部分回答引用就业报告……', share: 40, axis: 'against',
      sources: [{ id: 's4', author: '数据观察者', votes: 4310, excerpt: '别把它当成稳赚不赔的选择。', url: 'https://www.zhihu.com/answer/2' }],
    },
  ],
}

const guestUser = { id: 'g1', nickname: '游客', guest: true, username: null, zhihuLinked: false, interests: [], settings: { voice: false }, curiosity: 0 }

const notFound = () => Response.json({ error: { code: 'NOT_FOUND', message: 'not stubbed' } }, { status: 404 })

interface Stubs {
  zhihuRequired?: boolean
  /** 游客会话接口的返回；默认成功。 */
  guest?: () => Response
  /** 会话恢复接口 /me 的返回；默认不涉及（没有 token 时不会调用）。 */
  me?: () => Response
}

/** 记录所有请求路径，便于断言“是否建立过游客会话”。 */
function stubFetch(stubs: Stubs = {}) {
  const calls: string[] = []
  const explorations: Array<{ question: string } | { hotId: string }> = []
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    calls.push(url)
    if (url.endsWith('/auth/providers')) return Response.json({ password: !stubs.zhihuRequired, zhihu: Boolean(stubs.zhihuRequired), zhihuRequired: Boolean(stubs.zhihuRequired) })
    if (url.endsWith('/auth/zhihu/callback')) return Response.json({ token: 'zhihu-token', user: { ...guestUser, guest: false, zhihuLinked: true, interests: ['科技 AI'] } })
    if (url.endsWith('/api/explore')) {
      explorations.push(JSON.parse(String(init?.body)))
      return Response.json({ topic, generatedAt: '2026-12-05T00:00:00Z' })
    }
    if (url.includes('/auth/guest')) return stubs.guest ? stubs.guest() : Response.json({ token: 'guest-token', user: guestUser })
    if (url.endsWith('/me') && stubs.me) return stubs.me()
    if (url.endsWith('/api/messages')) return Response.json({ messages: [
      { id: 'q1', role: 'user', content: '记录里的一条追问', topicId: topic.id, topicTitle: topic.title, date: '2026-12-05T00:00:00Z' },
    ] })
    if (url.includes('/api/interests')) {
      const body = JSON.parse(String(init?.body ?? '{}')) as { interests?: string[] }
      return Response.json({ interests: body.interests ?? [] })
    }
    if (url.includes('/api/today')) return Response.json({ date: '2026-11-25', contentDate: '2026-11-25', picks: [topic], more: [], read: [] })
    if (url.endsWith('/api/preview/hot?v=2')) return Response.json({ items: [{ id: '12345', title: topic.title }] })
    if (url.includes('/api/hot')) return Response.json({ items: [{ title: topic.title, heat: '100 万热度', url: 'https://www.zhihu.com/question/1' }] })
    return notFound()
  }))
  const guestCalls = () => calls.filter((url) => url.includes('/auth/guest')).length
  return { guestCalls, calls, explorations }
}

async function renderApp(path = '/') {
  vi.resetModules()
  vi.stubEnv('VITE_USE_API', '1')
  window.history.replaceState({}, '', path)
  const { default: App } = await import('../src/App')
  render(<App />)
}

describe('新访客进入', () => {
  it.each(['/explore/hot/12345', '/thinking', '/t/share-id', '/s/share-id'])('强制知乎登录时拦截未登录访问 %s', async path => {
    const { guestCalls } = stubFetch({ zhihuRequired: true })
    await renderApp(path)

    expect(await screen.findByRole('button', { name: '使用知乎登录' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: '账号登录' })).toBeNull()
    expect(screen.queryByRole('button', { name: '先随便看看' })).toBeNull()
    expect(window.location.pathname).toBe('/login')
    expect(guestCalls()).toBe(0)
  })

  it('旧中文提问链接移除地址栏里的正文后继续登录', async () => {
    const { explorations } = stubFetch({ zhihuRequired: true })
    await renderApp('/explore?q=预览热议')
    expect(await screen.findByRole('button', { name: '使用知乎登录' })).toBeTruthy()
    expect(window.location.search).toBe('')
    expect(window.history.state.usr).toEqual({ returnTo: '/explore', question: '预览热议' })
    expect(explorations).toHaveLength(0)
  })

  it('未登录可浏览首页热议，查看观点时进入知乎登录页', async () => {
    const { guestCalls, calls } = stubFetch({ zhihuRequired: true })
    await renderApp()
    const headline = await screen.findByRole('link', { name: new RegExp(topic.title.replace(/[？?]/g, '')) })
    expect(window.location.pathname).toBe('/')
    expect(guestCalls()).toBe(0)
    expect(calls.some(path => path.includes('/api/today') || path.includes('/api/hot'))).toBe(false)
    await userEvent.click(headline)
    expect(await screen.findByRole('button', { name: '使用知乎登录' })).toBeTruthy()
    expect(window.history.state.usr.returnTo).toBe('/explore/hot/12345')
    await userEvent.click(screen.getByRole('link', { name: '返回首页预览' }))
    expect(await screen.findByRole('heading', { name: '今日话题' })).toBeTruthy()
    await userEvent.click(screen.getByRole('link', { name: '问看山', exact: true }))
    expect(await screen.findByRole('heading', { name: '问看山', exact: true })).toBeTruthy()
    expect(calls.filter(path => path.endsWith('/api/preview/hot?v=2'))).toHaveLength(1)
    const hotLink = await screen.findByRole('link', { name: topic.title })
    expect(hotLink.getAttribute('href')).toBe('/explore/hot/12345')
    await userEvent.click(hotLink)
    expect(await screen.findByRole('button', { name: '使用知乎登录' })).toBeTruthy()
    expect(window.history.state.usr.returnTo).toBe('/explore/hot/12345')
  })

  it('登录后热议入口只提交编号，生成后打开个人话题编号', async () => {
    localStorage.setItem(TOKEN_KEY, 'signed-in-fixture')
    const { explorations } = stubFetch({ zhihuRequired: true, me: () => Response.json({ user: { ...guestUser, zhihuLinked: true, guest: false } }) })
    await renderApp('/explore/hot/12345')
    await waitFor(() => expect(window.location.pathname).toBe(`/topic/${topic.id}`))
    expect(explorations).toEqual([{ hotId: '12345' }])
    expect(window.location.search).toBe('')
  })

  it('已登录首页不下载完整追问记录，进入我的思考后才读取一次', async () => {
    localStorage.setItem(TOKEN_KEY, 'signed-in-fixture')
    const { calls } = stubFetch({
      zhihuRequired: true,
      me: () => Response.json({ user: { ...guestUser, guest: false, zhihuLinked: true } }),
    })
    await renderApp()
    await screen.findByRole('heading', { name: topic.title })
    expect(calls.filter(path => path.endsWith('/api/messages'))).toHaveLength(0)

    await userEvent.click(screen.getByRole('link', { name: '我的思考' }))
    expect(await screen.findByText('1 次提问')).toBeTruthy()
    await userEvent.click(screen.getByRole('link', { name: /我的追问/ }))
    expect(await screen.findByText('记录里的一条追问')).toBeTruthy()
    expect(calls.filter(path => path.endsWith('/api/messages'))).toHaveLength(1)
  })

  it('可预览问看山和填写问题，提交时保留问题并引导登录', async () => {
    const { calls, guestCalls } = stubFetch({ zhihuRequired: true })
    await renderApp('/explore')
    const field = await screen.findByRole('textbox', { name: '你的问题' })
    const question = '先工作还是继续升学？'
    await userEvent.type(field, question)
    await userEvent.click(screen.getByRole('button', { name: '登录后查找观点' }))
    expect(await screen.findByRole('button', { name: '使用知乎登录' })).toBeTruthy()
    expect(window.history.state.usr).toEqual({ returnTo: '/explore', question })
    expect(window.location.search).toBe('')
    expect(calls.some(path => path.endsWith('/api/explore'))).toBe(false)
    expect(guestCalls()).toBe(0)
  })

  it('知乎授权后接着查找登录前填写的问题', async () => {
    const { explorations, guestCalls } = stubFetch({ zhihuRequired: true })
    const question = '先工作还是继续升学？'
    sessionStorage.setItem('kanshan-oauth-return', JSON.stringify({ path: '/explore', question }))
    await renderApp('/login/zhihu?code=test-code&state=test-state')

    await waitFor(() => expect(explorations).toEqual([{ question }]))
    expect(localStorage.getItem(TOKEN_KEY)).toBe('zhihu-token')
    expect(guestCalls()).toBe(0)
  })

  it('没有会话的访客打开首页：静默建立游客，直接看到今日话题，不出现登录表单和兴趣选择', async () => {
    const { guestCalls } = stubFetch()
    await renderApp()

    expect(await screen.findByText(topic.title)).toBeTruthy()
    expect(guestCalls()).toBe(1)
    expect(localStorage.getItem(TOKEN_KEY)).toBe('guest-token')
    expect(screen.queryByRole('button', { name: '登录并恢复数据' })).toBeNull()
    expect(screen.queryByText('选择感兴趣的领域')).toBeNull()
    expect(window.location.pathname).toBe('/')
  })

  it('没选过兴趣时首页给出可跳过的提示，跳过后话题仍在', async () => {
    stubFetch()
    await renderApp()
    const user = userEvent.setup()
    await screen.findByText(topic.title)

    expect(screen.getByText(/选几个感兴趣的领域/)).toBeTruthy()
    await user.click(screen.getByRole('button', { name: '先不用' }))

    await waitFor(() => expect(screen.queryByText(/选几个感兴趣的领域/)).toBeNull())
    expect(screen.getByText(topic.title)).toBeTruthy()
    expect(sessionStorage.getItem('kanshan-interests-nudge')).toBe('1')
  })

  it('从提示进入兴趣页，选完回到首页后不再提示', async () => {
    stubFetch()
    await renderApp()
    const user = userEvent.setup()
    await screen.findByText(topic.title)

    await user.click(screen.getByRole('link', { name: '选兴趣' }))
    await screen.findByText('选择感兴趣的领域')
    await user.click(screen.getByRole('button', { name: '科技 AI' }))
    await user.click(screen.getByRole('button', { name: '社会观察' }))
    await user.click(screen.getByRole('button', { name: '保存并看看热议' }))

    await screen.findByText(topic.title)
    await waitFor(() => expect(screen.queryByText(/选几个感兴趣的领域/)).toBeNull())
    expect(window.location.pathname).toBe('/')
  })

  it('游客会话建立失败时回退到登录页，仍可手动进入', async () => {
    stubFetch({ guest: () => Response.json({ error: { code: 'UNKNOWN', message: 'failed' } }, { status: 500 }) })
    await renderApp()

    expect(await screen.findByRole('button', { name: '登录并恢复数据' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '先随便看看' })).toBeTruthy()
    expect(localStorage.getItem(TOKEN_KEY)).toBeNull()
  })

  it('主动退出登录后回到登录页，本次会话内不再自动重建游客', async () => {
    sessionStorage.setItem(SIGNED_OUT_KEY, '1')
    const { guestCalls } = stubFetch()
    await renderApp()

    expect(await screen.findByRole('button', { name: '登录并恢复数据' })).toBeTruthy()
    expect(guestCalls()).toBe(0)
  })

  it('老用户的会话已过期时回到登录页，而不是悄悄换成新游客', async () => {
    localStorage.setItem(TOKEN_KEY, 'expired-token')
    const { guestCalls } = stubFetch({
      me: () => Response.json({ error: { code: 'UNAUTHORIZED', message: '请先建立会话' } }, { status: 401 }),
    })
    await renderApp()

    // 先确认会话恢复确实发生过，再断言没有自动建立游客。
    expect(await screen.findByRole('button', { name: '登录并恢复数据' })).toBeTruthy()
    expect(guestCalls()).toBe(0)
    expect(localStorage.getItem(TOKEN_KEY)).toBeNull()
    expect(sessionStorage.getItem(SIGNED_OUT_KEY)).toBe('1')
  })
})
