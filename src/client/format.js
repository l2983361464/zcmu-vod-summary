// 面板格式化小工具（参考 Limsanity/dsh-video-summary，MIT）
export function formatClock(seconds) {
  const value = Math.max(0, Math.round(Number(seconds) || 0))
  const h = Math.floor(value / 3600)
  const m = Math.floor((value % 3600) / 60)
  const s = value % 60
  const ss = String(s).padStart(2, '0')
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`
}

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
