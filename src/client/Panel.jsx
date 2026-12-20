// 课堂总结面板：选课 → 选节次 → 生成笔记；下方是已保存的笔记库（搜索/筛选/详情/回到会话）。
// 样式都用 DSH 的 --dsw-* 设计令牌，自动跟随浅色/深色主题。
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { renderMarkdown } from './markdown.js'
import { noteToPlainText, renderGroupStandaloneHtml, renderStandaloneHtml } from './note.js'
import { dateStamp, formatCount, formatWhen, stageOf, statusOf } from './format.js'

const FILTERS = [
  { key: 'all', label: '全部' },
  { key: 'summarized', label: '已总结' },
  { key: 'transcribed', label: '待总结' },
  { key: 'failed', label: '失败' },
]

const GEN_MODES = [
  { key: 'full', label: '详细版' },
  { key: 'brief', label: '精简版' },
  { key: 'both', label: '两个都生成' },
]

const GEN_MODE_HINTS = {
  full: '只写详细版（单堂课复习笔记）',
  brief: '只写精简版（分级精简版）',
  both: '同一堂课同时写详细版和精简版',
}

async function getJson(path, options) {
  const res = await fetch(path, { cache: 'no-store', ...options })
  const data = await res.json().catch(() => null)
  if (!res.ok || data?.ok === false) throw new Error(data?.error || `HTTP ${res.status}`)
  return data
}

function fallbackCopyText(text) {
  try {
    const ta = document.createElement('textarea')
    ta.value = text
    ta.setAttribute('readonly', '')
    ta.style.position = 'fixed'
    ta.style.left = '-9999px'
    ta.style.top = '0'
    document.body.appendChild(ta)
    ta.select()
    const ok = document.execCommand('copy')
    ta.remove()
    return ok
  } catch {
    return false
  }
}

function compareLessonItems(a, b) {
  const la = Number(a.letiNumber) || Number.MAX_SAFE_INTEGER
  const lb = Number(b.letiNumber) || Number.MAX_SAFE_INTEGER
  if (la !== lb) return la - lb
  const ta = String(a.beginText || '')
  const tb = String(b.beginText || '')
  if (ta !== tb) return ta.localeCompare(tb)
  return String(a.title || '').localeCompare(String(b.title || ''))
}

function safeFileStem(value, fallback = '课程合集') {
  return String(value ?? '').replace(/[\\/:*?"<>|]/g, '-').replace(/\s+/g, ' ').trim() || fallback
}

function courseNameOf(item) {
  return String(item?.courseName || '').trim() || '未命名课程'
}

function stripPreviewMarkdown(value) {
  return String(value ?? '')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
}

function previewTextOf(item) {
  for (const source of [item?.summary, item?.conciseSummary]) {
    const summary = String(source || '')
    if (!summary) continue
    const lines = summary.replace(/\r/g, '').split('\n')
    for (let i = 0; i < lines.length; i++) {
      if (/^##\s+/.test(lines[i]) && /一句话主题|主题|导读|概述|先记这一句/.test(lines[i])) {
        const body = []
        for (let j = i + 1; j < lines.length; j++) {
          if (/^#{1,6}\s+/.test(lines[j])) break
          const text = lines[j].trim()
          if (!text) {
            if (body.length) break
            continue
          }
          body.push(text)
        }
        const result = stripPreviewMarkdown(body.join(' '))
        if (result) return result
      }
    }
  }
  return stripPreviewMarkdown(item?.summaryHead || item?.summary || item?.conciseSummary)
}

function hasVersion(item, mode) {
  if (!item) return false
  const full = Boolean(String(item.summary || '').trim())
  const brief = Boolean(String(item.conciseSummary || '').trim())
  if (mode === 'brief') return brief
  if (mode === 'both') return full && brief
  return full
}

function lessonTimeKeyOf(record) {
  const text = String(record?.beginText || '').trim()
  const match = /^(\d{4}-\d{2}-\d{2})[ T](\d{1,2}):(\d{2})/.exec(text)
  if (match) return `${match[1]}-${match[2].padStart(2, '0')}-${match[3]}`
  const date = (text || '未定日期').slice(0, 10)
  return `${date}-第${Number(record?.letiNumber) || 0}节`
}

function exportFileName(detail, suffix = '') {
  const brief = suffix === '-精简版'
  return `${safeFileStem(lessonTimeKeyOf(detail), '未定时间')}-${brief ? '精简版' : '详细版'}.html`
}

function downloadBlobFile(name, blob) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.style.display = 'none'
  document.body.appendChild(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 30000)
}

function downloadTextFile(name, content, type) {
  downloadBlobFile(name, new Blob([content], { type }))
}

function StatusBadge({ status, stage, statusText }) {
  const meta = statusOf(status, statusText)
  const extra = status === 'working' ? stageOf(stage) : ''
  return (
    <span className={`zv-badge zv-badge-${meta.tone}`}>
      {meta.text}
      {extra ? <em>{extra}</em> : null}
    </span>
  )
}

function HealthChip({ health, onRetry }) {
  if (!health) return null
  const provider = health.transcription?.provider || 'local'
  const cloud = provider !== 'local'
  const label = health.transcription?.label || (cloud ? '云端转写' : '本地 faster-whisper')
  const engineReady = health.transcription?.ready !== false
  const detail = [
    `转写方式：${label}${engineReady ? '' : '（未配置）'}`,
    ...(cloud
      ? ['云端 Key 只保存在本机插件数据目录']
      : [
          `ffmpeg: ${health.ffmpeg?.path ?? '未找到'}${health.ffmpeg?.ok ? '' : '（不可用）'}`,
          `Python: ${health.python?.path ?? '未找到'}${health.python?.ok ? '' : `（${health.python?.detail || '不可用'}）`}`,
          `转写：${health.backend} · 模型 ${health.model}${health.hasModel ? '' : '（未缓存，首次会下载）'}`,
        ]),
    `token: ${health.token?.ok ? '已配置' : '未配置'}`,
    `数据目录：${health.dataDir ?? ''}`,
    `笔记目录：${health.notesDir ?? ''}`,
  ].join('\n')
  if (health.ready) {
    return (
      <span className="zv-health" title={detail}>
        <span className="zv-dot" />
        <span className="zv-health-text">就绪 · {cloud ? label : `${health.backend} · ${health.model}`}</span>
      </span>
    )
  }
  const missing = []
  if (cloud) {
    if (!engineReady) missing.push('云端转写 Key')
  } else {
    if (!health.ffmpeg?.ok) missing.push('ffmpeg')
    if (!health.python?.ok) missing.push('Python/Whisper')
  }
  if (!health.token?.ok) missing.push('登录 token')
  return (
    <span className="zv-health zv-health-bad" title={detail}>
      <span className="zv-dot zv-dot-bad" />
      <span className="zv-health-text">缺少 {missing.join(' / ') || '依赖'}</span>
      <button type="button" className="zv-link-btn" onClick={onRetry}>
        重新检测
      </button>
    </span>
  )
}

function EngineSettings({ onSaved }) {
  const [config, setConfig] = useState(null)
  const [provider, setProvider] = useState('local')
  const [draft, setDraft] = useState({})
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [ok, setOk] = useState('')

  const applyConfig = (data) => {
    setConfig(data)
    setProvider(data.active || 'local')
    const nextDraft = {}
    for (const p of data.providers || []) {
      nextDraft[p.id] = {}
      for (const field of p.fields || []) nextDraft[p.id][field.key] = field.value ?? ''
    }
    setDraft(nextDraft)
  }

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const data = await getJson('/zcmu-vod/transcription-config')
      applyConfig(data)
      setError('')
    } catch (err) {
      setError(String(err?.message ?? err))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    load()
  }, [load])

  const active = config?.providers?.find((p) => p.id === provider) || null
  const values = draft[provider] || {}

  const save = async () => {
    if (!active) return
    setSaving(true)
    setError('')
    setOk('')
    try {
      const data = await getJson('/zcmu-vod/transcription-config', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ provider, values }),
      })
      applyConfig(data)
      setOk('已保存')
      onSaved?.()
    } catch (err) {
      setError(String(err?.message ?? err))
    } finally {
      setSaving(false)
    }
  }

  if (loading && !config) {
    return (
      <div className="zv-pick-card zv-engine-card">
        <div className="zv-pick-meta">加载转写方式…</div>
      </div>
    )
  }
  if (!config) {
    return (
      <div className="zv-pick-card zv-engine-card">
        <div className="zv-pick-error">
          <span>读取转写配置失败：{error}</span>
          <button type="button" className="zv-link-btn" onClick={load}>
            重试
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="zv-pick-card zv-engine-card">
      <div className="zv-pick-head">
        <div>
          <div className="zv-pick-title">转写方式</div>
          <div className="zv-pick-sub">
            没有字幕时用哪个引擎转写。选云端厂商后不需要本机 Python/ffmpeg；Key 只保存在本机插件数据目录，不写进笔记。
          </div>
        </div>
      </div>
      <div className="zv-pick-row">
        <select
          className="zv-input zv-select"
          value={provider}
          onChange={(event) => {
            setProvider(event.target.value)
            setOk('')
            setError('')
          }}
          aria-label="选择转写方式"
        >
          {config.providers.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label}
              {p.id === 'local' ? '' : p.ready ? ' · 已配置' : ' · 未配置'}
            </option>
          ))}
        </select>
        <button type="button" className="zv-btn zv-btn-primary" onClick={save} disabled={saving || !active}>
          {saving ? '保存中…' : '保存设置'}
        </button>
        {ok ? <span className="zv-token-ok">{ok}</span> : null}
        {error ? <span className="zv-token-error">{error}</span> : null}
      </div>
      {active?.description ? <div className="zv-pick-meta">{active.description}</div> : null}
      {active?.fields?.length ? (
        <div className="zv-engine-fields">
          {active.fields.map((field) => (
            <label className="zv-engine-field" key={field.key}>
              <span className="zv-engine-label">
                {field.label}
                {field.required ? ' *' : ''}
                {field.secret && field.saved ? '（已保存）' : ''}
              </span>
              <input
                className="zv-input"
                type={field.secret ? 'password' : 'text'}
                autoComplete="off"
                spellCheck={false}
                placeholder={field.secret && field.saved ? '已保存，留空保持不变' : field.placeholder || ''}
                value={values[field.key] ?? ''}
                onChange={(event) =>
                  setDraft((prev) => ({
                    ...prev,
                    [provider]: { ...(prev[provider] || {}), [field.key]: event.target.value },
                  }))
                }
              />
              {field.hint ? <span className="zv-engine-hint">{field.hint}</span> : null}
            </label>
          ))}
        </div>
      ) : (
        <div className="zv-pick-meta">本地引擎需要本机的 Python（faster-whisper）和 ffmpeg；手机端没有这些依赖时请选择上面的云端厂商。</div>
      )}
      {provider !== 'local' ? (
        <div className="zv-pick-meta">
          云端转写会把本节课的录播 URL 提交给所选厂商进行语音识别，请确认课程内容的使用许可。
        </div>
      ) : null}
    </div>
  )
}

