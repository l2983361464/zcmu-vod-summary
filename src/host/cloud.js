import { createHash, createHmac } from 'node:crypto'
import { humanizeError } from '../shared/human-errors.js'

function cloudError(rawDetail, code = 'ASR_FAILED') {
  const raw = String(rawDetail ?? '')
  const error = new Error(humanizeError(raw) || '云端转写没有成功，请稍后再试。')
  error.code = code
  error.rawDetail = raw.slice(0, 500)
  return error
}

export const TRANSCRIPTION_PROVIDERS = [
  {
    id: 'local',
    label: '本地 faster-whisper',
    description: '用本机 Python、ffmpeg 和 Whisper 模型转写，音频不离开电脑；需要当前电脑装好运行环境。',
    fields: [],
  },
  {
    id: 'dashscope',
    label: '阿里云百炼 · Paraformer',
    description:
      '填百炼 API Key，直接把云课堂视频 URL 交给阿里云转写，不需要本机 Python 或 ffmpeg。可选填业务空间 ID（控制台显示的 WorkspaceId）；留空使用通用 DashScope 端点。',
    fields: [
      { key: 'apiKey', label: 'DashScope API Key', secret: true, required: true, placeholder: 'sk-...', hint: '阿里云百炼控制台 → API-KEY' },
      { key: 'workspaceId', label: 'Workspace ID（可选）', secret: false, required: false, placeholder: '留空使用通用端点' },
      { key: 'model', label: '模型', secret: false, required: false, default: 'paraformer-v2' },
    ],
  },
  {
    id: 'tencent',
    label: '腾讯云 · 录音文件识别',
    description:
      '填腾讯云 SecretId 和 SecretKey，直接提交云课堂录播 URL（支持 mp4，最长 5 小时），不需要本机 Python 或 ffmpeg。',
    fields: [
      { key: 'secretId', label: 'SecretId', secret: true, required: true, placeholder: 'AKID...' },
      { key: 'secretKey', label: 'SecretKey', secret: true, required: true },
      { key: 'region', label: 'Region', secret: false, required: false, default: 'ap-guangzhou' },
      {
        key: 'engine',
        label: 'EngineModelType',
        secret: false,
        required: false,
        default: '16k_zh_en_2.0',
        hint: '中英大模型 2.0 引擎，支持中文、英语和多种方言',
      },
    ],
  },
]

export function getTranscriptionProvider(id) {
  return TRANSCRIPTION_PROVIDERS.find((item) => item.id === id) ?? null
}

export function resolveProviderSettings(providerId, saved = {}) {
  const provider = getTranscriptionProvider(providerId)
  if (!provider) return {}
  const out = {}
  for (const field of provider.fields) {
    const value = saved?.[field.key]
    out[field.key] = String(value ?? field.default ?? '').trim()
  }
  return out
}

export function isProviderConfigured(providerId, settings = {}) {
  if (providerId === 'local') return true
  const provider = getTranscriptionProvider(providerId)
  if (!provider) return false
  return provider.fields
    .filter((field) => field.required)
    .every((field) => String(settings?.[field.key] ?? '').trim().length > 0)
}

function abortError() {
  const error = new Error('已取消')
  error.name = 'AbortError'
  return error
}

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortError())
      return
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(timer)
      reject(abortError())
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

function withTimeout(signal, ms) {
  if (typeof AbortSignal === 'undefined' || typeof AbortSignal.timeout !== 'function') return signal
  const timeout = AbortSignal.timeout(ms)
  if (signal && typeof AbortSignal.any === 'function') return AbortSignal.any([signal, timeout])
  return timeout
}

function extractError(data, text) {
  if (data && typeof data === 'object') {
    const nested = data.error?.message || data.error?.code || data.error
    return String(data.message || data.msg || data.error?.message || nested || '').slice(0, 500) || String(text || '').slice(0, 500)
  }
  return String(text || '').slice(0, 500)
}

