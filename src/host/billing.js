// 云端费用估算：金额为人民币，按公开牌价估算，不读取也不改写其他插件的账本。
export const CURRENCY = 'CNY'
export const PRICING_AS_OF = '2026-12-24'

const roundMoney = (value) => Math.round((Number(value) || 0) * 1e8) / 1e8
const positive = (value) => {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? n : 0
}

// 每百万 tokens，人民币。来源：DeepSeek 官方价目页（2026-12-24 查询）。
// 旧模型别名仍由 Flash 提供并计费，按官方说明归并。
const DEEPSEEK_RATES = {
  flash: {
    offPeak: { cacheHit: 0.02, cacheMiss: 1.0, output: 4.0 },
    peak: { cacheHit: 0.04, cacheMiss: 2.0, output: 8.0 },
  },
  pro: {
    offPeak: { cacheHit: 0.15, cacheMiss: 4.5, output: 13.5 },
    peak: { cacheHit: 0.3, cacheMiss: 9.0, output: 27.0 },
  },
}
const DEEPSEEK_MODELS = {
  'deepseek-flash': 'flash',
  'deepseek-v4-flash': 'flash',
  'deepseek-v4-flash-vision-exp': 'flash',
  'deepseek-v4.1-flash': 'flash',
  'deepseek-v4-pro': 'pro',
}

export const COST_NOTES = [
  '基于模型返回的 Token 用量与云转写返回的音频时长估算，实际扣费以云厂商账单为准',
  `按 ${PRICING_AS_OF} 公开牌价估算，未扣减免费额度、资源包、代金券或限时优惠`,
  '法定节假日未单独建模，工作日按高峰/空闲时段近似估算',
]

export function normalizeUsage(raw = {}) {
  return {
    inputTokens: positive(raw?.inputTokens),
    outputTokens: positive(raw?.outputTokens),
    cacheReadTokens: positive(raw?.cacheReadTokens),
    cacheWriteTokens: positive(raw?.cacheWriteTokens),
    reasoningTokens: positive(raw?.reasoningTokens),
  }
}

export function mergeUsage(target, raw) {
  const next = normalizeUsage(raw)
  for (const key of Object.keys(next)) target[key] = positive(target?.[key]) + next[key]
  return target
}

export function usageHasTokens(usage) {
  return ['inputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens'].some((key) => positive(usage?.[key]) > 0)
}

export function isDeepSeekPeak(atMs = Date.now()) {
  const beijing = new Date(Number(atMs) + 8 * 3600 * 1000)
  const day = beijing.getUTCDay()
  if (day === 0 || day === 6) return false
  const hour = beijing.getUTCHours()
  return (hour >= 9 && hour < 12) || (hour >= 14 && hour < 18)
}

export function estimateLlmCny({ provider, model, usage, atMs = Date.now() }) {
  if (!/deepseek/i.test(String(provider ?? ''))) return null
  const tier = DEEPSEEK_MODELS[String(model ?? '').trim()]
  if (!tier) return null
  const rates = DEEPSEEK_RATES[tier][isDeepSeekPeak(atMs) ? 'peak' : 'offPeak']
  const u = normalizeUsage(usage)
  const cacheMiss = u.inputTokens + u.cacheWriteTokens
  const cost =
    (cacheMiss * rates.cacheMiss + u.cacheReadTokens * rates.cacheHit + u.outputTokens * rates.output) / 1_000_000
  return roundMoney(cost)
}

export function estimateAsrCny({ provider, model, durationSec }) {
  const seconds = Math.ceil(positive(durationSec))
  if (!seconds) return null
  if (provider === 'dashscope' && String(model ?? '').startsWith('paraformer-v2')) {
    return roundMoney(seconds * 0.00008)
  }
  if (provider === 'tencent' && /(^|_)2\.0$/i.test(String(model ?? ''))) {
    return roundMoney((seconds / 3600) * 0.8)
  }
  return null
}

export function emptyCostReport({ provider = '', model = '' } = {}) {
  return {
    currency: CURRENCY,
    estimated: true,
    pricingAsOf: PRICING_AS_OF,
    totalCny: 0,
    complete: true,
    hasUnpriced: false,
    llm: {
      provider,
      model,
      calls: 0,
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      reasoningTokens: 0,
      costCny: 0,
      priced: true,
    },
    asr: {
      calls: 0,
      totalCny: 0,
      items: [],
    },
    notes: [...COST_NOTES],
  }
}

export function addLlmUsage(report, { provider, model, usage, atMs = Date.now() }) {
  const llm = report.llm
  if (!llm.provider) llm.provider = provider || ''
  if (!llm.model) llm.model = model || ''
  llm.calls += 1
  mergeUsage(llm, usage)
  const cost = estimateLlmCny({ provider: llm.provider || provider, model: llm.model || model, usage, atMs })
  if (cost === null) {
    llm.priced = false
    report.complete = false
    report.hasUnpriced = true
    return report
  }
  llm.costCny = roundMoney(llm.costCny + cost)
  report.totalCny = roundMoney(report.totalCny + cost)
  return report
}

export function addAsrUsage(report, { courseId = '', title = '', provider, model, durationSec, durationSource = 'reported' }) {
  if (!provider || provider === 'local') return report
  const seconds = Math.ceil(positive(durationSec))
  const cost = estimateAsrCny({ provider, model, durationSec })
  const item = {
    courseId: String(courseId || ''),
    title: String(title || ''),
    provider: String(provider),
    model: String(model || ''),
    durationSec: positive(durationSec),
    billableSec: seconds,
    durationSource,
    costCny: cost,
  }
  report.asr.items.push(item)
  report.asr.calls += 1
  if (cost === null) {
    report.complete = false
    report.hasUnpriced = true
    return report
  }
  report.asr.totalCny = roundMoney(report.asr.totalCny + cost)
  report.totalCny = roundMoney(report.totalCny + cost)
  return report
}