function TokenBox({ onSaved }) {
  const [value, setValue] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [ok, setOk] = useState('')

  const submit = async (event) => {
    event.preventDefault()
    const token = value.trim()
    if (!token) {
      setError('请先粘贴 token')
      return
    }
    setSaving(true)
    setError('')
    setOk('')
    try {
      const challenge = await getJson('/zcmu-vod/login-nonce')
      await getJson('/zcmu-vod/token', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ token, nonce: challenge.nonce }),
      })
      setValue('')
      setOk('token 已保存并校验通过')
      onSaved?.()
    } catch (err) {
      setError(String(err?.message ?? err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <form className="zv-token-form" onSubmit={submit}>
      <input
        className="zv-input zv-token-input"
        type="password"
        autoComplete="off"
        placeholder="粘贴登录 token（备用方式）"
        value={value}
        onChange={(event) => setValue(event.target.value)}
      />
      <button type="submit" className="zv-btn" disabled={saving}>
        {saving ? '校验中…' : '保存 token'}
      </button>
      {error ? <span className="zv-token-error">{error}</span> : null}
      {ok ? <span className="zv-token-ok">{ok}</span> : null}
    </form>
  )
}

export function ZcmuPanel({ startSummary, openSession }) {
  const [health, setHealth] = useState(null)
  const [items, setItems] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('all')
  const [genMode, setGenMode] = useState('full')
  const [openFolders, setOpenFolders] = useState(() => new Set())
  const [expandedCards, setExpandedCards] = useState(() => new Set())
  const [exportModes, setExportModes] = useState({})
  const [groupExporting, setGroupExporting] = useState('')

  const [detailId, setDetailId] = useState('')
  const [detail, setDetail] = useState(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [detailError, setDetailError] = useState('')
  const [transcriptText, setTranscriptText] = useState('')
  const [viewMode, setViewMode] = useState('full')

  const [courses, setCourses] = useState([])
  const [courseId, setCourseId] = useState('')
  const [courseError, setCourseError] = useState('')
  const [tokenInvalid, setTokenInvalid] = useState(false)
  const [loadingCourses, setLoadingCourses] = useState(false)
  const [lessons, setLessons] = useState([])
  const [lessonId, setLessonId] = useState('')
  const [lessonsError, setLessonsError] = useState('')
  const [loadingLessons, setLoadingLessons] = useState(false)
  const [lessonTick, setLessonTick] = useState(0)
  const [batchIncludeDone, setBatchIncludeDone] = useState(false)
  const [examPrompt, setExamPrompt] = useState('')
  const [toast, setToast] = useState('')
  const pollRef = useRef(null)
  const toastTimer = useRef(null)

  const showToast = useCallback((message) => {
    setToast(message)
    clearTimeout(toastTimer.current)
    toastTimer.current = setTimeout(() => setToast(''), 6000)
  }, [])

  const refreshLibrary = useCallback(async ({ quiet = false } = {}) => {
    if (!quiet) setLoading(true)
    try {
      const data = await getJson('/zcmu-vod/library')
      setItems(Array.isArray(data.items) ? data.items : [])
      setError('')
    } catch (err) {
      if (!quiet) setError(String(err?.message ?? err))
    } finally {
      if (!quiet) setLoading(false)
    }
  }, [])

  const loadCourses = useCallback(async () => {
    setLoadingCourses(true)
    try {
      const data = await getJson('/zcmu-vod/courses')
      const list = Array.isArray(data.courses) ? data.courses : []
      setCourses(list)
      setCourseError('')
      setTokenInvalid(false)
      setCourseId((prev) => (list.some((c) => String(c.teclId) === prev) ? prev : list[0] ? String(list[0].teclId) : ''))
    } catch (err) {
      const message = String(err?.message ?? err)
      setCourses([])
      setCourseError(message)
      setTokenInvalid(/token|401|未配置|认证|授权|登录|失效|过期/i.test(message))
    } finally {
      setLoadingCourses(false)
    }
  }, [])

  const refreshHealth = useCallback(async () => {
    try {
      const data = await getJson('/zcmu-vod/health')
      setHealth(data)
      if (data?.token?.ok) await loadCourses()
      else {
        setCourses([])
        setCourseId('')
      }
    } catch {
      setHealth(null)
    }
  }, [loadCourses])

  useEffect(() => {
    refreshLibrary()
    refreshHealth()
    return () => {
      clearTimeout(toastTimer.current)
      clearInterval(pollRef.current)
    }
  }, [refreshLibrary, refreshHealth])

  useEffect(() => {
    setBatchIncludeDone(false)
  }, [courseId])

  useEffect(() => {
    if (!courseId) {
      setLessons([])
      setLessonId('')
      return
    }
    let active = true
    setLoadingLessons(true)
    setLessonsError('')
    getJson(`/zcmu-vod/lessons?teclId=${encodeURIComponent(courseId)}`)
      .then((data) => {
        if (!active) return
        const list = Array.isArray(data.lessons) ? data.lessons : []
        setLessons(list)
        setLessonId((prev) => (list.some((l) => l.courseId === prev) ? prev : ''))
      })
      .catch((err) => {
        if (!active) return
        setLessons([])
        setLessonsError(String(err?.message ?? err))
      })
      .finally(() => {
        if (active) setLoadingLessons(false)
      })
    return () => {
      active = false
    }
  }, [courseId, lessonTick])

  // 有任务在准备时勤刷，平时 20 秒；页面切后台就不刷
  useEffect(() => {
    clearInterval(pollRef.current)
    const busy = items.some((item) => item.status === 'working')
    pollRef.current = setInterval(
      () => {
        if (document.visibilityState === 'hidden') return
        refreshLibrary({ quiet: true })
      },
      busy ? 4000 : 20000,
    )
    return () => clearInterval(pollRef.current)
  }, [items, refreshLibrary])

  const selectedLesson = useMemo(() => lessons.find((l) => l.courseId === lessonId) || null, [lessons, lessonId])
  const itemById = useMemo(() => new Map(items.map((x) => [String(x.id), x])), [items])
  const selectedCourse = useMemo(
    () => courses.find((c) => String(c.teclId) === courseId) || null,
    [courses, courseId],
  )
  const courseSummaryCount = useMemo(
    () => (selectedCourse ? items.filter((x) => x.courseName === selectedCourse.name && (x.summary || x.conciseSummary)).length : 0),
    [selectedCourse, items],
  )
  const batchTargets = useMemo(
    () => (selectedCourse ? lessons.filter((l) => batchIncludeDone || !hasVersion(itemById.get(String(l.courseId)), genMode)) : []),
    [selectedCourse, lessons, batchIncludeDone, itemById, genMode],
  )
  const batchSkipped = Math.max(0, lessons.length - batchTargets.length)

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return items.filter((item) => {
      if (filter !== 'all' && item.status !== filter) return false
      if (!q) return true
      return [item.title, item.courseName, item.teacher, item.summary, item.conciseSummary].some((s) => String(s ?? '').toLowerCase().includes(q))
    })
  }, [items, query, filter])

  const filteredByCourse = useMemo(() => {
    const map = new Map()
    for (const item of filtered) {
      const name = courseNameOf(item)
      let group = map.get(name)
      if (!group) {
        group = { key: name, name, items: [], latest: '' }
        map.set(name, group)
      }
      group.items.push(item)
    }
    const groups = Array.from(map.values())
    for (const group of groups) {
      group.items.sort(compareLessonItems)
      group.latest = group.items.reduce((latest, item) => {
        const text = String(item.beginText || '')
        return text > latest ? text : latest
      }, '')
    }
    groups.sort((a, b) => {
      if (a.latest !== b.latest) return b.latest.localeCompare(a.latest)
      return a.name.localeCompare(b.name, 'zh-Hans-CN')
    })
    return groups
  }, [filtered])

  const toggleFolder = useCallback((key) => {
    setOpenFolders((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }, [])

  const toggleCard = useCallback((id) => {
    setExpandedCards((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }, [])

  const counts = useMemo(
    () => ({
      all: items.length,
      summarized: items.filter((x) => x.status === 'summarized').length,
      transcribed: items.filter((x) => x.status === 'transcribed').length,
      failed: items.filter((x) => x.status === 'failed').length,
      working: items.filter((x) => x.status === 'working').length,
    }),
    [items],
  )

  const versionRuleText = (mode, idText) => {
    if (mode === 'brief') {
      return `只写精简版（不要写详细版）。精简版按「分级精简版」格式写：首行标题用 # 《课程名》· YYYY-MM-DD 第N节 分级精简版；开头写「## 先记这一句」一段总括；正文按「## ★★★ 非常重要（老师亲口明确说）」「## ★★ 重点」「## ★ 一般」「## ○ 了解」分级整理，每条附依据时间点（老师原话、课件或转写）；严格区分老师亲口明确的重点/考试提示与按课堂份量整理的推断，不要把推断写成“必考”。写完后调用 zcmu_vod_save({ id: ${idText}, conciseSummary: "<精简版Markdown>", title: "<短标题>" }) 保存到「课堂总结」面板；如已有详细版请保留，不要覆盖。`
    }
    if (mode === 'both') {
      return `同一堂课同时生成详细版和精简版。详细版按「单堂课复习笔记」结构写完整中文总结：一句话主题、本节学习目标、教学流程（带 [mm:ss] 时间点）、核心知识点、课上例题与答案、易错点、老师反复强调/考试提示、3–6 道自测题与答案、数据来源与不确定项。精简版按「分级精简版」格式写：首行标题用 # 《课程名》· YYYY-MM-DD 第N节 分级精简版；开头写「## 先记这一句」；正文按「## ★★★ 非常重要（老师亲口明确说）」「## ★★ 重点」「## ★ 一般」「## ○ 了解」分级，每条附依据时间点，严格区分老师原话与推断。写完后调用一次 zcmu_vod_save({ id: ${idText}, summary: "<详细版Markdown>", conciseSummary: "<精简版Markdown>", takeaways: ["..."], title: "<短标题>" }) 同时保存两版到「课堂总结」面板。`
    }
    return `按「单堂课复习笔记」结构写详细版中文总结：一句话主题、本节学习目标、教学流程（带 [mm:ss] 时间点）、核心知识点、课上例题与答案、易错点、老师反复强调/考试提示、3–6 道自测题与答案、数据来源与不确定项。写完后调用 zcmu_vod_save({ id: ${idText}, summary: "<详细版Markdown>", takeaways: ["..."] }) 保存到「课堂总结」面板。`
  }

  const buildPrompt = (record) => {
    const name = record.courseName || '云课堂'
    const when = record.beginText || record.begin || ''
    const leti = record.letiNumber ?? record.leti ?? ''
    const id = record.id || record.courseId
    return `请用 zcmu_vod 插件工具总结浙江中医药大学云课堂点播的这堂课：${name} ${when} 第${leti}节（courseId=${id}）。先调用 zcmu_vod_prepare({ courseId: "${id}" }) 获取/转写本堂课内容。本次生成：${GEN_MODE_HINTS[genMode]}。只写本堂课实际出现的内容，不要混入其他节次。${versionRuleText(genMode, `"${id}"`)}文件命名、md 集中存放和详细版/精简版目录归档由插件统一处理，不要自行移动、改名或另存文件。`
  }

  const buildCoursePrompt = (course, targets) => {
    const name = course.name || '云课堂'
    const lessonLines = targets
      .map((l) => `- ${l.begin || '时间未知'}（第${l.leti ?? '?'}节）courseId=${l.courseId}`)
      .join('\n')
    const scope = batchIncludeDone
      ? '全部节次（包括已有对应版本笔记的节次，已有版本需要重新生成并覆盖保存）'
      : '仅尚未生成所选版本的节次（所选版本已齐全的跳过）'
    return `请用 zcmu_vod 插件工具为整门课程《${name}》（teclId=${course.teclId}）批量生成复习笔记。\n本次生成：${GEN_MODE_HINTS[genMode]}。\n范围：${scope}，本次共 ${targets.length} 节：\n${lessonLines}\n\n处理规则：\n1. 按上面顺序逐节处理，不要跳过列表里的节次，也不要自行增删节次。\n2. 对每一节调用 zcmu_vod_prepare({ courseId: "..." }) 获取材料；如果某一节没有录播、没有字幕且转写无结果，记录失败原因，继续下一节，不要中断整个任务。\n3. 每一节都按以下要求写：${versionRuleText(genMode, '"..."')}只写这一节的内容，不要把不同节次混在一起。文件命名、md 集中存放和详细版/精简版目录归档由插件统一处理，不要自行移动、改名或另存文件。\n4. 全部完成后汇总：成功节次、失败节次及原因。`
  }

  const buildExamPrompt = (course, requirements) => {
    const name = course.name || '云课堂'
    const req = String(requirements || '').trim()
    const requirementText = req
      ? `考试要求（用户自己粘贴，是本次命题的唯一依据）：\n${req}`
      : '用户尚未提供老师要求。请先向用户询问并确认题型、题量、各题型分值或总分、考试范围、时长和难度等，再开始出卷；不要自行套用固定题型或分值。'
    return `请用 zcmu_vod 插件的课堂总结，为《${name}》生成一套期末试卷。\n${requirementText}\n题源：本课程已保存的课堂总结，位于课堂总结目录下的《${name}》/md/ 中（notesDir 可从 zcmu_vod_health 获取）；优先读取全部「详细版.md」，必要时参考「精简版.md」。只使用课堂总结里出现过的知识，不要超纲。\n命题原则：先列命题双向细目表（节次或章节—题型—分值—难度），再按细目表出题；覆盖课程重点，避免重复；选择题为单项选择且只有一个最佳答案；填空题做到一空一答、答案唯一；名词解释用规范术语；简答题按采分点给分；病案分析题给出主诉、查体、辅助检查等资料并设若干小问。\n输出：先给试卷正文，再给参考答案与评分标准，最后给命题说明/双向细目表。严格按用户要求的题型、题量、分值和总分命题，并在卷首核对总分。\n保存：把试卷正文、答案和命题说明整理为 Markdown 与 Word 各一份，保存到 <notesDir>/<课程名>/试卷/，文件名使用「<课程名>-期末模拟试卷-YYYY-MM-DD.md/.docx」。完成后告诉我文件路径、题型结构和总分。`
  }

  const startExam = () => {
    if (!selectedCourse) return
    const ok = startSummary(buildExamPrompt(selectedCourse, examPrompt))
    showToast(ok ? '已在新会话中打开试卷生成，按回车开始。' : '无法打开新会话，请在对话里直接说「用课堂总结出一套试卷」。')
  }

  const startCourseBatch = () => {
    if (!selectedCourse) return
    if (!lessons.length) {
      showToast('这门课还没有可处理的节次。')
      return
    }
    if (!batchTargets.length) {
      showToast('所选版本都已生成齐全；勾选「已有对应版本的节次也重新生成」后才能整门课重做。')
      return
    }
    const ok = startSummary(buildCoursePrompt(selectedCourse, batchTargets))
    showToast(
      ok
        ? `已在新会话中打开整门课批量生成（${batchTargets.length} 节，${GEN_MODES.find((m) => m.key === genMode)?.label || ''}），按回车开始。`
        : '无法打开新会话，请在对话里直接说「生成整门课所有节次笔记」。',
    )
  }

  const startLesson = () => {
    if (!selectedLesson) return
    const ok = startSummary(buildPrompt(selectedLesson))
    showToast(ok ? '已在新会话中打开，按下回车发送即可开始。' : '无法打开新会话，请在对话里直接说「总结这堂课」。')
  }

  const startRecord = (record) => {
    const ok = startSummary(buildPrompt(record))
    showToast(ok ? '已在新会话中打开，按下回车发送即可开始。' : '无法打开新会话，请在对话里直接说「总结这堂课」。')
  }

  const beginBrowserLogin = () => {
    const prompt =
      `请帮我完成浙江中医药大学云课堂的登录（不要让我复制粘贴 token）：\n` +
      `1. 用你的内置浏览器打开 https://live.zcmu.edu.cn/jy-mobile-resourcemanage-ui/#/liveList ，并提示我在浏览器窗口里完成账号登录（账号、密码、验证码由我本人输入）。\n` +
      `2. 等我登录成功、页面进入点播列表后，在那个页面上下文（例如 ego_js）执行：JSON.parse(sessionStorage.getItem('jy-mobile-resourcemanage-ui_UserState')).token ，取出 token。\n` +
      `3. 调用工具 zcmu_vod_set_token({ token: "<取到的 token>" }) 让它校验并保存 token。调用工具时不要把 token 显示在回复里，只告诉我成功或失败。\n` +
      `4. 保存成功后告诉我「登录完成」，并提醒我回到「课堂总结」面板点「我已登录，刷新状态」。`
    const ok = startSummary(prompt)
    showToast(ok ? '已在新会话中打开登录流程，请按提示在浏览器窗口里登录。' : '无法打开新会话，请在对话里直接说「登录云课堂」。')
  }

  const openDetail = useCallback(async (id) => {
    setDetailId(id)
    setDetail(null)
    setTranscriptText('')
    setDetailError('')
    setViewMode('full')
    setDetailLoading(true)
    try {
      const data = await getJson(`/zcmu-vod/item?id=${encodeURIComponent(id)}`)
      const item = data.item ?? null
      setDetail(item)
      setViewMode(item?.summary ? 'full' : item?.conciseSummary ? 'brief' : 'full')
      setTranscriptText(data.transcript?.text ?? '')
    } catch (err) {
      setDetailError(String(err?.message ?? err))
    } finally {
      setDetailLoading(false)
    }
  }, [])

  const removeItem = async (item) => {
    if (!item) return
    const ok = window.confirm(`删除《${item.title || item.courseName}》的总结记录和转录稿？`)
    if (!ok) return
    try {
      await getJson(`/zcmu-vod/item?id=${encodeURIComponent(item.id)}`, { method: 'DELETE' })
      if (detailId === item.id) {
        setDetailId('')
        setDetail(null)
        setTranscriptText('')
      }
      await refreshLibrary({ quiet: true })
    } catch (err) {
      showToast(`删除失败：${String(err?.message ?? err)}`)
    }
  }

  const hasConcise = Boolean(detail?.conciseSummary)
  const showingBrief = viewMode === 'brief' && hasConcise
  const activeSummary = showingBrief ? detail.conciseSummary : detail?.summary || ''

  const copySummary = async () => {
    if (!activeSummary) return
    const text = noteToPlainText(activeSummary)
    const label = showingBrief ? '已复制精简版全文（纯文本）' : '已复制全文（纯文本）'
    try {
      await navigator.clipboard.writeText(text)
      showToast(label)
    } catch {
      const ok = fallbackCopyText(text)
      showToast(ok ? label : '复制失败，请手动选中文本复制')
    }
  }

  const saveHtmlCopy = async (payload) => {
    try {
      const res = await fetch('/zcmu-vod/save-html', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      if (!res.ok) return ''
      const data = await res.json().catch(() => null)
      return data?.filePath ? String(data.filePath) : ''
    } catch {
      return ''
    }
  }

  const exportSummaryHtml = async () => {
    if (!activeSummary) return
    try {
      const html = renderStandaloneHtml(activeSummary, detail)
      const name = exportFileName(detail, showingBrief ? '-精简版' : '')
      downloadTextFile(name, html, 'text/html;charset=utf-8')
      const saved = await saveHtmlCopy({ id: detail.id, variant: showingBrief ? 'brief' : 'full', html })
      showToast(`已导出${showingBrief ? '精简版 ' : ''}HTML：${name}${saved ? '（已存入对应版本文件夹）' : ''}`)
    } catch (error) {
      showToast(`导出失败：${String(error?.message ?? error)}`)
    }
  }

  const exportSummaryWord = async () => {
    if (!activeSummary) return
    try {
      const variant = showingBrief ? 'brief' : 'full'
      const res = await fetch(
        `/zcmu-vod/export-docx?id=${encodeURIComponent(detail.id)}&variant=${variant}`,
        { cache: 'no-store' },
      )
      if (!res.ok) {
        let message = `HTTP ${res.status}`
        try {
          const data = await res.json()
          if (data?.error) message = String(data.error)
        } catch {
          /* 非 JSON 错误页 */
        }
        throw new Error(message)
      }
      const name = exportFileName(detail, showingBrief ? '-精简版' : '').replace(/\.html$/i, '.docx')
      downloadBlobFile(name, await res.blob())
      showToast(`已导出${showingBrief ? '精简版 ' : ''}Word：${name}`)
    } catch (error) {
      showToast(`导出 Word 失败：${String(error?.message ?? error)}`)
    }
  }

  const exportCourseItems = (courseName) =>
    items.filter((item) => courseNameOf(item) === courseName).sort(compareLessonItems)

  const prepareGroupExport = (courseName, mode) => {
    const label = mode === 'brief' ? '精简版' : '详细版'
    const all = exportCourseItems(courseName)
    const usable = all.filter((item) => String((mode === 'brief' ? item.conciseSummary : item.summary) || '').trim())
    if (!all.length) {
      showToast(`《${courseName}》还没有可导出的记录。`)
      return null
    }
    if (!usable.length) {
      showToast(mode === 'brief' ? `《${courseName}》还没有任何精简版，无法导出精简版。` : `《${courseName}》还没有可导出的笔记。`)
      return null
    }
    const missing = all.length - usable.length
    if (missing > 0) {
      const ok = window.confirm(
        `《${courseName}》共 ${all.length} 节，其中 ${missing} 节暂无${label}；将只导出已有${label}的 ${usable.length} 节。继续导出吗？`,
      )
      if (!ok) return null
    }
    return { all, usable, mode, label }
  }

  const exportGroupHtml = async (group) => {
    const mode = exportModes[group.key] || 'full'
    const prepared = prepareGroupExport(group.name, mode)
    if (!prepared) return
    try {
      const notes = prepared.usable.map((item) => ({
        ...item,
        summary: prepared.mode === 'brief' ? item.conciseSummary : item.summary,
      }))
      const html = renderGroupStandaloneHtml(notes, {
        courseName: group.name,
        versionLabel: prepared.label,
        exportedAt: new Date().toLocaleString('zh-CN', { hour12: false }),
      })
      const name = `${safeFileStem(group.name)}-整组-${prepared.label}.html`
      downloadTextFile(name, html, 'text/html;charset=utf-8')
      const saved = await saveHtmlCopy({ courseName: group.name, variant: prepared.mode, html })
      showToast(`已导出整组${prepared.label} HTML（${prepared.usable.length} 节）：${name}${saved ? '（已存入对应版本文件夹）' : ''}`)
    } catch (error) {
      showToast(`导出整组 HTML 失败：${String(error?.message ?? error)}`)
    }
  }

  const exportGroupWord = async (group) => {
    const mode = exportModes[group.key] || 'full'
    if (groupExporting) return
    const prepared = prepareGroupExport(group.name, mode)
    if (!prepared) return
    const busyKey = `${group.key}:word`
    setGroupExporting(busyKey)
    try {
      const params = new URLSearchParams({
        ids: prepared.usable.map((item) => item.id).join(','),
        variant: mode,
      })
      const res = await fetch(`/zcmu-vod/export-docx-group?${params.toString()}`, { cache: 'no-store' })
      if (!res.ok) {
        let message = `HTTP ${res.status}`
        try {
          const data = await res.json()
          if (data?.error) message = String(data.error)
        } catch {
          /* 非 JSON 错误页 */
        }
        throw new Error(message)
      }
      const name = `${safeFileStem(group.name)}-整组-${prepared.label}.docx`
      downloadBlobFile(name, await res.blob())
      showToast(`已导出整组${prepared.label} Word（${prepared.usable.length} 节）：${name}`)
    } catch (error) {
      showToast(`导出整组 Word 失败：${String(error?.message ?? error)}`)
    } finally {
      setGroupExporting('')
    }
  }

  const tokenSaved = () => {
    setTokenInvalid(false)
    setCourses([])
    setCourseId('')
    setLessons([])
    setLessonId('')
    refreshHealth()
    refreshLibrary({ quiet: true })
  }

  const needLogin = Boolean(tokenInvalid || (health && health.token && !health.token.ok))

  if (detailId) {
    return (
      <div className="zv-root">
        <style>{STYLES}</style>
        <header className="zv-head zv-detail-head">
          <button type="button" className="zv-back" onClick={() => { setDetailId(''); setDetail(null); setTranscriptText(''); setViewMode('full'); refreshLibrary({ quiet: true }) }}>
            ← 返回
          </button>
          <div className="zv-head-main">
            <h1 className="zv-title zv-detail-title">{detail?.title || detail?.courseName || (detailLoading ? '加载中…' : '(无标题)')}</h1>
            <span className="zv-sub">浙江中医药大学云课堂 · {showingBrief ? '精简版' : '单堂课复习笔记'}</span>
          </div>
          <div className="zv-head-actions">
            {detail?.summary || hasConcise ? (
              <div className="zv-mode-switch" role="group" aria-label="笔记版本">
                <button
                  type="button"
                  className={`zv-mode-btn${showingBrief ? '' : ' is-active'}`}
                  aria-pressed={!showingBrief}
                  disabled={!detail?.summary}
                  title={detail?.summary ? '详细版：单堂课复习笔记' : '这条记录还没有详细版'}
                  onClick={() => setViewMode('full')}
                >
                  详细版
                </button>
                <button
                  type="button"
                  className={`zv-mode-btn${showingBrief ? ' is-active' : ''}`}
                  aria-pressed={showingBrief}
                  disabled={!hasConcise}
                  title={hasConcise ? '精简版：非常重要 / 重点 / 一般 / 了解' : '这条记录还没有精简版'}
                  onClick={() => setViewMode('brief')}
                >
                  精简版
                </button>
              </div>
            ) : null}
            {activeSummary ? (
              <button
                type="button"
                className="zv-btn"
                title="复制当前版本（去掉 Markdown 标记的纯文本）"
                onClick={copySummary}
              >
                复制全文
              </button>
            ) : null}
            {activeSummary ? (
              <button
                type="button"
                className="zv-btn zv-btn-primary"
                title="下载带分节配色的 HTML 页面（文字可选中复制）"
                onClick={exportSummaryHtml}
              >
                导出 HTML
              </button>
            ) : null}
            {activeSummary ? (
              <button
                type="button"
                className="zv-btn"
                title="下载 A4 排版的 Word 文档（彩色分节卡片、页脚页码）"
                onClick={exportSummaryWord}
              >
                导出 Word
              </button>
            ) : null}
            {detail?.sessionId ? (
              <button
                type="button"
                className="zv-btn"
                onClick={() => {
                  if (!openSession(detail.sessionId)) showToast('找不到原会话（可能已被删除）')
                }}
              >
                回到会话
              </button>
            ) : null}
            <button type="button" className="zv-btn zv-danger" onClick={() => detail && removeItem(detail)}>
              删除
            </button>
          </div>
        </header>
        <div className="zv-detail">
          {detailError ? <div className="zv-error">读取详情失败：{detailError}</div> : null}
          {detailLoading && !detail ? <div className="zv-empty">加载中…</div> : null}
          {detail ? (
            <>
              {detail.status === 'failed' ? <div className="zv-error">上次失败：{detail.error || '未知错误'}</div> : null}
              <div className="zv-detail-body">
                <div className="zv-detail-main">
                  {activeSummary ? (
                    <div className="zv-summary">{renderMarkdown(activeSummary)}</div>
                  ) : (
                    <div className="zv-empty zv-empty-inline">
                      <div className="zv-empty-title">{detail.status === 'working' ? '这堂课的材料正在准备中' : '还没有总结'}</div>
                      <div className="zv-empty-hint">
                        {detail.status === 'transcribed'
                          ? '材料已经就绪，点击下面的按钮让 agent 写复习笔记并保存。'
                          : '点击下面的按钮让 agent 准备材料并写复习笔记。'}
                      </div>
                      <button type="button" className="zv-btn zv-btn-primary" onClick={() => startRecord(detail)}>
                        生成这堂课的复习笔记
                      </button>
                    </div>
                  )}
                  {!showingBrief && detail.takeaways?.length ? (
                    <section className="zv-takeaways">
                      <h3 className="zv-h">要点</h3>
                      <ul className="zv-md-list">
                        {detail.takeaways.map((t, i) => (
                          <li key={i}>{t}</li>
                        ))}
                      </ul>
                    </section>
                  ) : null}
                </div>
                <aside className="zv-detail-side">
                  <dl className="zv-kv">
                    <dt>课程</dt>
                    <dd>{detail.courseName || '—'}</dd>
                    <dt>主讲</dt>
                    <dd>{detail.teacher || '—'}</dd>
                    <dt>时间</dt>
                    <dd>{detail.beginText || '—'}</dd>
                    <dt>教室</dt>
                    <dd>{detail.room || '—'}</dd>
                    <dt>节次</dt>
                    <dd>第{detail.letiNumber || '—'}节</dd>
                    <dt>材料</dt>
                    <dd>{detail.sourceText || '—'} · {formatCount(detail.chars)} 字</dd>
                    <dt>课件</dt>
                    <dd>{detail.slidesCount ? `${detail.slidesCount} 个切片` : '—'}</dd>
                    <dt>文件</dt>
                    <dd className="zv-mono">{detail.filePath || '—'}</dd>
                    <dt>id</dt>
                    <dd className="zv-mono">{detail.id}</dd>
                  </dl>
                </aside>
              </div>
              <details className="zv-transcript">
                <summary>转录稿（{detail.segments || 0} 段 · {formatCount(detail.chars)} 字）</summary>
                <div className="zv-transcript-body">
                  {transcriptText ? (
                    transcriptText.split('\n').map((line, i) => (
                      <div key={i} className="zv-seg">
                        {line}
                      </div>
                    ))
                  ) : (
                    <div className="zv-empty-hint">暂无转录稿</div>
                  )}
                </div>
              </details>
            </>
          ) : null}
        </div>
        {toast ? <div className="zv-toast">{toast}</div> : null}
      </div>
    )
  }

  return (
    <div className="zv-root">
      <style>{STYLES}</style>
      <header className="zv-head">
        <div className="zv-head-main">
          <h1 className="zv-title">课堂总结</h1>
          <span className="zv-sub">浙江中医药大学云课堂 · 单堂课复习笔记</span>
        </div>
        <div className="zv-head-actions">
          <input
            className="zv-input zv-search"
            placeholder="搜索课程 / 标题 / 摘要"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <button
            type="button"
            className="zv-btn"
            onClick={() => {
              refreshLibrary()
              refreshHealth()
            }}
          >
            刷新
          </button>
        </div>
      </header>

      {health && needLogin ? (
        <div className="zv-login-box">
          <div className="zv-login-main">
            <div className="zv-login-title">需要登录云课堂</div>
            <div className="zv-login-hint">
              登录态尚未配置或已过期。点击「在浏览器中登录」，agent 会在内置浏览器打开云课堂登录页；你只需要在浏览器窗口里完成登录，token 会自动保存。
            </div>
          </div>
          <div className="zv-login-actions">
            <button type="button" className="zv-btn zv-btn-primary" onClick={beginBrowserLogin}>
              在浏览器中登录
            </button>
            <button
              type="button"
              className="zv-btn"
              onClick={() => {
                setTokenInvalid(false)
                refreshHealth()
                refreshLibrary({ quiet: true })
              }}
            >
              我已登录，刷新状态
            </button>
          </div>
          <details className="zv-token-details zv-token-fallback">
            <summary>手动粘贴 token（备用，一般不需要）</summary>
            <TokenBox onSaved={tokenSaved} />
          </details>
        </div>
      ) : health ? (
        <details className="zv-token-details">
          <summary>云课堂：已登录（点开可重新登录 / 手动 token）</summary>
          <div className="zv-login-actions zv-login-actions--inline">
            <button type="button" className="zv-btn" onClick={beginBrowserLogin}>
              在浏览器中重新登录
            </button>
          </div>
          <TokenBox onSaved={tokenSaved} />
        </details>
      ) : null}

      <section className="zv-top">
        <div className="zv-pick-card">
          <div className="zv-pick-head">
            <div>
              <div className="zv-pick-title">选择课程与节次</div>
              <div className="zv-pick-sub">选课程 → 选节次 → 生成单节笔记；可只生成详细版、只生成精简版，或两版都生成；也可以一次生成整门课所有节次（都会新开一个会话，由 agent 准备材料并写总结）</div>
            </div>
          </div>
          {courseError && !needLogin ? (
            <div className="zv-pick-error">
              <span>课程加载失败：{courseError}</span>
              <button type="button" className="zv-link-btn" onClick={loadCourses}>
                重试
              </button>
            </div>
          ) : null}
          <div className="zv-pick-row">
            <select
              className="zv-input zv-select"
              value={courseId}
              onChange={(event) => setCourseId(event.target.value)}
              disabled={!courses.length}
              aria-label="选择课程"
            >
              <option value="">{loadingCourses ? '课程加载中…' : '选择课程'}</option>
              {courses.map((c) => (
                <option key={c.teclId} value={String(c.teclId)}>
                  {c.name}
                  {c.teachers ? ` · ${c.teachers}` : ''}
                </option>
              ))}
            </select>
            <select
              className="zv-input zv-select"
              value={lessonId}
              onChange={(event) => setLessonId(event.target.value)}
              disabled={!lessons.length}
              aria-label="选择节次"
            >
              <option value="">{loadingLessons ? '节次加载中…' : '选择节次'}</option>
              {lessons.map((l) => (
                <option key={l.courseId} value={l.courseId}>
                  {l.begin} · 第{l.leti}节 · {l.room}
                  {l.hasPpt ? ' · 有PPT切片' : ''}
                </option>
              ))}
            </select>
            <button type="button" className="zv-btn zv-btn-primary" onClick={startLesson} disabled={!selectedLesson}>
              生成这堂课的复习笔记
            </button>
          </div>
          <div className="zv-gen-row">
            <span className="zv-gen-label">生成版本</span>
            <div className="zv-mode-switch" role="group" aria-label="生成版本">
              {GEN_MODES.map((mode) => (
                <button
                  key={mode.key}
                  type="button"
                  className={`zv-mode-btn${genMode === mode.key ? ' is-active' : ''}`}
                  aria-pressed={genMode === mode.key}
                  title={GEN_MODE_HINTS[mode.key]}
                  onClick={() => setGenMode(mode.key)}
                >
                  {mode.label}
                </button>
              ))}
            </div>
            <span className="zv-gen-hint">{GEN_MODE_HINTS[genMode]}</span>
          </div>
          <div className="zv-batch-row">
            <button
              type="button"
              className="zv-btn"
              onClick={startCourseBatch}
              disabled={!selectedCourse || !lessons.length || loadingLessons || !batchTargets.length}
              title="为当前课程一次生成所选版本的所有节次笔记（默认跳过已有对应版本的节次；新开一个会话）"
            >
              生成整门课所有节次
            </button>
            <label
              className="zv-check"
              title="不勾选：只处理还没有所选版本的节次；勾选：已有对应版本的节次也重新生成并覆盖保存"
            >
              <input
                type="checkbox"
                checked={batchIncludeDone}
                onChange={(event) => setBatchIncludeDone(event.target.checked)}
                disabled={!selectedCourse || !lessons.length}
              />
              已有对应版本的节次也重新生成
            </label>
            {selectedCourse && lessons.length ? (
              <span className="zv-batch-hint">
                {batchTargets.length
                  ? `将处理 ${batchTargets.length} 节${batchSkipped ? `，跳过已完成 ${batchSkipped} 节` : ''}`
                  : `全部 ${lessons.length} 节都已有所选版本；勾选「已有对应版本的节次也重新生成」后可全部重做`}
              </span>
            ) : null}
          </div>
          {lessonsError ? (
            <div className="zv-pick-error">
              <span>节次加载失败：{lessonsError}</span>
              <button type="button" className="zv-link-btn" onClick={() => setLessonTick((x) => x + 1)}>
                重试
              </button>
            </div>
          ) : null}
          {selectedLesson ? (
            <div className="zv-pick-meta">
              {selectedLesson.courseName} · {selectedLesson.begin}（第{selectedLesson.leti}节）· {selectedLesson.room}
              {hasVersion(itemById.get(String(selectedLesson.courseId)), genMode)
                ? ` · 已生成${GEN_MODES.find((m) => m.key === genMode)?.label || ''}`
                : ''}
            </div>
          ) : null}
        </div>
        <EngineSettings onSaved={refreshHealth} />
      </section>

      <section className="zv-top">
        <div className="zv-pick-card">
          <div className="zv-pick-head">
            <div>
              <div className="zv-pick-title">生成试卷</div>
              <div className="zv-pick-sub">用当前课程已总结的课堂知识出题。老师给的题型、题量、分值、范围等要求可直接粘贴到下面；每套卷子按你粘贴的要求来，不预设固定题型和分值。生成时会另开会话，由 agent 读课堂总结、出题并生成试卷文件。</div>
            </div>
          </div>
          <textarea
            className="zv-exam-input"
            rows={3}
            value={examPrompt}
            onChange={(event) => setExamPrompt(event.target.value)}
            placeholder="把老师说的考试要求粘贴到这里，例如题型、题量、分值、考试范围……（不填则先询问你，不套固定模板）"
            aria-label="试卷要求"
          />
          <div className="zv-pick-row">
            <button
              type="button"
              className="zv-btn zv-btn-primary"
              onClick={startExam}
              disabled={!selectedCourse}
            >
              生成试卷
            </button>
            {selectedCourse ? (
              <span className="zv-exam-hint">
                {courseSummaryCount > 0
                  ? `当前课程已有 ${courseSummaryCount} 节课堂总结可作为题源`
                  : '当前课程还没有课堂总结，先在上方生成课堂笔记'}
              </span>
            ) : null}
          </div>
        </div>
      </section>

      <div className="zv-tabs">
        {FILTERS.map((tab) => (
          <button
            key={tab.key}
            type="button"
            className={`zv-tab ${filter === tab.key ? 'is-active' : ''}`}
            onClick={() => setFilter(tab.key)}
          >
            {tab.label}
            <em>{counts[tab.key] ?? 0}</em>
          </button>
        ))}
        <HealthChip health={health} onRetry={refreshHealth} />
      </div>

      <div className="zv-list">
        {loading && items.length === 0 ? <div className="zv-empty">加载中…</div> : null}
        {error ? (
          <div className="zv-error">
            读取记录失败：{error}{' '}
            <button type="button" className="zv-link-btn" onClick={() => refreshLibrary()}>
              重试
            </button>
          </div>
        ) : null}
        {!loading && items.length === 0 ? (
          <div className="zv-empty">
            <div className="zv-empty-title">还没有总结过课堂</div>
            <div className="zv-empty-hint">在上方选一节课，点击「生成这堂课的复习笔记」。每堂课会生成一份笔记保存在这里，也会写到笔记目录。</div>
          </div>
        ) : null}
        {items.length > 0 && filtered.length === 0 ? (
          <div className="zv-empty">
            <div className="zv-empty-title">没有匹配的记录</div>
            <div className="zv-empty-hint">换个关键词，或切换到「全部」。</div>
          </div>
        ) : null}
        {filteredByCourse.map((group) => {
          const open = openFolders.has(group.key)
          const done = group.items.filter((x) => x.status === 'summarized').length
          const allCourseItems = exportCourseItems(group.name)
          const fullCount = allCourseItems.filter((x) => String(x.summary || '').trim()).length
          const briefCount = allCourseItems.filter((x) => String(x.conciseSummary || '').trim()).length
          const exportMode = exportModes[group.key] || 'full'
          const wordBusy = groupExporting === `${group.key}:word`
          return (
            <section key={group.key} className="zv-folder">
              <div className="zv-folder-head">
                <button
                  type="button"
                  className="zv-folder-toggle"
                  onClick={() => toggleFolder(group.key)}
                  aria-expanded={open}
                >
                  <span className={`zv-folder-chev ${open ? 'is-open' : ''}`} aria-hidden="true">
                    ▸
                  </span>
                  <span className="zv-folder-icon" aria-hidden="true">
                    <svg
                      width="18"
                      height="18"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.8"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <path d="M3.5 7.5a2 2 0 0 1 2-2h4l2 2h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z" />
                    </svg>
                  </span>
                  <span className="zv-folder-name">{group.name}</span>
                  <span className="zv-folder-meta">
                    {group.items.length} 节{group.items.length ? ` · 已总结 ${done}` : ''}
                  </span>
                  <span className="zv-folder-count">{open ? '收起' : '展开'}</span>
                </button>
                <div className="zv-folder-tools" onClick={(event) => event.stopPropagation()}>
                  <select
                    className="zv-input zv-folder-version"
                    value={exportMode}
                    onChange={(event) => setExportModes((prev) => ({ ...prev, [group.key]: event.target.value }))}
                    aria-label={`${group.name} 整组导出内容版本`}
                    title="选择整组导出使用的版本"
                  >
                    <option value="full">详细版（{fullCount} 节）</option>
                    <option value="brief" disabled={!briefCount}>
                      精简版（{briefCount} 节{fullCount === 0 && briefCount === 0 ? '，暂无' : ''}）
                    </option>
                  </select>
                  <button
                    type="button"
                    className="zv-btn zv-folder-export"
                    onClick={() => exportGroupHtml(group)}
                    title="把本课程的所有笔记合并导出为一个 HTML 页面"
                  >
                    导出 HTML
                  </button>
                  <button
                    type="button"
                    className="zv-btn zv-folder-export"
                    onClick={() => exportGroupWord(group)}
                    disabled={wordBusy}
                    title="把本课程的所有笔记合并导出为一个 Word 文档"
                  >
                    {wordBusy ? '导出中…' : '导出 Word'}
                  </button>
                </div>
              </div>
              {open ? (
                <div className="zv-folder-body">
                  {group.items.map((item) => {
                    const ds = dateStamp(item.beginText)
                    const preview = previewTextOf(item)
                    const cardExpanded = expandedCards.has(item.id)
                    return (
                      <article key={item.id} className="zv-card" onClick={() => openDetail(item.id)}>
                        <div className="zv-cover zv-cover-date" aria-hidden="true">
                          <span className="zv-cover-md">{ds.md}</span>
                          <span className="zv-cover-leti">第{Number(item.letiNumber) || '?'}节</span>
                        </div>
                        <div className="zv-card-main">
                          <div className="zv-card-top">
                            <h2 className="zv-card-title">{item.title || item.courseName || '(无标题)'}</h2>
                            <StatusBadge status={item.status} stage={item.stage} statusText={item.statusText} />
                          </div>
                          <div className="zv-card-sub">
                            <span>{item.courseName}</span>
                            {item.teacher ? <span>· {item.teacher}</span> : null}
                            {item.room ? <span>· {item.room}</span> : null}
                            {item.beginText ? <span>· {item.beginText}</span> : null}
                          </div>
                          {preview ? (
                            <div className="zv-card-summary-row">
                              <p className={`zv-card-summary ${cardExpanded ? 'is-expanded' : ''}`}>{preview}</p>
                              {preview.length > 42 ? (
                                <button
                                  type="button"
                                  className="zv-link-btn zv-card-expand"
                                  aria-expanded={cardExpanded}
                                  onClick={(event) => {
                                    event.stopPropagation()
                                    toggleCard(item.id)
                                  }}
                                >
                                  {cardExpanded ? '收起' : '展开'}
                                </button>
                              ) : null}
                            </div>
                          ) : (
                            <p className="zv-card-summary zv-card-summary-empty">
                              {item.error || (item.status === 'working' ? '正在准备材料…' : item.status === 'transcribed' ? '材料已就绪，等待写总结' : '还没有总结')}
                            </p>
                          )}
                          <div className="zv-card-foot">
                            <span className="zv-card-stat">
                              {item.sourceText || '—'} · {formatCount(item.chars)} 字 · 更新 {formatWhen(item.updatedAt)}
                            </span>
                            <span className="zv-card-actions" onClick={(event) => event.stopPropagation()}>
                              {item.sessionId ? (
                                <button type="button" className="zv-link-btn" onClick={() => openSession(item.sessionId)}>
                                  回到会话
                                </button>
                              ) : null}
                              {item.filePath ? (
                                <button
                                  type="button"
                                  className="zv-link-btn"
                                  title={item.filePath}
                                  onClick={() => {
                                    try {
                                      navigator.clipboard?.writeText(item.filePath)
                                      showToast('已复制笔记路径')
                                    } catch {
                                      showToast(item.filePath)
                                    }
                                  }}
                                >
                                  复制路径
                                </button>
                              ) : null}
                              <button type="button" className="zv-link-btn zv-danger" onClick={() => removeItem(item)}>
                                删除
                              </button>
                            </span>
                          </div>
                        </div>
                      </article>
                    )
                  })}
                </div>
              ) : null}
            </section>
          )
        })}
      </div>
      {toast ? <div className="zv-toast">{toast}</div> : null}
    </div>
  )
}

export function ZcmuIcon({ size = 18, active = false }) {
  return (
    <span
      style={{
        color: active ? 'var(--dsw-alias-brand-primary)' : 'inherit',
        display: 'inline-flex',
        alignItems: 'center',
      }}
    >
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <rect x="3.5" y="4.5" width="17" height="15" rx="2" />
        <path d="M8 9h8M8 12.5h5M8 16h7" />
        <path d="M16.5 15.2l1.8 1.1-1.8 1.1z" fill="currentColor" stroke="none" />
      </svg>
    </span>
  )
}

const STYLES = `
.zv-root{display:flex;flex-direction:column;height:100%;min-height:0;background:var(--dsw-alias-bg-base);
  color:var(--dsw-alias-label-primary);font-size:13px;line-height:1.55;position:relative}
.zv-head{flex:none;display:flex;align-items:center;gap:12px;
  padding:14px max(24px,calc((100% - 1040px)/2)) 8px}
.zv-head-main{min-width:0;flex:1;display:flex;align-items:baseline;gap:10px}
.zv-title{margin:0;font-size:16px;font-weight:600;letter-spacing:.2px}
.zv-detail-title{font-size:15px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.zv-sub{font-size:11.5px;color:var(--dsw-alias-label-tertiary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.zv-head-actions{display:flex;align-items:center;gap:8px;flex:none}
.zv-input{height:30px;padding:0 10px;border-radius:var(--dsw-radius-sm);
  border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);
  color:var(--dsw-alias-label-primary);font-size:12.5px;outline:none;transition:border-color .15s}
.zv-input:focus{border-color:var(--dsw-alias-brand-primary)}
.zv-input::placeholder{color:var(--dsw-alias-label-caption)}
.zv-search{width:190px}
.zv-select{min-width:0;flex:1;height:34px;font-size:12.5px}
.zv-btn{height:30px;padding:0 12px;border-radius:var(--dsw-radius-sm);border:1px solid var(--dsw-alias-border-l2);
  background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-secondary);font-size:12.5px;
  cursor:pointer;transition:background .15s,color .15s,border-color .15s;white-space:nowrap}
.zv-btn:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.zv-btn:disabled{opacity:.45;cursor:not-allowed}
.zv-btn-primary{background:var(--dsw-alias-brand-primary);border-color:transparent;
  color:var(--dsw-alias-bg-base);font-weight:500}
.zv-btn-primary:hover{background:var(--dsw-alias-brand-primary);color:var(--dsw-alias-bg-base);opacity:.88}
.zv-btn.zv-btn-primary:disabled{opacity:1;background:var(--dsw-alias-bg-layer-1);
  border-color:var(--dsw-alias-border-l1);color:var(--dsw-alias-label-tertiary);cursor:not-allowed}
.zv-danger{color:var(--dsw-alias-state-error-primary)}
.zv-btn.zv-danger{border-color:var(--dsw-alias-border-l1)}
.zv-top{flex:none;padding:4px max(24px,calc((100% - 1040px)/2)) 10px}
.zv-pick-card{border:1px solid var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-md);
  background:var(--dsw-alias-bg-layer-1);padding:12px 14px;display:flex;flex-direction:column;gap:8px}
.zv-engine-card{margin-top:8px}
.zv-engine-fields{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:8px;margin-top:2px}
.zv-engine-field{display:flex;flex-direction:column;gap:4px;min-width:0}
.zv-engine-label{font-size:11.5px;color:var(--dsw-alias-label-secondary)}
.zv-engine-hint{font-size:10.5px;color:var(--dsw-alias-label-caption);line-height:1.5}
.zv-pick-title{font-size:13.5px;font-weight:600;color:var(--dsw-alias-label-primary)}
.zv-pick-sub{font-size:11.5px;color:var(--dsw-alias-label-tertiary);margin-top:2px}
.zv-pick-row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.zv-pick-row .zv-select{flex:1 1 220px}
.zv-gen-row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.zv-gen-label{font-size:11.5px;color:var(--dsw-alias-label-tertiary)}
.zv-gen-hint{font-size:11px;color:var(--dsw-alias-label-caption)}
.zv-batch-row{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-top:10px;padding-top:10px;border-top:1px dashed var(--dsw-alias-border-l1)}
.zv-check{display:inline-flex;align-items:center;gap:6px;font-size:12.5px;color:var(--dsw-alias-label-secondary);cursor:pointer;white-space:nowrap}
.zv-check input{width:15px;height:15px;margin:0;accent-color:var(--dsw-alias-brand-primary);cursor:pointer}
.zv-check input:disabled{cursor:not-allowed;opacity:.5}
.zv-batch-hint{flex-basis:100%;font-size:12px;color:var(--dsw-alias-label-tertiary)}
.zv-exam-input{width:100%;box-sizing:border-box;min-height:72px;resize:vertical;padding:8px 10px;border:1px solid var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font:inherit;font-size:12.5px;line-height:1.5}
.zv-exam-input:focus{outline:none;border-color:var(--dsw-alias-brand-primary)}
.zv-exam-input::placeholder{color:var(--dsw-alias-label-caption)}
.zv-exam-hint{font-size:11.5px;color:var(--dsw-alias-label-tertiary)}
.zv-pick-meta{font-size:11.5px;color:var(--dsw-alias-label-tertiary)}
.zv-pick-error{font-size:11.5px;color:var(--dsw-alias-state-error-primary);display:flex;gap:8px;align-items:center}
.zv-token-box{margin:2px max(24px,calc((100% - 1040px)/2)) 8px;padding:10px 14px;border:1px solid var(--dsw-alias-border-l2);
  border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-1)}
.zv-token-title{font-size:12.5px;font-weight:600;color:var(--dsw-alias-label-secondary)}
.zv-token-hint{font-size:11.5px;color:var(--dsw-alias-label-tertiary);line-height:1.7;margin:3px 0 6px;word-break:break-all}
.zv-token-hint code{background:var(--dsw-alias-bg-base);padding:1px 4px;border-radius:4px;font-size:11px}
.zv-token-form{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.zv-token-input{flex:1 1 260px;min-width:0}
.zv-token-error{font-size:11.5px;color:var(--dsw-alias-state-error-primary)}
.zv-token-ok{font-size:11.5px;color:var(--dsw-alias-state-business-primary)}
.zv-token-details{flex:none;margin:0 max(24px,calc((100% - 1040px)/2)) 6px;font-size:11.5px;color:var(--dsw-alias-label-tertiary)}
.zv-token-details summary{cursor:pointer;list-style:none;user-select:none}
.zv-token-details summary::-webkit-details-marker{display:none}
.zv-token-details summary:before{content:"▸ ";color:var(--dsw-alias-label-caption)}
.zv-token-details[open] summary:before{content:"▾ "}
.zv-token-details .zv-token-form{margin-top:6px}
.zv-login-box{flex:none;margin:2px max(24px,calc((100% - 1040px)/2)) 8px;padding:12px 14px;border:1px solid var(--dsw-alias-border-l2);
  border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-1);display:flex;flex-direction:column;gap:8px}
.zv-login-title{font-size:13px;font-weight:600;color:var(--dsw-alias-label-primary)}
.zv-login-hint{font-size:11.5px;color:var(--dsw-alias-label-tertiary);line-height:1.7;margin-top:3px}
.zv-login-actions{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.zv-login-actions--inline{margin-top:6px}
.zv-token-details.zv-token-fallback{margin:2px 0 0;padding-top:6px;border-top:1px solid var(--dsw-alias-border-l1)}
.zv-tabs{flex:none;display:flex;align-items:center;gap:2px;padding:0 max(24px,calc((100% - 1040px)/2));
  border-bottom:1px solid var(--dsw-alias-border-l1)}
.zv-tab{flex:none;height:32px;padding:0 10px;border:0;background:transparent;color:var(--dsw-alias-label-tertiary);
  font-size:12.5px;cursor:pointer;border-bottom:2px solid transparent;display:inline-flex;align-items:center;gap:5px}
.zv-tab em{font-style:normal;font-size:11px;color:var(--dsw-alias-label-caption)}
.zv-tab:hover{color:var(--dsw-alias-label-primary)}
.zv-tab.is-active{color:var(--dsw-alias-label-primary);border-bottom-color:var(--dsw-alias-brand-primary)}
.zv-health{margin-left:auto;flex:0 1 auto;min-width:0;display:inline-flex;align-items:center;gap:6px;
  font-size:11px;color:var(--dsw-alias-label-caption);padding-left:14px;white-space:nowrap}
.zv-health-text{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
.zv-health-bad{color:var(--dsw-alias-state-error-primary)}
.zv-dot{width:6px;height:6px;border-radius:50%;background:var(--dsw-alias-state-business-primary);
  box-shadow:0 0 0 3px color-mix(in srgb,var(--dsw-alias-state-business-primary) 18%,transparent)}
.zv-dot-bad{background:var(--dsw-alias-state-error-primary);
  box-shadow:0 0 0 3px color-mix(in srgb,var(--dsw-alias-state-error-primary) 18%,transparent)}
.zv-list{flex:1;min-height:0;overflow-y:auto;display:flex;flex-direction:column;gap:8px;
  padding:12px max(24px,calc((100% - 1040px)/2)) 24px}
.zv-folder{display:flex;flex-direction:column;gap:8px}
.zv-folder-head{display:flex;align-items:center;gap:8px;flex-wrap:wrap;width:100%;padding:8px 10px;
  border:1px solid var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-md);
  background:var(--dsw-alias-bg-layer-1);transition:border-color .15s}
.zv-folder-toggle{flex:1 1 210px;min-width:0;display:flex;align-items:center;gap:9px;padding:2px 0;
  border:0;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;text-align:left;cursor:pointer}
.zv-folder-toggle:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px;border-radius:6px}
.zv-folder-tools{flex:0 1 auto;display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-left:auto}
.zv-folder-version{height:28px;width:auto;min-width:116px;padding:0 6px;font-size:11.5px}
.zv-folder-export{height:28px;padding:0 9px;font-size:11.5px;flex:none}
.zv-folder-chev{flex:none;display:inline-block;font-size:11px;color:var(--dsw-alias-label-caption);transition:transform .15s}
.zv-folder-chev.is-open{transform:rotate(90deg)}
.zv-folder-icon{flex:none;display:inline-flex;color:var(--dsw-alias-label-secondary)}
.zv-folder-name{min-width:0;font-size:13.5px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.zv-folder-meta{flex:none;font-size:11.5px;color:var(--dsw-alias-label-tertiary)}
.zv-folder-count{margin-left:auto;flex:none;font-size:11px;color:var(--dsw-alias-label-caption)}
.zv-folder-body{display:flex;flex-direction:column;gap:8px;margin-left:12px;padding-left:12px;
  border-left:2px solid var(--dsw-alias-border-l1)}
.zv-card{display:flex;gap:10px;padding:8px 10px;border:1px solid var(--dsw-alias-border-l1);
  border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-1);cursor:pointer;
  transition:border-color .15s,background .15s}
.zv-card:hover{border-color:var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-base)}
.zv-cover{flex:none;width:84px;min-height:54px;border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-bg-base);
  border:1px dashed var(--dsw-alias-border-l1)}
.zv-cover-date{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:1px}
.zv-cover-md{font-size:13.5px;font-weight:600;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}
.zv-cover-leti{font-size:11px;line-height:1.35;color:var(--dsw-alias-label-caption)}
.zv-card-main{min-width:0;flex:1;display:flex;flex-direction:column;gap:2px}
.zv-card-top{display:flex;align-items:flex-start;gap:8px}
.zv-card-title{margin:0;font-size:13.5px;font-weight:600;line-height:1.35;color:var(--dsw-alias-label-primary);
  display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;flex:1}
.zv-card-sub{font-size:11px;line-height:1.4;color:var(--dsw-alias-label-tertiary);display:flex;gap:5px;flex-wrap:wrap}
.zv-card-summary-row{display:flex;align-items:flex-start;gap:8px;min-width:0}
.zv-card-summary{margin:0;font-size:11.5px;color:var(--dsw-alias-label-secondary);line-height:1.4;
  display:-webkit-box;-webkit-line-clamp:1;-webkit-box-orient:vertical;overflow:hidden}
.zv-card-summary-row .zv-card-summary{flex:1;min-width:0}
.zv-card-summary.is-expanded{display:block;overflow:visible}
.zv-card-expand{flex:none;font-size:11px;line-height:1.4;white-space:nowrap}
.zv-card-summary-empty{color:var(--dsw-alias-label-caption)}
.zv-card-foot{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:0}
.zv-card-stat{font-size:11px;color:var(--dsw-alias-label-caption)}
.zv-card-actions{display:flex;gap:10px}
.zv-badge{flex:none;height:20px;padding:0 7px;border-radius:999px;font-size:11px;line-height:20px;
  border:1px solid var(--dsw-alias-border-l1);color:var(--dsw-alias-label-secondary);
  background:var(--dsw-alias-bg-base);white-space:nowrap}
.zv-badge em{font-style:normal;margin-left:4px;color:var(--dsw-alias-label-caption)}
.zv-badge-done{color:var(--dsw-alias-state-business-primary);border-color:currentColor}
.zv-badge-warn{color:var(--dsw-alias-label-secondary)}
.zv-badge-busy{color:var(--dsw-alias-brand-primary);border-color:var(--dsw-alias-brand-primary)}
.zv-badge-error{color:var(--dsw-alias-state-error-primary);border-color:currentColor}
.zv-link-btn{padding:0;border:0;background:transparent;color:var(--dsw-alias-brand-primary);font-size:11.5px;cursor:pointer}
.zv-link-btn:hover{opacity:.8}
.zv-link-btn.zv-danger{color:var(--dsw-alias-state-error-primary)}
.zv-empty{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;
  padding:56px 24px;color:var(--dsw-alias-label-tertiary);text-align:center}
.zv-empty-inline{padding:32px 0;align-items:flex-start;text-align:left}
.zv-empty-title{font-size:13px;color:var(--dsw-alias-label-secondary)}
.zv-empty-hint{font-size:12px;line-height:1.7;max-width:560px}
.zv-error{color:var(--dsw-alias-state-error-primary);font-size:12px;padding:10px max(24px,calc((100% - 1040px)/2))}
.zv-back{height:28px;padding:0 8px 0 4px;border:0;border-radius:var(--dsw-radius-sm);background:transparent;
  color:var(--dsw-alias-label-secondary);font-size:12px;cursor:pointer;flex:none}
.zv-back:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.zv-detail-head{border-bottom:1px solid var(--dsw-alias-border-l1);padding-bottom:10px}
.zv-detail{flex:1;min-height:0;overflow-y:auto;padding:14px max(24px,calc((100% - 1040px)/2)) 40px}
.zv-detail-body{display:flex;gap:20px;align-items:flex-start}
.zv-detail-main{flex:1;min-width:0}
.zv-detail-side{flex:none;width:208px}
.zv-kv{display:grid;grid-template-columns:44px 1fr;gap:4px 8px;margin:0;font-size:11.5px}
.zv-kv dt{color:var(--dsw-alias-label-caption)}
.zv-kv dd{margin:0;color:var(--dsw-alias-label-secondary);word-break:break-all}
.zv-mono{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:10.5px}
.zv-summary{font-size:14px;line-height:1.8;color:var(--dsw-alias-label-primary);user-select:text}
.zv-note{display:flex;flex-direction:column;gap:14px}
.zv-detail-head .zv-sub{display:none}
.zv-head-actions{flex-wrap:wrap}
.zv-mode-switch{display:inline-flex;align-items:center;gap:2px;padding:2px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-layer-1);flex:none}
.zv-mode-btn{appearance:none;border:0;background:transparent;color:var(--dsw-alias-label-secondary);font-family:inherit;font-size:11.5px;font-weight:600;line-height:1;padding:5px 9px;border-radius:6px;cursor:pointer;white-space:nowrap}
.zv-mode-btn:hover:not(:disabled){color:var(--dsw-alias-label-primary)}
.zv-mode-btn.is-active{background:var(--dsw-alias-brand-primary);color:#fff}
.zv-mode-btn:disabled{opacity:.45;cursor:not-allowed}
.zv-note-cover{--zv-accent:var(--dsw-alias-brand-primary);position:relative;overflow:hidden;border-radius:16px;padding:20px 22px 16px;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-base);background:linear-gradient(135deg,color-mix(in srgb,#2563eb 14%,var(--dsw-alias-bg-base)),color-mix(in srgb,#0f766e 8%,var(--dsw-alias-bg-base)) 62%,var(--dsw-alias-bg-base))}
.zv-note-cover::after{content:"";position:absolute;right:-48px;top:-64px;width:180px;height:180px;border-radius:50%;background:rgba(255,255,255,.07);pointer-events:none}
.zv-cover-kicker{position:relative;font-size:10.5px;font-weight:700;letter-spacing:.18em;color:var(--dsw-alias-brand-primary);text-transform:uppercase;opacity:.9}
.zv-cover-title{position:relative;margin:6px 0 8px;font-family:"Noto Serif SC","Source Han Serif SC","Songti SC",SimSun,serif;font-size:20px;line-height:1.45;font-weight:700;color:var(--dsw-alias-label-primary);letter-spacing:.01em}
.zv-cover-meta{position:relative;font-size:12px;line-height:1.75;color:var(--dsw-alias-label-secondary)}
.zv-cover-meta .zv-quote{margin:0;padding:0;border:0;background:transparent;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:1.75;border-radius:0}
.zv-cover-meta .zv-p{margin:0 0 4px}
.zv-sec{position:relative;padding:16px 18px 14px;border:1px solid var(--dsw-alias-border-l1);border-left:4px solid var(--zv-accent);border-radius:12px;background:var(--dsw-alias-bg-layer-1);background:linear-gradient(135deg,color-mix(in srgb,var(--zv-accent) 8%,var(--dsw-alias-bg-base)),var(--dsw-alias-bg-base) 58%);scroll-margin-top:12px}
.zv-tone-red{--zv-accent:#b91c1c}
.zv-tone-blue{--zv-accent:#2563eb}
.zv-tone-sky{--zv-accent:#0369a1}
.zv-tone-indigo{--zv-accent:#5457c9}
.zv-tone-teal{--zv-accent:#0f766e}
.zv-tone-amber{--zv-accent:#b45309}
.zv-tone-rose{--zv-accent:#c2415d}
.zv-tone-violet{--zv-accent:#7c3aed}
.zv-tone-green{--zv-accent:#287a53}
.zv-tone-slate{--zv-accent:#64748b}
.zv-sec-head{display:flex;align-items:center;gap:10px;margin-bottom:8px}
.zv-sec-num{flex:none;display:inline-flex;align-items:center;justify-content:center;min-width:30px;height:24px;padding:0 7px;border-radius:7px;background:var(--zv-accent);color:#fff;font-size:10.5px;font-weight:700;letter-spacing:.06em;box-shadow:0 2px 6px color-mix(in srgb,var(--zv-accent) 30%,transparent);user-select:none}
.zv-sec-title{margin:0;font-size:15.5px;line-height:1.5;font-weight:700;color:var(--dsw-alias-label-primary);letter-spacing:.01em}
.zv-sec-body{font-size:13.5px;line-height:1.8}
.zv-sec-body>:last-child{margin-bottom:0}
.zv-p{margin:0 0 10px}
.zv-sec-body strong{font-weight:700;background:linear-gradient(transparent 64%,color-mix(in srgb,var(--zv-accent) 26%,transparent) 64%);padding:0 1px}
.zv-sec-body .zv-md-list>li::marker{color:var(--zv-accent)}
.zv-subhead{display:flex;align-items:center;gap:8px;margin:15px 0 7px;font-size:14px;font-weight:700;color:var(--dsw-alias-label-primary)}
.zv-subhead-2{font-size:13px;color:var(--dsw-alias-label-secondary);margin-top:11px}
.zv-subhead::before{content:"";flex:none;background:var(--zv-accent);transform:rotate(45deg);border-radius:2px}
.zv-subhead-1::before{width:7px;height:7px}
.zv-subhead-2::before{width:5px;height:5px}
.zv-h{margin:0 0 8px;font-size:14px;font-weight:600;color:var(--dsw-alias-label-primary)}
.zv-md-list{margin:4px 0 10px;padding-left:20px}
.zv-md-list li{margin:3px 0}
.zv-md-list .zv-md-list{margin:3px 0 2px;padding-left:18px}
.zv-list-extra{margin:2px 0 6px;color:var(--dsw-alias-label-secondary)}
.zv-quote{margin:8px 0 11px;padding:8px 12px;border-left:3px solid var(--zv-accent,var(--dsw-alias-border-l2));border-radius:0 9px 9px 0;color:var(--dsw-alias-label-secondary);background:color-mix(in srgb,var(--zv-accent,#2563eb) 7%,var(--dsw-alias-bg-base));font-size:12.5px;line-height:1.8}
.zv-table-wrap{margin:9px 0 13px;overflow-x:auto;border:1px solid var(--dsw-alias-border-l1);border-radius:10px}
.zv-table{width:100%;border-collapse:collapse;font-size:12.5px;line-height:1.65}
.zv-table th{text-align:left;padding:8px 11px;font-weight:600;color:var(--dsw-alias-label-primary);background:color-mix(in srgb,var(--zv-accent,#2563eb) 10%,var(--dsw-alias-bg-base));border-bottom:1px solid var(--dsw-alias-border-l1);white-space:nowrap}
.zv-table td{padding:7px 11px;color:var(--dsw-alias-label-secondary);border-bottom:1px solid var(--dsw-alias-border-l1);vertical-align:top}
.zv-table tr:last-child td{border-bottom:0}
.zv-table tbody tr:nth-child(even) td{background:color-mix(in srgb,var(--zv-accent,#2563eb) 3%,transparent)}
.zv-pre{margin:8px 0 12px;padding:10px;border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-bg-layer-1);overflow-x:auto;font-size:12px}
.zv-code{padding:1px 4px;border-radius:4px;background:color-mix(in srgb,var(--zv-accent,#2563eb) 10%,var(--dsw-alias-bg-base));font-size:12px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace}
.zv-link{color:var(--dsw-alias-brand-primary);text-decoration:none}
.zv-link:hover{text-decoration:underline}
.zv-hr{border:0;border-top:1px solid var(--dsw-alias-border-l1);margin:14px 0}
.zv-takeaways{--zv-accent:#b45309;margin-top:16px;padding:14px 16px 12px;border:1px solid var(--dsw-alias-border-l1);border-left:4px solid var(--zv-accent);border-radius:12px;background:var(--dsw-alias-bg-layer-1);background:linear-gradient(135deg,color-mix(in srgb,var(--zv-accent) 8%,var(--dsw-alias-bg-base)),var(--dsw-alias-bg-base) 60%)}
.zv-transcript{margin-top:18px;border-top:1px solid var(--dsw-alias-border-l1);padding-top:10px}
.zv-transcript summary{display:flex;align-items:center;gap:10px;cursor:pointer;font-size:12.5px;
  color:var(--dsw-alias-label-secondary);list-style:none}
.zv-transcript summary::-webkit-details-marker{display:none}
.zv-transcript summary:before{content:"▸";color:var(--dsw-alias-label-caption);transition:transform .15s}
.zv-transcript[open] summary:before{transform:rotate(90deg)}
.zv-transcript-body{margin-top:10px;max-height:420px;overflow-y:auto;font-size:12px;
  display:flex;flex-direction:column;gap:4px}
.zv-seg{color:var(--dsw-alias-label-secondary);white-space:pre-wrap;word-break:break-word}
.zv-toast{position:absolute;left:50%;bottom:18px;transform:translateX(-50%);padding:7px 14px;border-radius:999px;
  background:var(--dsw-alias-label-primary);color:var(--dsw-alias-bg-base);font-size:12px;opacity:.94;z-index:5;max-width:80%}
@media (max-width: 720px){
  .zv-head{padding:12px 14px 8px;flex-wrap:wrap}
  .zv-head-actions{width:100%}
  .zv-search{flex:1;width:auto}
  .zv-top,.zv-detail,.zv-list,.zv-token-box,.zv-token-details,.zv-login-box,.zv-error,.zv-tabs{padding-left:14px;padding-right:14px}
  .zv-token-box,.zv-token-details,.zv-login-box{margin-left:14px;margin-right:14px}
  .zv-detail-body{flex-direction:column}
  .zv-detail-side{width:100%}
  .zv-cover{width:64px}
  .zv-card-foot{flex-wrap:wrap}
}
`