async function requestJson(url, init = {}, label, { timeoutMs = 120000 } = {}) {
  const signal = withTimeout(init.signal, timeoutMs)
  let response
  try {
    response = await fetch(url, { ...init, signal })
  } catch (error) {
    if (error?.name === 'AbortError' || init.signal?.aborted) {
      const aborted = new Error('已取消')
      aborted.name = 'AbortError'
      throw aborted
    }
    throw cloudError(`${label}请求失败：${String(error?.message ?? error)}`, 'ASR_NETWORK')
  }
  const text = await response.text()
  let data = null
  if (text) {
    try {
      data = JSON.parse(text)
    } catch {
      if (response.ok) throw cloudError(`${label}返回的不是 JSON：${text.slice(0, 300)}`, 'ASR_RESPONSE')
    }
  }
  if (!response.ok) {
    const detail = extractError(data, text) || '无错误信息'
    throw cloudError(`${label}失败（HTTP ${response.status}）：${detail}`, `ASR_HTTP_${response.status}`)
  }
  if (data && typeof data === 'object' && data.code && data.message && !data.output) {
    throw cloudError(`${label}失败：${data.code} ${data.message}`, 'ASR_RESPONSE')
  }
  return data ?? {}
}

function seconds(ms) {
  const value = Number(ms)
  return Number.isFinite(value) && value > 0 ? value / 1000 : 0
}

function segmentsDuration(segments) {
  const end = Math.max(0, ...segments.map((item) => Number(item?.end) || 0))
  return Number.isFinite(end) ? end : 0
}

function parseDashScopeResult(raw) {
  const segments = []
  const transcripts = Array.isArray(raw?.transcripts) ? raw.transcripts : []
  for (const transcript of transcripts) {
    const sentences = Array.isArray(transcript?.sentences) ? transcript.sentences : []
    if (sentences.length) {
      for (const sentence of sentences) {
        const text = String(sentence?.text ?? '').trim()
        if (!text) continue
        segments.push({ start: seconds(sentence?.begin_time), end: seconds(sentence?.end_time), text })
      }
    } else {
      const text = String(transcript?.text ?? '').trim()
      if (text) segments.push({ start: 0, end: 0, text })
    }
  }
  if (!segments.length && raw?.text) segments.push({ start: 0, end: 0, text: String(raw.text).trim() })
  return segments
}

