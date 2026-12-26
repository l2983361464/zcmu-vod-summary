// 面板格式化小工具（参考 Limsanity/dsh-video-summary，MIT）
export function formatWhen(iso) {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const now = new Date()
  const sameDay = date.toDateString() === now.toDateString()
  const hh = String(date.getHours()).padStart(2, '0')
  const mm = String(date.getMinutes()).padStart(2, '0')
  if (sameDay) return `今天 ${hh}:${mm}`
  const yesterday = new Date(now.getTime() - 86_400_000)
  if (date.toDateString() === yesterday.toDateString()) return `昨天 ${hh}:${mm}`
  const sameYear = date.getFullYear() === now.getFullYear()
  const md = `${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
  return sameYear ? `${md} ${hh}:${mm}` : `${date.getFullYear()}-${md}`
}

export function formatCount(value) {
  const n = Number(value) || 0
  if (n >= 100_000_000) return `${(n / 100_000_000).toFixed(1)}亿`
  if (n >= 10_000) return `${(n / 10_000).toFixed(1)}万`
  return String(n)
}

const STATUS = {
  working: { text: '准备中', tone: 'busy' },
  transcribed: { text: '待总结', tone: 'warn' },
  summarized: { text: '已总结', tone: 'done' },
  failed: { text: '失败', tone: 'error' },
}

export function statusOf(status, fallback) {
  return STATUS[status] ?? { text: fallback || status || '未知', tone: 'idle' }
}

export function stageOf(stage) {
  return (
    {
      meta: '取元数据',
      parse: '解析材料',
      transcribe: '语音转写中',
      cloud: '云端转写中',
    }[stage] ?? ''
  )
}

export function dateStamp(beginText) {
  const s = String(beginText || '')
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s)
  if (!m) return { md: '待定', day: '--' }
  return { md: `${m[2]}-${m[3]}`, day: m[3] }
}

export function formatDuration(seconds) {
  const value = Math.max(0, Math.round(Number(seconds) || 0))
  const h = Math.floor(value / 3600)
  const m = Math.floor((value % 3600) / 60)
  const s = value % 60
  if (h > 0) return `${h}小时${String(m).padStart(2, '0')}分`
  if (m > 0) return `${m}分${String(s).padStart(2, '0')}秒`
  return `${s}秒`
}

export function formatCny(value) {
  const n = Number(value)
  if (!Number.isFinite(n)) return '未计价'
  if (n === 0) return '¥0.00'
  if (n < 0.01) return `¥${n.toFixed(4)}`
  return `¥${n.toFixed(2)}`
}

// 红：失败/异常未总结；绿：已总结且正文可用；灰：尚未执行或未完成（含进行中）。
export function lessonTone(record) {
  if (!record) return 'gray'
  const hasNotes =
    record.hasSummary !== undefined || record.hasConcise !== undefined
      ? Boolean(record.hasSummary || record.hasConcise)
      : Boolean(String(record.summary || record.conciseSummary || '').trim())
  if (record.status === 'failed') return 'red'
  if (record.status === 'summarized') return hasNotes ? 'green' : 'red'
  if (record.status === 'transcribed' || record.status === 'working') return 'gray'
  return hasNotes ? 'red' : 'gray'
}

// 登录轮询的完成判定：旧账号仍有效时接口照样能读到课程，不能把“课程可读”误当成“本次登录已保存”。
export function loginAttemptCompleted(intent, accountsState, coursesOk) {
  if (!coursesOk || !intent) return false
  const accounts = Array.isArray(accountsState?.accounts) ? accountsState.accounts : []
  if (intent.createNew) return accounts.length > Number(intent.beforeCount || 0)
  const changed =
    accounts.some((account) => intent.beforeUpdated?.[account.id] !== account.updatedAt) ||
    accountsState?.activeId !== intent.beforeActiveId
  return changed
}

export function lessonStatusText(record) {
  const tone = lessonTone(record)
  if (tone === 'green') return '已总结'
  if (tone === 'red') return record?.status === 'failed' ? `异常未总结：${record.error || '上次失败'}` : '异常未总结：缺少正文'
  if (record?.status === 'working') return '未总结：正在执行'
  if (record?.status === 'transcribed') return '未总结：材料已准备'
  return '未总结'
}
