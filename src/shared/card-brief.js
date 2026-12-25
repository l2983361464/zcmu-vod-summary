// 课节卡片右侧的「本节小结」：从已有笔记的最高优先级部分提炼，不额外调用模型、不增加云端费用。
const BRIEF_MAX_CHARS = 78
const MAX_ITEMS = 3
const CITATION = '\\[\\d{1,2}:\\d{2}(?:[–—~-]\\d{1,2}:\\d{2})?\\](?:\\s*[–—~-、,，]\\s*\\[\\d{1,2}:\\d{2}(?:[–—~-]\\d{1,2}:\\d{2})?\\])*'

function stripMarkdown(text) {
  return String(text ?? '')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/~~([^~]+)~~/g, '$1')
    .replace(/<[^>]+>/g, '')
}

export function cleanBriefText(raw) {
  let text = stripMarkdown(raw)
  text = text.replace(new RegExp(CITATION, 'g'), '')
  text = text.replace(/[（(]\s*\d{1,2}:\d{2}(?:[–—~-]\d{1,2}:\d{2})?(?:\s*[、,，]\s*\d{1,2}:\d{2}(?:[–—~-]\d{1,2}:\d{2})?)*\s*[)）]/g, '')
  text = text.replace(/[（(]\s*[、,，;；:：/–—~\-]*\s*[)）]/g, '')
  text = text.replace(/\s*[–—~-]\s*(?=[。；;，,、.）)]|$)/g, '')
  text = text.replace(/^[\s>*#]+/, '').replace(/^[-+]\s+/, '')
  text = text.replace(/\s+/g, ' ')
  text = text.replace(/\s+([，。；：！？、）】》])/g, '$1')
  text = text.replace(/([（【《])\s+/g, '$1')
  text = text.replace(/([（(])[，,、;；:：]\s*/g, '$1')
  text = text.replace(/\s*[，,、;；:：]([)）])/g, '$1')
  text = text.replace(/[，,;；、：:\s]+$/, '')
  return text.trim()
}

function shortenText(text, maxChars = BRIEF_MAX_CHARS) {
  if (text.length <= maxChars) return text
  const head = text.slice(0, maxChars)
  let cut = -1
  for (const mark of ['。', '；', ';', '！', '？', '!', '?']) {
    const at = head.lastIndexOf(mark)
    if (at > cut) cut = at
  }
  if (cut >= Math.floor(maxChars * 0.45)) return `${head.slice(0, cut + 1).replace(/[。；;！？!?，,、：:\s]+$/, '')}…`
  let comma = -1
  for (const mark of ['，', ',', '、', '：', ':']) {
    const at = head.lastIndexOf(mark)
    if (at > comma) comma = at
  }
  if (comma >= Math.floor(maxChars * 0.55)) return `${head.slice(0, comma).replace(/[，,、；;：:\s]+$/, '')}…`
  return `${head.replace(/[，,、；;：:\s]+$/, '')}…`
}

function splitSections(markdown) {
  const sections = []
  let current = { level: 0, title: '', lines: [] }
  for (const raw of String(markdown ?? '').replace(/\r\n?/g, '\n').split('\n')) {
    const heading = /^(#{1,6})\s+(.+?)\s*$/.exec(raw)
    if (heading) {
      sections.push(current)
      current = { level: heading[1].length, title: stripMarkdown(heading[2]).trim(), lines: [] }
    } else {
      current.lines.push(raw)
    }
  }
  sections.push(current)
  return sections.filter((section) => section.title || section.lines.some((line) => line.trim()))
}

function candidateTexts(lines) {
  const out = []
  let paragraph = []
  let lastItem = null
  const flush = () => {
    if (!paragraph.length) return
    const text = paragraph.join(' ')
    paragraph = []
    lastItem = null
    if (!/^[|>]/.test(text.trim())) out.push({ raw: text, hasNested: false, paragraph: true })
  }
  for (const raw of lines) {
    const trimmed = raw.trim()
    if (!trimmed) {
      flush()
      continue
    }
    if (/^(?:#{1,6}\s|```|---+|\*\*\*+|___+)/.test(trimmed) || trimmed.startsWith('|')) {
      flush()
      continue
    }
    const item = /^(?:[-*+]|\d+[.)])\s+(.+)$/.exec(raw)
    if (item) {
      flush()
      if (!/^\[[ xX]\]\s+/.test(item[1])) {
        lastItem = { raw: item[1], hasNested: false, paragraph: false }
        out.push(lastItem)
      }
      continue
    }
    const nested = /^\s+(?:[-*+]|\d+[.)])\s+(.+)$/.exec(raw)
    if (nested) {
      if (lastItem) lastItem.hasNested = true
      // 父项若只是标题，会被跳过；子项本身是完整要点。
      lastItem = { raw: nested[1], hasNested: false, paragraph: false }
      out.push(lastItem)
      continue
    }
    if (/^\s{2,}\S/.test(raw)) continue
    if (/^>\s?/.test(raw)) {
      flush()
      lastItem = null
      out.push({ raw: raw.replace(/^>\s?/, ''), hasNested: false, paragraph: true })
      continue
    }
    paragraph.push(trimmed)
  }
  flush()
  return out
}

function looksLikeHeading(raw, cleaned) {
  const rawText = String(raw ?? '').trim()
  if (/[：:]$/.test(rawText)) return true
  return !/[。；;！？!?]/.test(cleaned) && cleaned.length < 32
}

function cleanedCandidates(sections) {
  const out = []
  for (const section of sections) {
    for (const candidate of candidateTexts(section.lines)) {
      const text = cleanBriefText(candidate.raw)
      if (text.length < 8) continue
      if (candidate.hasNested && looksLikeHeading(candidate.raw, text)) continue
      if (/[：:]$/.test(text)) continue
      out.push(shortenText(text))
    }
  }
  return out
}

function conciseCandidates(markdown) {
  const sections = splitSections(markdown)
  const top = sections.filter((section) => /★★★|非常重要/.test(section.title))
  const medium = sections.filter((section) => /★★/.test(section.title) && !/★★★/.test(section.title) && /重点/.test(section.title))
  const lower = sections.filter((section) => /★/.test(section.title) && !/★★/.test(section.title) && !/★★★/.test(section.title))
  return [...cleanedCandidates(top), ...cleanedCandidates(medium), ...cleanedCandidates(lower)]
}

function detailedCandidates(markdown) {
  const sections = splitSections(markdown)
  const emphasis = sections.filter((section) => /老师反复强调|考试提示|考试相关|考试重点/.test(section.title))
  const pitfalls = sections.filter((section) => /易错|易混/.test(section.title))
  const core = sections.filter((section) => section.level >= 3 && !/老师反复强调|考试提示|考试相关|易错|易混|自测|答案|数据来源|不确定/.test(section.title))
  return [...cleanedCandidates(emphasis), ...cleanedCandidates(pitfalls), ...cleanedCandidates(core)]
}

function isWeakFragment(text) {
  return text.length < 8 || /^(很重要|需掌握|重点|注意|小结|备注)[。.!！]?$/.test(text) || /[：:]$/.test(text)
}

function appendUnique(target, texts, seen) {
  for (const raw of texts) {
    if (target.length >= MAX_ITEMS) break
    const text = shortenText(raw)
    if (isWeakFragment(text)) continue
    const key = text.replace(/[，。；：、\s*`]/g, '').slice(0, 42)
    if (!key || seen.has(key)) continue
    seen.add(key)
    target.push({ text })
  }
}

export function extractCardBrief({ summary = '', conciseSummary = '' } = {}) {
  const items = []
  const seen = new Set()
  let fromConcise = false
  let fromDetailed = false
  const concise = String(conciseSummary ?? '').trim()
  const detailed = String(summary ?? '').trim()
  if (concise) {
    const before = items.length
    appendUnique(items, conciseCandidates(concise), seen)
    fromConcise = items.length > before
  }
  if (items.length < MAX_ITEMS && detailed) {
    const before = items.length
    appendUnique(items, detailedCandidates(detailed), seen)
    fromDetailed = items.length > before
  }
  const basis = fromConcise && fromDetailed ? 'mixed' : fromConcise ? 'concise' : fromDetailed ? 'detailed' : 'none'
  return { version: 1, basis, items }
}

export function normalizeCardBrief(value) {
  if (!value || typeof value !== 'object' || !Array.isArray(value.items)) return null
  const items = value.items
    .filter((item) => item && typeof item.text === 'string' && item.text.trim())
    .slice(0, MAX_ITEMS)
    .map((item) => ({ text: String(item.text).trim() }))
  return { version: 1, basis: typeof value.basis === 'string' ? value.basis : 'stored', items }
}
