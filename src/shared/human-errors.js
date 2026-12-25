// 把云端/网络的机器错误翻译成用户能看懂、知道下一步怎么做的话；技术原文只记录在 errorDetail，不直接展示。
export const NO_SPEECH_MESSAGE = '这节课的录播没有声音或信号丢失，无法转写，请联系老师补录。'

const RULES = [
  {
    test: /SUCCESS_WITH_NO_VALID_FRAGMENT|NO_VALID_(?:SPEECH|FRAGMENT)|没有检测到有效语音|未检测到有效语音|no valid (?:speech|fragment)/i,
    message: NO_SPEECH_MESSAGE,
  },
  { test: /(?:用户)?jwt\s*过期|jwt\s*expired|登录(?:态|凭证)?(?:已)?过期|invalid token|token\s*(?:已)?过期/i, message: '云课堂登录已过期或登录态无效，请在面板顶部重新登录当前账号。' },
  {
    test: /Arrearage|InsufficientBalance|insufficient[_\s-]*balance|余额不足|欠费|AccountNotEnough/i,
    message: '云转写云厂商账户余额不足或已欠费，请先充值或换用其他已配置的转写方式。',
  },
  {
    test: /Throttling|RequestLimitExceeded|rate[_\s-]*limit|TooManyRequests|QPS|请求过于频繁|限流|HTTP\s*429/i,
    message: '云端转写请求太频繁，已被暂时限流；请等一会儿再试，不要连续重复点击。',
  },
  {
    test: /quota|额度已用完|配额不足|ResourceExhausted/i,
    message: '云端服务额度不足或已用完，请检查云厂商账户额度，或改用本地 faster-whisper。',
  },
  {
    test: /InvalidApiKey|InvalidAccessKeyId|SignatureDoesNotMatch|AuthFailure|AccessDenied|Unauthorized|InvalidCredential|InvalidParameter\.ApiKey|invalid[_\s-]*api[_\s-]*key|api[_\s-]*key.*(?:无效|invalid)|SecretId.*(?:无效|invalid)|SecretKey.*(?:无效|invalid)|签名.*(?:错误|不匹配)|API\s*Key.*(?:无效|错误)/i,
    message: '云转写凭证无效或没有权限，请在「转写方式」检查 API Key、SecretId / SecretKey 或工作空间配置。',
  },
  {
    test: /FileDownload|DownloadFile|download(?:ing)?.*(?:fail|error)|failed to download|无法下载|下载.*失败|FileNotFound|NoSuchFile|文件不存在/i,
    message: '云课堂录播文件暂时无法读取（可能是下载失败或链接已过期），请稍后重试；一直失败请联系老师检查回放。',
  },
  {
    test: /InvalidFileFormat|InvalidAudio|Unsupported[_\s-]*(?:File|Format|Audio)|decode[_\s-]*(?:fail|error)|解码失败|格式不支持|unsupported (?:format|codec)/i,
    message: '这个录播文件的格式无法被云端转写识别，建议改用本地 faster-whisper，或请老师重新导出录音。',
  },
  {
    test: /FileTooLarge|TooLarge|too (?:large|long)|exceeds?.*(?:limit|duration|size)|时长.*(?:超过|超出)|文件.*(?:过大|超限)/i,
    message: '录播太长或文件太大，超出了云端转写限制；可以改用本地 faster-whisper，或把录音分段后再转写。',
  },
  {
    test: /InvalidRegion|region.*(?:not support|invalid|unsupported)|workspace.*(?:invalid|not found)|InvalidEndpoint/i,
    message: '云端转写的地域或工作空间配置不正确，请在「转写方式」检查 Region / Workspace ID。',
  },
  {
    test: /timed?\s*out|timeout|TimeoutError|超时/i,
    message: '云端转写等了太久没有完成，可能是网络慢或云端排队；请稍后再试。',
  },
  {
    test: /ENOTFOUND|ECONNREFUSED|ECONNRESET|EAI_AGAIN|ETIMEDOUT|fetch failed|socket hang up|network|ConnectTimeout|请求失败|网络连接/i,
    message: '连接云端服务失败，通常是网络不稳定或服务暂时连不上；请检查网络后再试。',
  },
  {
    test: /InternalError|ServiceUnavailable|temporarily unavailable|服务器内部错误|服务暂时不可用|HTTP\s*5\d\d/i,
    message: '云端服务暂时出故障了，请过一会儿再试。',
  },
  {
    test: /没有返回\s*(?:task_id|TaskId|Response)|返回的数据不完整|无效的响应/i,
    message: '云厂商返回的数据不完整，请稍后重试；如果一直失败，可以换一个转写引擎。',
  },
  {
    test: /context[_\s-]*length|maximum context|上下文.*(?:超|过长)|超出.*上下文/i,
    message: '课堂内容超过了当前模型能处理的长度，请在插件设置里换用上下文更大的模型，或减少课件材料后再试。',
  },
  {
    test: /model.*(?:not found|unavailable|does not exist)|模型.*(?:不存在|不可用)|No such model/i,
    message: '当前选择的模型不可用，请在 DSH 模型设置或插件 summaryModel 配置里换一个可用模型。',
  },
  {
    test: /InvalidParameter|InvalidArgument|bad request|参数错误|HTTP\s*400/i,
    message: '提交给云端转写的参数或所选模型/引擎不被接受，请检查「转写方式」中的模型设置后重试。',
  },
  {
    test: /返回的转写结果为空|返回值.*为空|empty (?:result|transcript)|result is empty/i,
    message: '这节课没有识别出老师讲话，录播可能没有声音或只有杂音；请检查回放，必要时联系老师补录。',
  },
]

const MACHINE_TEXT = /(?:[A-Za-z][A-Za-z0-9]*[._][A-Za-z0-9_.]+|[A-Z][A-Z0-9_]{4,}|HTTP\s*\d{3}|[A-Za-z]+(?:Error|Exception)\b|\b(?:failed|error|invalid|unknown|timeout)\b)/i

export function humanizeError(value) {
  const raw = (typeof value === 'string' ? value : String(value?.message ?? value ?? '')).trim()
  if (!raw) return ''
  for (const rule of RULES) if (rule.test.test(raw)) return rule.message
  // 已经是中文人话（且没有夹杂英文机器错误）就原样保留，例如“还没有总结”。
  if (/[\u4e00-\u9fff]/.test(raw) && !MACHINE_TEXT.test(raw)) return raw
  return '处理没有成功，但云端没有给出容易理解的原因。请稍后再试；如果一直失败，请检查「转写方式」里的模型和密钥配置。'
}

export function extractTechnicalDetail(value) {
  if (!value) return ''
  if (typeof value === 'object' && typeof value.rawDetail === 'string') return value.rawDetail.slice(0, 500)
  const raw = (typeof value === 'string' ? value : String(value?.message ?? value ?? '')).trim()
  for (const rule of RULES) {
    const match = rule.test.exec(raw)
    if (match) return match[0].slice(0, 500)
  }
  return MACHINE_TEXT.test(raw) ? raw.slice(0, 500) : ''
}