async function transcribeDashScope({ settings, videoUrl, signal, timeoutMs, onProgress }) {
  const apiKey = String(settings.apiKey ?? '').trim()
  if (!apiKey) throw new Error('未填写 DashScope API Key，请先在「转写方式」里填写并保存。')
  const model = String(settings.model || 'paraformer-v2').trim() || 'paraformer-v2'
  const workspaceId = String(settings.workspaceId ?? '').trim()
  if (workspaceId && !/^[A-Za-z0-9_-]+$/.test(workspaceId)) {
    throw new Error('DashScope Workspace ID 只能包含字母、数字、下划线和连字符。')
  }
  const base = workspaceId
    ? `https://${workspaceId}.cn-beijing.maas.aliyuncs.com/api/v1`
    : 'https://dashscope.aliyuncs.com/api/v1'
  const auth = { authorization: `Bearer ${apiKey}` }
  const submitted = await requestJson(
    `${base}/services/audio/asr/transcription`,
    {
      method: 'POST',
      headers: { ...auth, 'content-type': 'application/json', 'x-dashscope-async': 'enable' },
      body: JSON.stringify({
        model,
        input: { file_urls: [videoUrl] },
        parameters: { channel_id: [0], language_hints: ['zh', 'en'] },
      }),
      signal,
    },
    '阿里云百炼提交转写任务',
  )
  const taskId = submitted?.output?.task_id
  if (!taskId) throw cloudError(`阿里云百炼没有返回 task_id：${JSON.stringify(submitted).slice(0, 300)}`, 'ASR_RESPONSE')
  onProgress?.('submitted')
  const deadline = Date.now() + timeoutMs
  let delay = 4000
  while (true) {
    if (Date.now() > deadline) throw cloudError('阿里云百炼转写超时，请稍后重试。', 'ASR_TIMEOUT')
    await sleep(delay, signal)
    const queried = await requestJson(
      `${base}/tasks/${encodeURIComponent(taskId)}`,
      { method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, signal },
      '阿里云百炼查询转写任务',
      { timeoutMs: 60000 },
    )
    const output = queried?.output ?? {}
    const status = String(output.task_status ?? '')
    if (status === 'SUCCEEDED') {
      const results = Array.isArray(output.results) ? output.results : []
      const success = results.find((item) => item.subtask_status === 'SUCCEEDED' && item.transcription_url)
      if (!success) {
        const failed = results.find((item) => item.subtask_status === 'FAILED') || results.find((item) => item.subtask_status !== 'SUCCEEDED')
        throw cloudError(`阿里云百炼转写失败：${`${failed?.code || ''} ${failed?.message || ''}`.trim() || '没有返回可用结果'}`, 'ASR_FAILED')
      }
      const raw = await requestJson(success.transcription_url, { signal }, '读取阿里云百炼转写结果', { timeoutMs: 120000 })
      const segments = parseDashScopeResult(raw)
      if (!segments.length) throw cloudError('NO_VALID_SPEECH 阿里云百炼返回的转写结果为空。', 'ASR_EMPTY')
      const reportedMs = Number(raw?.properties?.original_duration_in_milliseconds)
      return {
        provider: 'dashscope',
        model,
        segments,
        durationSec: reportedMs > 0 ? reportedMs / 1000 : segmentsDuration(segments),
        durationSource: reportedMs > 0 ? 'reported' : 'segments',
        text: segments.map((item) => item.text).join('\n'),
      }
    }
    if (status === 'FAILED' || status === 'CANCELED' || status === 'CANCELLED' || status === 'UNKNOWN') {
      const failed = (output.results ?? []).find((item) => item.subtask_status === 'FAILED')
      const detail = failed ? `${failed.code || ''} ${failed.message || ''}`.trim() : status
      throw cloudError(`阿里云百炼转写失败：${detail}`, 'ASR_FAILED')
    }
    onProgress?.('waiting')
    delay = Math.min(delay + 2000, 15000)
  }
}

function sha256Hex(value) {
  return createHash('sha256').update(value).digest('hex')
}

function hmac(key, value) {
  return createHmac('sha256', key).update(value).digest()
}

function hmacHex(key, value) {
  return createHmac('sha256', key).update(value).digest('hex')
}

async function tencentRequest({ settings, action, payload, signal }) {
  const secretId = String(settings.secretId ?? '').trim()
  const secretKey = String(settings.secretKey ?? '').trim()
  if (!secretId || !secretKey) throw new Error('未填写腾讯云 SecretId / SecretKey，请先在「转写方式」里填写并保存。')
  const region = String(settings.region || 'ap-guangzhou').trim()
  const host = 'asr.tencentcloudapi.com'
  const service = 'asr'
  const version = '2019-06-14'
  const timestamp = Math.floor(Date.now() / 1000)
  const date = new Date(timestamp * 1000).toISOString().slice(0, 10)
  const payloadText = JSON.stringify(payload)
  const contentType = 'application/json; charset=utf-8'
  const signedHeaders = 'content-type;host'
  const canonicalHeaders = `content-type:${contentType}\nhost:${host}\n`
  const canonicalRequest = `POST\n/\n\n${canonicalHeaders}\n${signedHeaders}\n${sha256Hex(payloadText)}`
  const credentialScope = `${date}/${service}/tc3_request`
  const stringToSign = `TC3-HMAC-SHA256\n${timestamp}\n${credentialScope}\n${sha256Hex(canonicalRequest)}`
  const secretDate = hmac(`TC3${secretKey}`, date)
  const secretService = hmac(secretDate, service)
  const secretSigning = hmac(secretService, 'tc3_request')
  const signature = hmacHex(secretSigning, stringToSign)
  const authorization = `TC3-HMAC-SHA256 Credential=${secretId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`
  const result = await requestJson(
    `https://${host}`,
    {
      method: 'POST',
      headers: {
        Authorization: authorization,
        'Content-Type': contentType,
        'X-TC-Action': action,
        'X-TC-Timestamp': String(timestamp),
        'X-TC-Version': version,
        'X-TC-Region': region,
      },
      body: payloadText,
      signal,
    },
    `腾讯云 ${action}`,
    { timeoutMs: 120000 },
  )
  const response = result?.Response
  if (!response) throw cloudError('腾讯云没有返回 Response。', 'ASR_RESPONSE')
  if (response.Error) {
    throw cloudError(`腾讯云 ${action} 失败：${response.Error.Code || ''} ${response.Error.Message || ''}`.trim(), 'ASR_FAILED')
  }
  return response
}

