import { answerQuestion, answerWithZhihu } from './model.js'

export const CHAT_PROVIDER_POLICIES = ['llm_only', 'zhihu_first', 'llm_first']
export const DEFAULT_CHAT_PROVIDER_POLICY = 'llm_only'

/**
 * 追问的路由与线上请求共用：未配置时可换用可用服务；只有明确启用时才在失败后候补。
 * 已取消的请求不发起候补，也不把中止误报成上游服务故障。
 */
export function createChatRouter({ modelConfig, zhihu, answerLlm = answerQuestion, answerZhihu = answerWithZhihu }) {
  return async args => {
    const config = modelConfig()
    const policy = config.chatPolicy || DEFAULT_CHAT_PROVIDER_POLICY
    if (!CHAT_PROVIDER_POLICIES.includes(policy)) {
      throw Object.assign(new Error('追问服务策略无效，请在后台重新选择'), { statusCode: 503, code: 'CHAT_POLICY_INVALID' })
    }
    const providers = {
      llm: { available: Boolean(config.modelKey && config.modelUrl && config.modelName), run: answerLlm, label: '自配模型' },
      zhihu: { available: Boolean(zhihu.configured), run: answerZhihu, label: '知乎直答' },
    }
    const primaryName = policy === 'zhihu_first' ? 'zhihu' : 'llm'
    const fallbackName = primaryName === 'llm' ? 'zhihu' : 'llm'
    const primary = providers[primaryName].available ? providers[primaryName] : providers[fallbackName]
    const fallbackAllowed = policy !== 'llm_only' && providers[primaryName].available && providers[fallbackName].available
    const primaryIsFallback = primary !== providers[primaryName]
    const call = provider => provider.run({ ...args, config, zhihu })

    args.signal?.throwIfAborted()
    try {
      return { ...await call(primary), provider: primary.label, fallbackUsed: primaryIsFallback }
    } catch (error) {
      args.signal?.throwIfAborted()
      if (!fallbackAllowed || primaryIsFallback) throw error
      const fallback = providers[fallbackName]
      args.signal?.throwIfAborted()
      return { ...await call(fallback), provider: fallback.label, fallbackUsed: true }
    }
  }
}
