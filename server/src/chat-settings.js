export const CHAT_SETTINGS = {
  LLM_SYSTEM_PROMPT: { defaultValue: '', maxLength: 2000, label: '追加提示词' },
  LLM_TEMPERATURE: { defaultValue: '0.5', maxLength: 8, label: '温度' },
  LLM_MAX_TOKENS: { defaultValue: '1200', maxLength: 8, label: '最大输出长度' },
  LLM_TIMEOUT_MS: { defaultValue: '45000', maxLength: 8, label: '超时时间' },
}

export function normalizeChatSetting(name, value) {
  const setting = CHAT_SETTINGS[name]
  if (!setting || value.length > setting.maxLength) {
    throw Object.assign(new Error(`${setting?.label ?? '模型参数'}格式无效`), { statusCode: 400, code: 'MODEL_SETTING_INVALID' })
  }
  if (name === 'LLM_SYSTEM_PROMPT') return value
  const number = Number(value)
  const valid = name === 'LLM_TEMPERATURE'
    ? Number.isFinite(number) && number >= 0 && number <= 2
    : Number.isInteger(number) && number >= (name === 'LLM_MAX_TOKENS' ? 128 : 5000) && number <= (name === 'LLM_MAX_TOKENS' ? 8000 : 55000)
  if (!valid) throw Object.assign(new Error(`${setting.label}超出允许范围`), { statusCode: 400, code: 'MODEL_SETTING_INVALID' })
  return String(number)
}

export function chatParameters(config = {}) {
  return {
    systemPrompt: config.systemPrompt || '',
    temperature: Number(config.temperature ?? CHAT_SETTINGS.LLM_TEMPERATURE.defaultValue),
    maxTokens: Number(config.maxTokens ?? CHAT_SETTINGS.LLM_MAX_TOKENS.defaultValue),
    timeoutMs: Number(config.timeoutMs ?? CHAT_SETTINGS.LLM_TIMEOUT_MS.defaultValue),
  }
}
