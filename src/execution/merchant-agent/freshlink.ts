import { Fault, type FreshAdvice, type FreshAdvisor, type FreshChoice } from '../../contracts.ts'

type ModelConfig = { baseUrl: string; model: string; apiKey: string; timeoutMs?: number }

function suggestion(choice: FreshChoice): FreshAdvice['suggestion'] {
  if (choice.approvalRequired) return 'request_dispatch'
  return choice.canSuggestLater ? 'ask_later' : 'offer'
}

// Never send task IDs, allocation details, commercial limits or free text to the provider.
function publicChoice(choice: FreshChoice, index: number) {
  const { lines, totalSen, feeSen, arriveBy, windowEnd, explicitBatchAcceptance } = choice.offer
  return {
    id: 'option-' + (index + 1),
    lines: lines.map(({ cases, daysLeft, unitPriceSen }) => ({ cases, daysLeft, unitPriceSen })),
    totalSen, feeSen, arriveBy, windowEnd, explicitBatchAcceptance,
    suggestion: suggestion(choice)
  }
}

function endpoint(baseUrl: string) {
  let url: URL
  try {
    url = new URL(baseUrl)
  } catch {
    throw new Error('商家模型服务地址无效')
  }
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
  if (url.username || url.password || url.search || url.hash ||
      !(url.protocol === 'https:' || (url.protocol === 'http:' && local))) {
    throw new Error('商家模型服务请使用 HTTPS 或本机 HTTP 根地址，不得附带凭证或查询参数')
  }
  url.pathname = url.pathname.replace(/\/+$/, '') + '/chat/completions'
  return url
}

const instructions = [
  '你代表冷链商家。仅从本轮已核验的候选中选择一个方案。金额单位为 sen，时间为次日当地时间。',
  '候选已按商家优先级排列。优先消化符合条件的短保货，再兼顾买家支出和送达时间。',
  'request_dispatch 表示须调度审批，ask_later 表示询问能否推迟到货，offer 表示提出当前报价。',
  '仅输出 JSON 对象，字段为所选候选的 id 和 suggestion。原样复制这两个字段，禁止新增或更改条款。'
].join('\n')

export function createFreshAdvisor(config?: ModelConfig): FreshAdvisor {
  if (!config) {
    return {
      mode: 'rules',
      async choose([first]) {
        if (!first) throw new Fault(409, 'NO_CANDIDATE', '没有可供选择的合规方案')
        return { id: first.id, suggestion: suggestion(first), modelCalls: 0, tokens: 0 }
      }
    }
  }

  const { baseUrl, model, apiKey, timeoutMs = 10_000 } = config
  if (!model.trim() || !apiKey.trim() || !Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 120_000) {
    throw new Error('商家模型名称、凭证或超时设置无效')
  }
  const url = endpoint(baseUrl)
  return {
    mode: 'model',
    async choose(choices) {
      if (!choices.length) throw new Fault(409, 'NO_CANDIDATE', '没有可供选择的合规方案')
      const candidates = choices.map(publicChoice)
      const originalIds = choices.map(choice => choice.id)
      const signal = AbortSignal.timeout(timeoutMs)
      try {
        const response = await fetch(url, {
          method: 'POST', signal, redirect: 'error',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + apiKey },
          body: JSON.stringify({
            model,
            messages: [
              { role: 'system', content: instructions },
              { role: 'user', content: JSON.stringify(candidates) }
            ],
            response_format: { type: 'json_object' }
          })
        })
        if (!response.ok) {
          await response.body?.cancel()
          throw new Error('Provider rejected request')
        }
        const result = await response.json() as {
          choices?: { message?: { content?: unknown } }[]
          usage?: { total_tokens?: number }
        }
        const content = result.choices?.[0]?.message?.content
        if (typeof content !== 'string') throw new Error('Missing response')
        const decision = JSON.parse(content)
        const index = candidates.findIndex(c => c.id === decision?.id)
        if (index < 0 || Object.keys(decision).length !== 2 || candidates[index].suggestion !== decision.suggestion) {
          throw new Error('Invalid candidate')
        }
        const tokens = result.usage?.total_tokens ?? 0
        if (!Number.isSafeInteger(tokens) || tokens < 0) throw new Error('Invalid usage')
        return { id: originalIds[index], suggestion: candidates[index].suggestion, modelCalls: 1, tokens }
      } catch {
        // Provider errors may include request headers or private service details.
        if (signal.aborted) throw new Fault(504, 'MODEL_TIMEOUT', '商家模型响应超时')
        throw new Fault(502, 'MODEL_UNAVAILABLE', '商家模型调用失败或返回了无效方案')
      }
    }
  }
}
