const CHAT_ERROR_TEXT: Record<string, string> = {
  MODEL_NOT_CONFIGURED: '演示环境暂未开通人工智能回答',
  MODEL_RESPONSE_FAILED: '回答生成失败，请重试',
  CHAT_QUOTA: '今日追问次数已用完，明天再来吧',
  CHAT_BUSY: '上一条还在回复中，请稍等',
  CHAT_INTERRUPTED: '回复中断了，请重新发送',
  NETWORK_ERROR: '网络异常，请检查连接后重试',
  SESSION_EXPIRED: '登录已过期，请重新登录',
  UNAUTHORIZED: '登录已过期，请重新登录',
  TOPIC_NOT_FOUND: '话题不存在或已下线',
  INVALID_INPUT: '输入内容不符合要求',
}

/** 聊天展示层只按错误码取固定文案，未知码不消费原始 message。 */
export function chatErrorText(code: string): string {
  return CHAT_ERROR_TEXT[code] ?? '回复失败，请重试'
}