async function transcribeTencent({ settings, videoUrl, signal, timeoutMs, onProgress }) {
  const engine = String(settings.engine || '16k_zh_en_2.0').trim() || '16k_zh_en_2.0'
  const created = await tencentRequest({
    settings,
    action: 'CreateRecTask',
    payload: { EngineModelType: engine, ChannelNum: 1, ResTextFormat: 0, SourceType: 0, Url: videoUrl },
    signal,
  })
  const taskId = created.TaskId ?? created.Data?.TaskId
  if (taskId === undefined || taskId === null || taskId === '') {
    throw cloudError('腾讯云没有返回 TaskId。', 'ASR_RESPONSE')
  }
  onProgress?.('submitted')
  const deadline = Date.now() + timeoutMs
  let delay = 5000
  while (true) {
    if (Date.now() > deadline) throw cloudError('腾讯云转写超时，请稍后重试。', 'ASR_TIMEOUT')
    await sleep(delay, signal)
    const queried = await tencentRequest({
      settings,
      action: 'DescribeTaskStatus',
      payload: { TaskId: taskId },
      signal,
    })
    const data = queried?.Data ?? {}
    const status = Number(data.Status)
    if (status === 2) {
      const details = Array.isArray(data.ResultDetail) ? data.ResultDetail : []
      const segments = []
      for (const item of details) {
        const text = String(item.FinalSentence ?? item.SliceSentence ?? item.LatestTextSummary ?? '').trim()
        if (!text) continue
        segments.push({ start: seconds(item.StartMs), end: seconds(item.EndMs), text })
      }
      if (!segments.length && data.Result) segments.push({ start: 0, end: 0, text: String(data.Result).trim() })
      if (!segments.length) throw cloudError('NO_VALID_SPEECH 腾讯云返回的转写结果为空。', 'ASR_EMPTY')
      const reportedSec = Number(data.AudioDuration)
      return {
        provider: 'tencent',
        model: engine,
        segments,
        durationSec: reportedSec > 0 ? reportedSec : segmentsDuration(segments),
        durationSource: reportedSec > 0 ? 'reported' : 'segments',
        text: segments.map((item) => item.text).join('\n'),
      }
    }
    if (status === 3) throw cloudError(`腾讯云转写失败：${data.ErrorMsg || data.StatusStr || '未知错误'}`, 'ASR_FAILED')
    onProgress?.('waiting')
    delay = Math.min(delay + 3000, 15000)
  }
}

export async function transcribeCloud({ providerId, settings, videoUrl, signal, timeoutMs = 35 * 60 * 1000, onProgress }) {
  if (providerId === 'dashscope') return transcribeDashScope({ settings, videoUrl, signal, timeoutMs, onProgress })
  if (providerId === 'tencent') return transcribeTencent({ settings, videoUrl, signal, timeoutMs, onProgress })
  throw new Error(`不支持的云端转写厂商：${providerId}`)
}
