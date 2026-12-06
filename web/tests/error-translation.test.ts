// 横切关注点：后端业务错误码到用户可读文案的翻译（spec 5.2.1 第 3 条）
import { describe, expect, it, vi } from 'vitest'
import { ApiError, friendlyMessage } from '../src/api/client'

describe('friendlyMessage 错误码翻译', () => {
  const cases: Array<[string, string]> = [
    ['SESSION_EXPIRED', '登录已过期，请重新登录'],
    ['UNAUTHORIZED', '登录已过期，请重新登录'],
    ['CHAT_QUOTA', '今日追问次数已用完，明天再来吧'],
    ['CHAT_BUSY', '上一条还在回复中，请稍等'],
    ['MODEL_NOT_CONFIGURED', 'AI 服务暂未配置，请稍后再试'],
    ['MODEL_RESPONSE_FAILED', '回答生成失败，请重试'],
    ['TOPIC_NOT_FOUND', '话题不存在或已下线'],
    ['INVALID_INPUT', '输入内容不符合要求'],
    ['ZHIHU_NOT_CONFIGURED', '知乎官方授权尚未开放'],
    ['NETWORK_ERROR', '网络异常，请检查连接后重试'],
  ]

  it.each(cases)('%s -> %s', (code, expected) => {
    expect(friendlyMessage(new ApiError(400, code, '原始信息'))).toBe(expected)
  })

  it('未收录错误码（如 OAUTH_NOT_CONFIGURED）兜底为服务端 message', () => {
    expect(friendlyMessage(new ApiError(503, 'OAUTH_NOT_CONFIGURED', '知乎登录尚未配置'))).toBe('知乎登录尚未配置')
  })

  it('未知错误码且 message 为空时兜底为 fallback 文案', () => {
    expect(friendlyMessage(new ApiError(500, 'SOME_NEW_CODE', ''))).toBe('操作失败，请稍后再试')
  })

  it('非 ApiError（网络异常等）兜底为 fallback 文案', () => {
    expect(friendlyMessage(new TypeError('fetch failed'))).toBe('操作失败，请稍后再试')
    expect(friendlyMessage(undefined, '自定义兜底')).toBe('自定义兜底')
  })
})

describe('过期游客注册恢复', () => {
  it('旧 token 返回 401 后清除会话并无鉴权重试注册', async () => {
    vi.resetModules()
    vi.stubEnv('VITE_USE_API', '1')
    localStorage.setItem('kanshan-token', 'expired-token')
    const calls: RequestInit[] = []
    vi.stubGlobal('fetch', vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      calls.push(init ?? {})
      if (calls.length === 1) return Response.json({ error: { code: 'SESSION_EXPIRED', message: '会话不存在或已过期' } }, { status: 401 })
      return Response.json({
        token: 'new-token',
        user: { id: 'u1', nickname: '测试读者', guest: false, interests: [], settings: { voice: false }, curiosity: 0 },
      }, { status: 201 })
    }))

    const { accountAuth, getToken } = await import('../src/api/client')
    const user = await accountAuth('register', 'reader_one', 'a-long-test-password')

    expect(user.id).toBe('u1')
    expect(calls).toHaveLength(2)
    expect((calls[1].headers as Record<string, string>).Authorization).toBeUndefined()
    expect(getToken()).toBe('new-token')
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
    localStorage.clear()
  })
})