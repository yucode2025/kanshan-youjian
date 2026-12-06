// 上游联调自检：密钥配好之后，用与线上完全相同的调用路径验证
//   知乎热榜 → 知乎搜索 → 来源字段 → 模型连通 → 观点光谱（端到端）→ 带引用的回答（端到端）
// 只读：不写库。withUpstream 产生 2 次知乎请求；withGeneration 额外产生 1～2 次模型调用（未配置模型时为知乎直答）。
// 供 `npm run selftest -- --with-upstream [--with-generation]` 与后台「联调自检」共用。

import { sourceFieldCoverage, normalizeSources } from './zhihu.js'

export const PROBE_QUESTION = '年轻人应该先深耕一个领域，还是尽早尝试多种方向？'
export const PROBE_SEARCH = '年轻人 深耕一个领域 尝试多种方向'

/** 直接请求一次 OpenAI 兼容的 /chat/completions，与 model.js 使用相同的地址拼接方式。 */
async function pingModel(model) {
  for (let attempt = 0; attempt < 2; attempt++) {
    let temporaryFailure = false
    try {
      const response = await (model.modelTransport ?? fetch)(`${model.modelUrl.replace(/\/$/, '')}/chat/completions`, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(30000),
        headers: { Authorization: `Bearer ${model.modelKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: model.modelName, max_tokens: 8, messages: [{ role: 'user', content: '只回复 OK' }] }),
      })
      if (!response.ok) {
        temporaryFailure = [502, 503, 504, 520, 522, 524].includes(response.status)
        if (temporaryFailure && attempt === 0) continue
        throw Object.assign(new Error(`模型服务返回 HTTP ${response.status}`), { code: 'MODEL_UPSTREAM_ERROR' })
      }
      const payload = await response.json()
      if (typeof payload.choices?.[0]?.message?.content !== 'string') throw Object.assign(new Error('响应里没有 choices[0].message.content'), { code: 'MODEL_INVALID_RESPONSE' })
      return payload.choices[0].message.content.trim().slice(0, 20)
    } catch (error) {
      if (error.name === 'TimeoutError' || error.name === 'AbortError') throw error
      if (attempt === 0 && (temporaryFailure || error instanceof TypeError)) continue
      throw error
    }
  }
  throw Object.assign(new Error('模型服务暂时无法连接'), { code: 'MODEL_UPSTREAM_ERROR' })
}

/**
 * @param object
 * @param object.zhihu        createLiveZhihuClient 实例（需 configured / hot / search）
 * @param object.model        { modelUrl, modelKey, modelName, modelTransport? }，未配置传 null
 * @param object.generate     与「问看山」相同的生成函数：({ question, zhihu }) => { stances, sources, ... }
 * @param object.answer       与「追问看山」相同的回答函数：({ topic, question, history }) => { content, citations }
 * @param object.withUpstream 是否发起真实上游请求
 * @param object.withGeneration 是否发起端到端生成（消耗模型额度）
 * @param object.signal      总时长上限（后台接口受请求超时约束时传入）
 * @returns Promise<Array<{ code: string, status: 'PASS'|'FAIL'|'SKIP', detail: string, fix?: string }>>
 */
export async function runUpstreamChecks({ zhihu, model = null, generate, answer, withUpstream = false, withGeneration = false, question = PROBE_QUESTION, searchQuery = PROBE_SEARCH, signal }) {
  const results = []
  const add = (code, status, detail, fix) => {
    results.push(fix && status === 'FAIL' ? { code, status, detail, fix } : { code, status, detail })
    return status === 'FAIL'
  }
  // 被总时长中止时，把原因写进错误信息，避免误判为密钥问题。
  const failure = error => `${signal?.aborted ? '总时长超限被中止，前一项检查可能偏慢；' : ''}${error?.code ?? 'UNKNOWN'}（${error?.message ?? error}）`

  /* ---- 知乎：热榜、搜索与来源字段 ---- */
  let items = []
  if (!zhihu?.configured) {
    add('ZHIHU_UPSTREAM', 'SKIP', '未配置 ZHIHU_ACCESS_SECRET，跳过知乎联调')
  } else if (!withUpstream) {
    add('ZHIHU_UPSTREAM', 'SKIP', '未指定 --with-upstream，跳过真实上游联调')
  } else {
    try {
      const data = await zhihu.hot(10)
      add('ZHIHU_UPSTREAM', 'PASS', `知乎热榜联调成功，返回 ${data.Items.length} 条`)
    } catch (error) {
      add('ZHIHU_UPSTREAM', 'FAIL', `知乎上游联调失败：${failure(error)}`, '检查 ZHIHU_ACCESS_SECRET 是否有效或已被吊销')
    }
    try {
      const data = await zhihu.search(searchQuery, 8)
      items = Array.isArray(data?.Items) ? data.Items : []
      add('ZHIHU_SEARCH', items.length ? 'PASS' : 'FAIL', items.length ? `知乎搜索返回 ${items.length} 条` : `搜索「${searchQuery}」返回 0 条`, '检查密钥是否开通搜索接口及当日额度，或更换搜索词后重试')
    } catch (error) {
      add('ZHIHU_SEARCH', 'FAIL', `知乎搜索联调失败：${failure(error)}`, '检查密钥是否开通搜索接口及当日额度')
    }
    if (items.length) {
      const coverage = sourceFieldCoverage(items)
      const usable = normalizeSources(items, searchQuery).length
      const summary = `摘要 ${coverage.excerpt}/${coverage.total}、作者 ${coverage.author}/${coverage.total}、链接 ${coverage.url}/${coverage.total}、赞数 ${coverage.votes}/${coverage.total}`
      const missing = ['excerpt', 'author', 'url'].filter(key => coverage[key] < coverage.total)
      add('ZHIHU_SOURCE_FIELDS', missing.length ? 'FAIL' : 'PASS',
        missing.length ? `来源字段未全部命中（${summary}）。首条结果的字段名：${coverage.sampleKeys.join('、') || '无'}` : `来源字段全部命中：${summary}`,
        '按上面列出的字段名，在 server/src/zhihu.js 的 SEARCH_FIELD_KEYS 里补充映射')
      add('ZHIHU_SOURCE_USABLE', usable ? 'PASS' : 'FAIL', usable === items.length ? `${usable} 条结果全部可作为观点来源` : `${items.length} 条结果中 ${usable} 条有可用摘要`,
        '搜索结果没有一条带摘要正文，问看山会提示找不到相关回答；确认搜索接口返回了正文片段')
    }
  }

  /* ---- 模型：连通性 ---- */
  const hasModel = Boolean(model?.modelUrl && model?.modelKey && model?.modelName)
  if (!hasModel) {
    add('MODEL_UPSTREAM', 'SKIP', '未配置大模型（LLM_BASE_URL / LLM_API_KEY / LLM_MODEL），光谱与追问将回落到知乎直答')
  } else if (!withUpstream) {
    add('MODEL_UPSTREAM', 'SKIP', '未指定 --with-upstream，跳过模型联调')
  } else {
    try {
      const reply = await pingModel(model)
      add('MODEL_UPSTREAM', 'PASS', `模型 ${model.modelName} 连通，回复「${reply}」`)
    } catch (error) {
      add('MODEL_UPSTREAM', 'FAIL', `模型联调失败：${failure(error)}`, '已自动重试一次；HTTP 502/503/504/520/522/524 或网络连接失败多为上游临时波动，持续失败再检查 LLM_BASE_URL、LLM_API_KEY 与 LLM_MODEL')
    }
  }

  /* ---- 端到端：光谱与带引用的回答 ---- */
  let derived = null
  if (!withGeneration) {
    add('SPECTRUM_END_TO_END', 'SKIP', '基础联调不含端到端生成；需要时用完整联调（后台点「完整联调」，命令行加 --with-generation）')
  } else if (!zhihu?.configured) {
    add('SPECTRUM_END_TO_END', 'SKIP', '未配置 ZHIHU_ACCESS_SECRET，跳过端到端生成')
  } else {
    const started = Date.now()
    try {
      derived = await generate({ question, zhihu, signal })
      const stances = derived?.stances ?? [], sources = derived?.sources ?? []
      const cited = new Set(stances.flatMap(stance => stance.sources.map(item => item.id))).size
      if (stances.length < 2 || !sources.length || !cited) {
        throw Object.assign(new Error(`观点 ${stances.length} 个、来源 ${sources.length} 条、被引用来源 ${cited} 条`), { code: 'SPECTRUM_TOO_THIN' })
      }
      add('SPECTRUM_END_TO_END', 'PASS', `生成 ${stances.length} 个观点，引用 ${cited}/${sources.length} 条来源，耗时 ${Date.now() - started} ms（${hasModel ? '自配模型' : '知乎直答'}）`)
    } catch (error) {
      add('SPECTRUM_END_TO_END', 'FAIL', `观点光谱生成失败：${failure(error)}`, '先确认上方知乎搜索与模型检查通过；模型侧常见原因是未按 JSON 约定返回或权重不为 100，可重试或更换模型')
    }
  }
  if (!withGeneration) {
    add('CHAT_CITATION', 'SKIP', '基础联调不含追问检查；需要时用完整联调')
  } else if (!derived) {
    add('CHAT_CITATION', 'SKIP', '光谱未生成，跳过追问检查')
  } else {
    try {
      const topic = {
        id: 'selfcheck', title: question.slice(0, 200), category: '社会观察', heat: '自检',
        hook: derived.hook, intro: derived.intro, answerCount: derived.sources.length,
        stances: derived.stances, suggestions: derived.suggestions ?? [], provenance: 'zhihu',
      }
      const result = await answer({ topic, question: '这些观点各自的依据是什么？请指出出处。', history: [], signal })
      if (!result?.content?.trim()) throw Object.assign(new Error('回答为空'), { code: 'MODEL_EMPTY_ANSWER' })
      const provider = result.provider ?? (hasModel ? '自配模型' : '知乎直答')
      add('CHAT_CITATION', 'PASS', `追问回答 ${result.content.length} 字，引用 ${result.citations?.length ?? 0} 条来源（实际使用：${provider}${result.fallbackUsed ? '，已启用候补' : ''}）`)
    } catch (error) {
      add('CHAT_CITATION', 'FAIL', `带引用的追问失败：${failure(error)}`, '追问要求模型输出 {content, sourceIds} JSON 且只引用已有来源；连续失败时建议更换模型')
    }
  }
  return results
}
