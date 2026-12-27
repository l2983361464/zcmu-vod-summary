// 课堂总结面板：选课 → 选节次 → 生成笔记；下方是已保存的笔记库（搜索/筛选/详情/回到会话）。
// 样式都用 DSH 的 --dsw-* 设计令牌，自动跟随浅色/深色主题。
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { renderMarkdown } from './markdown.js'
import { noteToPlainText, renderGroupStandaloneHtml, renderStandaloneHtml } from './note.js'
import {
  dateStamp,
  formatCount,
  formatCny,
  formatDuration,
  formatWhen,
  lessonStatusText,
  lessonTone,
  loginAttemptCompleted,
  stageOf,
  statusOf,
} from './format.js'
import { extractCardBrief } from '../shared/card-brief.js'

const LOGIN_WATCH_MS = 45 * 60 * 1000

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
  full: '只生成详细版；若已有精简版，会直接由精简版整理，不重读课堂',
  brief: '只生成精简版；若已有详细版，会直接由详细版压缩，不重读课堂',
  both: '补齐缺少的版本：已有一版时直接转换另一版，两版都没有才重新读取课堂',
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

function previewTextOf(item) {
  return item?.summaryPreview || String(item?.summaryHead || '').trim()
}

function hasVersion(item, mode) {
  if (!item || item.status !== 'summarized') return false
  const full = item.hasSummary !== undefined ? Boolean(item.hasSummary) : Boolean(String(item.summary || '').trim())
  const brief = item.hasConcise !== undefined ? Boolean(item.hasConcise) : Boolean(String(item.conciseSummary || '').trim())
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

function CoursePackMenu({ group, busy, wordBusy, courseJobRunning, onPack, onOpenFolder }) {
  const [open, setOpen] = useState(false)
  const [placement, setPlacement] = useState('down')
  const rootRef = useRef(null)
  const triggerRef = useRef(null)
  const toggleMenu = () => {
    if (!open) {
      const rect = triggerRef.current?.getBoundingClientRect()
      if (rect) {
        const spaceBelow = window.innerHeight - rect.bottom
        const spaceAbove = rect.top
        setPlacement(spaceBelow < 345 && spaceAbove > spaceBelow ? 'up' : 'down')
      }
    }
    setOpen((value) => !value)
  }
  useEffect(() => {
    if (!open) return undefined
    const onPointerDown = (event) => {
      if (!rootRef.current?.contains(event.target)) setOpen(false)
    }
    const onKeyDown = (event) => {
      if (event.key !== 'Escape') return
      setOpen(false)
      triggerRef.current?.focus()
    }
    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])
  const packDisabled = busy || wordBusy || courseJobRunning
  const choose = (handler) => {
    setOpen(false)
    handler()
  }
  const packTitle = courseJobRunning ? `《${group.name}》正在自动总结，完成后再打包` : wordBusy ? '本课正在导出 Word，请稍后再打包' : '把本课程成品按原目录结构打成 ZIP；所有打包均不包含 Markdown'
  return (
    <div className={`zv-pack-menu-wrap${open ? ' is-open' : ''}`} ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className="zv-btn zv-folder-export zv-pack-trigger"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={toggleMenu}
        title="选择打包类型，或直接打开本课文件夹"
      >
        {busy ? '打包中…' : '打包本课'}
        <span className="zv-pack-caret" aria-hidden="true">▾</span>
      </button>
      {open ? (
        <div className={`zv-pack-menu is-${placement}`} role="menu" aria-label={`${group.name} 打包与文件夹选项`}>
          <div className="zv-pack-menu-heading">
            <span>打包下载</span>
            <em>所有压缩包均不含 Markdown</em>
          </div>
          <button type="button" role="menuitem" className="zv-pack-menu-item" disabled={packDisabled} title={packTitle} onClick={() => choose(() => onPack('all'))}>
            <span className="zv-pack-item-icon is-zip" aria-hidden="true">ZIP</span>
            <span className="zv-pack-item-text">
              <strong>全部资料</strong>
              <small>HTML、Word、试卷等成品，按原目录结构打包</small>
            </span>
          </button>
          <button type="button" role="menuitem" className="zv-pack-menu-item" disabled={packDisabled} title={packTitle} onClick={() => choose(() => onPack('html'))}>
            <span className="zv-pack-item-icon is-html" aria-hidden="true">HTML</span>
            <span className="zv-pack-item-text">
              <strong>仅 HTML 页面</strong>
              <small>只打包适合用浏览器直接打开的 .html 文件</small>
            </span>
          </button>
          <button type="button" role="menuitem" className="zv-pack-menu-item" disabled={packDisabled} title={packTitle} onClick={() => choose(() => onPack('word'))}>
            <span className="zv-pack-item-icon is-word" aria-hidden="true">DOC</span>
            <span className="zv-pack-item-text">
              <strong>仅 Word 文档</strong>
              <small>只打包可继续编辑的 .docx / .doc 文件</small>
            </span>
          </button>
          <div className="zv-pack-menu-sep" role="separator" />
          <div className="zv-pack-menu-heading">
            <span>直接访问</span>
            <em>不生成压缩包，直接打开文件夹</em>
          </div>
          <button type="button" role="menuitem" className="zv-pack-menu-item" onClick={() => choose(() => onOpenFolder('course'))}>
            <span className="zv-pack-item-icon is-folder" aria-hidden="true">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <path d="M3.5 7.5a2 2 0 0 1 2-2h4l2 2h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z" />
              </svg>
            </span>
            <span className="zv-pack-item-text">
              <strong>打开本课文件夹</strong>
              <small>直接查看这门课的 HTML、Word、试卷和各版本目录</small>
            </span>
          </button>
          <button type="button" role="menuitem" className="zv-pack-menu-item" onClick={() => choose(() => onOpenFolder('packages'))}>
            <span className="zv-pack-item-icon is-folder" aria-hidden="true">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <path d="M3.5 7.5a2 2 0 0 1 2-2h4l2 2h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z" />
              </svg>
            </span>
            <span className="zv-pack-item-text">
              <strong>打开打包文件夹</strong>
              <small>直接查看这门课已经生成的 ZIP 压缩包</small>
            </span>
          </button>
        </div>
      ) : null}
    </div>
  )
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

function TokenBox({ onSaved, accountId = '', createNew = false }) {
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
        body: JSON.stringify({ token, nonce: challenge.nonce, ...(createNew ? { createNew: true } : accountId ? { accountId } : {}) }),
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

function StatusDot({ tone, label }) {
  return (
    <span className={`zv-status-dot is-${tone}`} title={label || ''} aria-label={label || ''} role="img" />
  )
}

function LessonSelect({ lessons, value, onChange, disabled, loading, getRecord }) {
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(-1)
  const rootRef = useRef(null)
  const triggerRef = useRef(null)
  const selectedIndex = lessons.findIndex((lesson) => String(lesson.courseId) === String(value))
  const selected = selectedIndex >= 0 ? lessons[selectedIndex] : null
  const selectedRecord = selected ? getRecord(selected.courseId) : null

  useEffect(() => {
    if (!open) return undefined
    const onPointerDown = (event) => {
      if (!rootRef.current?.contains(event.target)) setOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    return () => document.removeEventListener('pointerdown', onPointerDown)
  }, [open])

  useEffect(() => {
    if (disabled || loading) setOpen(false)
  }, [disabled, loading])

  useEffect(() => {
    if (open) setActive(selectedIndex >= 0 ? selectedIndex : 0)
  }, [open, selectedIndex])

  const choose = (index) => {
    const lesson = lessons[index]
    if (!lesson) return
    onChange(String(lesson.courseId))
    setOpen(false)
    triggerRef.current?.focus()
  }

  const onKeyDown = (event) => {
    if (disabled || loading) return
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (!open) {
        setOpen(true)
        return
      }
      const delta = event.key === 'ArrowDown' ? 1 : -1
      setActive((prev) => Math.max(0, Math.min(lessons.length - 1, (prev < 0 ? 0 : prev) + delta)))
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      if (!open) setOpen(true)
      else if (active >= 0 && active < lessons.length) choose(active)
      else setOpen(false)
    } else if (event.key === 'Home' && open) {
      event.preventDefault()
      setActive(0)
    } else if (event.key === 'End' && open) {
      event.preventDefault()
      setActive(lessons.length - 1)
    } else if (event.key === 'Escape') {
      event.preventDefault()
      setOpen(false)
    } else if (event.key === 'Tab') {
      setOpen(false)
    }
  }

  const placeholder = loading ? '节次加载中…' : '选择节次'
  return (
    <div className={`zv-lesson-select${open ? ' is-open' : ''}`} ref={rootRef}>
      <button
        type="button"
        ref={triggerRef}
        className="zv-input zv-select-trigger"
        onClick={() => !disabled && !loading && setOpen((prev) => !prev)}
        onKeyDown={onKeyDown}
        disabled={disabled || loading}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label="选择节次"
        aria-activedescendant={open && active >= 0 ? `zv-lesson-opt-${active}` : undefined}
      >
        <span className="zv-option-label">
          {selected
            ? `${selected.begin} · 第${selected.leti}节 · ${selected.room}${selected.hasPpt ? ' · 有PPT切片' : ''}`
            : placeholder}
        </span>
        {selected ? <StatusDot tone={lessonTone(selectedRecord)} label={lessonStatusText(selectedRecord)} /> : null}
        <span className="zv-select-caret" aria-hidden="true">▾</span>
      </button>
      {open ? (
        <ul className="zv-lesson-menu" role="listbox" aria-label="节次列表">
          {lessons.map((lesson, index) => {
            const record = getRecord(lesson.courseId)
            const tone = lessonTone(record)
            const label = lessonStatusText(record)
            const isSelected = index === selectedIndex
            return (
              <li
                key={lesson.courseId}
                id={`zv-lesson-opt-${index}`}
                role="option"
                aria-selected={isSelected}
                className={`zv-lesson-opt${index === active ? ' is-active' : ''}${isSelected ? ' is-selected' : ''}`}
                onMouseDown={(event) => event.preventDefault()}
                onMouseEnter={() => setActive(index)}
                onClick={() => choose(index)}
              >
                <span className="zv-option-label">
                  {lesson.begin} · 第{lesson.leti}节 · {lesson.room}
                  {lesson.hasPpt ? ' · 有PPT切片' : ''}
                </span>
                <span className="zv-option-status">
                  <span className="zv-sr-only">{label}</span>
                  <StatusDot tone={tone} label={label} />
                </span>
              </li>
            )
          })}
        </ul>
      ) : null}
    </div>
  )
}

function AutoJobCard({ job, onCancel, onDismiss, cancelBusy }) {
  if (!job) return null
  const cost = job.cost || null
  const processed = (job.completed || 0) + (job.failed || 0) + (job.cancelled || 0)
  const running = job.status === 'running'
  const current = running ? job.items?.find((item) => item.status === 'running') : null
  const percent = job.total ? Math.max(0, Math.min(100, Math.round((processed / job.total) * 100))) : 0
  const failedItems = (job.items || []).filter((item) => item.status === 'failed')
  const warningItems = (job.items || []).filter((item) => item.warnings?.length)
  const derivedItems = (job.items || []).filter((item) => item.deriveFrom)
  const statusLabel = running
    ? '正在自动总结'
    : job.status === 'cancelled'
      ? '自动总结已取消'
      : job.status === 'failed'
        ? '自动总结任务异常'
        : job.failed
          ? '自动总结结束（有失败节次）'
          : '自动总结完成'
  const llm = cost?.llm
  const asr = cost?.asr
  return (
    <section className={`zv-job${job.failed ? ' has-failures' : ''}`} aria-live="polite">
      <div className="zv-job-head">
        <div className="zv-job-title-wrap">
          <span className="zv-job-kicker">自动总结任务</span>
          <h2 className="zv-job-title">{statusLabel} · {job.course?.name || '云课堂'}</h2>
        </div>
        <div className="zv-job-actions">
          {running ? (
            <button type="button" className="zv-btn zv-gen-btn" onClick={onCancel} disabled={cancelBusy}>
              {cancelBusy ? '正在取消…' : '取消任务'}
            </button>
          ) : (
            <button type="button" className="zv-link-btn" onClick={onDismiss}>收起报告</button>
          )}
        </div>
      </div>
      <div className="zv-job-progress-row">
        <div className="zv-job-progress" role="progressbar" aria-valuemin={0} aria-valuemax={job.total || 1} aria-valuenow={processed} aria-label="自动总结进度">
          <span className="zv-job-progress-bar" style={{ width: `${percent}%` }} />
        </div>
        <span className="zv-job-count">
          已完成 {processed}/{job.total || 0} · 成功 {job.completed || 0} · 失败 {job.failed || 0}
          {job.cancelled ? ` · 取消 ${job.cancelled}` : ''}
        </span>
      </div>
      <div className="zv-job-line">
        {running
          ? current
            ? `正在处理：${current.title || current.begin || current.courseId} · ${current.stage || '准备中'}`
            : '正在准备第一节…'
          : `本次生成：${job.modeLabel || job.mode} · ${job.regenerate ? '覆盖对应版本' : '仅补齐缺少的版本'}${derivedItems.length ? ` · 其中 ${derivedItems.length} 节直接由已有版本转换，不重读转录稿、不调用云端转写` : ''}`}
      </div>
      {job.status === 'failed' && job.error ? <div className="zv-job-error">{job.error}</div> : null}
      {failedItems.length ? (
        <details className="zv-job-details zv-job-failures" open={!running && failedItems.length <= 3}>
          <summary>失败节次（{failedItems.length}）</summary>
          <ul>
            {failedItems.map((item) => (
              <li key={item.courseId}><strong>{item.title || item.begin}</strong>：{item.error || '失败'}</li>
            ))}
          </ul>
        </details>
      ) : null}
      {warningItems.length ? (
        <details className="zv-job-details">
          <summary>已保存但有导出提示（{warningItems.length} 节）</summary>
          <ul>
            {warningItems.map((item) => (
              <li key={item.courseId}><strong>{item.title || item.begin}</strong>：{item.warnings.join('；')}</li>
            ))}
          </ul>
        </details>
      ) : null}
      {cost ? (
        <div className="zv-cost">
          <div className="zv-cost-total">
            <span>云端费用（公开牌价估算）</span>
            <strong>{formatCny(cost.totalCny)}</strong>
            {!cost.complete ? <em>部分项目未计价</em> : null}
          </div>
          <details className="zv-job-details zv-cost-details">
            <summary>查看费用构成</summary>
            <div className="zv-cost-grid">
              <div>
                <div className="zv-cost-name">总结模型 · {llm?.model || '—'}</div>
                <div>
                  {llm?.calls || 0} 次调用 · 输入 {formatCount(llm?.inputTokens)} tokens（缓存命中 {formatCount(llm?.cacheReadTokens)}）· 输出 {formatCount(llm?.outputTokens)} tokens
                </div>
                <div>{llm?.priced === false ? '该模型未内置牌价，未估算金额' : `模型估算 ${formatCny(llm?.costCny)}`}</div>
              </div>
              <div>
                <div className="zv-cost-name">云端语音转写 · {asr?.calls || 0} 节新增</div>
                {asr?.items?.length ? asr.items.map((item, index) => (
                  <div key={`${item.courseId}-${index}`}>
                    {item.title || item.begin || item.courseId}：{item.provider === 'dashscope' ? '阿里云百炼' : item.provider === 'tencent' ? '腾讯云' : item.provider} · 音频 {formatDuration(item.durationSec)} · {formatCny(item.costCny)}{item.durationSource === 'segments' ? '（按文稿末时间估算时长）' : ''}
                  </div>
                )) : <div>本次没有新增云端转写（直接转换已有笔记时不读取转录稿；生成新总结时则复用已存的转录稿、平台字幕或本地转写）。</div>}
                <div>转写估算 {formatCny(asr?.totalCny)}</div>
              </div>
            </div>
            <div className="zv-cost-note">按 {cost.pricingAsOf} 公开牌价估算，未扣免费额度、资源包或优惠，实际以云厂商账单为准。</div>
          </details>
        </div>
      ) : null}
    </section>
  )
}

export function ZcmuPanel({ startSummary, startLogin, openSession }) {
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
  const [packingCourses, setPackingCourses] = useState(() => new Set())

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
  const [matchedIds, setMatchedIds] = useState(null)
  const [job, setJob] = useState(null)
  const [jobStarting, setJobStarting] = useState(false)
  const [cancelBusy, setCancelBusy] = useState(false)
  const [jobDismissed, setJobDismissed] = useState(false)
  const [loginBusy, setLoginBusy] = useState(false)
  const [switchingAccount, setSwitchingAccount] = useState('')
  const [accountState, setAccountState] = useState({ activeId: '', max: 5, accounts: [] })
  const [, setBriefVersion] = useState(0)
  const loginIntentRef = useRef(null)
  const rootRef = useRef(null)
  const listScrollRef = useRef(0)
  const restoreScrollRef = useRef(null)
  const pollRef = useRef(null)
  const loginPollRef = useRef(null)
  const briefCacheRef = useRef(new Map())
  const briefLoadingRef = useRef(new Set())
  const toastTimer = useRef(null)
  const queryRef = useRef('')
  queryRef.current = query

  const showToast = useCallback((message) => {
    setToast(message)
    clearTimeout(toastTimer.current)
    toastTimer.current = setTimeout(() => setToast(''), 6000)
  }, [])

  const refreshLibrary = useCallback(async ({ quiet = false, q = queryRef.current } = {}) => {
    if (!quiet) setLoading(true)
    try {
      const term = String(q ?? '').trim()
      const data = await getJson(`/zcmu-vod/library${term ? `?q=${encodeURIComponent(term)}` : ''}`)
      setItems(Array.isArray(data.items) ? data.items : [])
      setMatchedIds(Array.isArray(data.matches) ? data.matches.map(String) : null)
      setError('')
    } catch (err) {
      if (!quiet) setError(String(err?.message ?? err))
    } finally {
      if (!quiet) setLoading(false)
    }
  }, [])

  const refreshJob = useCallback(async () => {
    try {
      const data = await getJson('/zcmu-vod/jobs')
      const next = data?.job || null
      if (next?.status === 'running') setJobDismissed(false)
      setJob(next)
      return next
    } catch {
      return null
    }
  }, [])

  // 兼容尚未返回 cardBrief 的旧宿主：按需读取完整笔记并在前端本地提炼，不写回、不调用模型。
  useEffect(() => {
    const pending = items.filter((item) => {
      if (item.status !== 'summarized' || Array.isArray(item.cardBrief?.items)) return false
      const id = String(item.id)
      return !briefCacheRef.current.has(id) && !briefLoadingRef.current.has(id)
    })
    if (!pending.length) return undefined
    let alive = true
    for (const item of pending) briefLoadingRef.current.add(String(item.id))
    Promise.allSettled(
      pending.map(async (item) => {
        const id = String(item.id)
        try {
          const data = await getJson(`/zcmu-vod/item?id=${encodeURIComponent(id)}`)
          const brief = extractCardBrief(data.item || {})
          briefCacheRef.current.set(id, brief)
          return brief
        } finally {
          briefLoadingRef.current.delete(id)
        }
      }),
    ).then((results) => {
      if (alive && results.some((result) => result.status === 'fulfilled')) setBriefVersion((version) => version + 1)
    })
    return () => {
      alive = false
    }
  }, [items])

  const loadCourses = useCallback(async () => {
    setLoadingCourses(true)
    try {
      const data = await getJson('/zcmu-vod/courses')
      const list = Array.isArray(data.courses) ? data.courses : []
      setCourses(list)
      setCourseError('')
      setTokenInvalid(false)
      setCourseId((prev) => (list.some((c) => String(c.teclId) === prev) ? prev : list[0] ? String(list[0].teclId) : ''))
      return true
    } catch (err) {
      const message = String(err?.message ?? err)
      setCourses([])
      setCourseError(message)
      setTokenInvalid(/token|jwt|401|未配置|认证|授权|登录|失效|过期/i.test(message))
      return false
    } finally {
      setLoadingCourses(false)
    }
  }, [])

  const refreshHealth = useCallback(async () => {
    try {
      const data = await getJson('/zcmu-vod/health')
      setHealth(data)
      if (data?.accounts && Array.isArray(data.accounts.accounts)) {
        setAccountState({
          activeId: String(data.accounts.activeId || ''),
          max: Number(data.accounts.max) || 5,
          accounts: data.accounts.accounts,
        })
      }
      if (data?.token?.ok) return { health: data, coursesOk: await loadCourses() }
      setCourses([])
      setCourseId('')
      return { health: data, coursesOk: false }
    } catch {
      setHealth(null)
      return { health: null, coursesOk: false }
    }
  }, [loadCourses])

  useEffect(() => {
    refreshLibrary()
    refreshJob()
    refreshHealth()
    return () => {
      clearTimeout(toastTimer.current)
      clearInterval(pollRef.current)
      clearInterval(loginPollRef.current)
    }
  }, [refreshJob, refreshLibrary, refreshHealth])

  useEffect(() => {
    const timer = setTimeout(() => {
      refreshLibrary({ quiet: true, q: query })
    }, query ? 220 : 0)
    return () => clearTimeout(timer)
  }, [query, refreshLibrary])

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

  // 自动总结运行期间每 1.5 秒同步任务进度和轻量笔记库，让已保存的节次立即可见。
  useEffect(() => {
    if (job?.status !== 'running') return undefined
    let active = true
    const timer = setInterval(async () => {
      if (!active || document.visibilityState === 'hidden') return
      const next = await refreshJob()
      await refreshLibrary({ quiet: true })
      if (active && next && next.status !== 'running') {
        setToast(
          next.status === 'cancelled'
            ? '自动总结已取消，已完成的节次仍保留。'
            : next.failed
              ? `自动总结结束：成功 ${next.completed || 0} 节，失败 ${next.failed} 节，请查看失败原因。`
              : `自动总结完成：${next.completed || 0} 节已保存，可直接打开查看。`,
        )
        clearTimeout(toastTimer.current)
        toastTimer.current = setTimeout(() => setToast(''), 7000)
      }
    }, 1500)
    return () => {
      active = false
      clearInterval(timer)
    }
  }, [job?.id, job?.status, refreshJob, refreshLibrary])

  // 没有自动任务时：有 working 记录则 4 秒刷，平时 20 秒；页面切后台就不刷。
  useEffect(() => {
    clearInterval(pollRef.current)
    if (job?.status === 'running') return undefined
    const busy = items.some((item) => item.status === 'working')
    pollRef.current = setInterval(
      () => {
        if (document.visibilityState === 'hidden') return
        refreshLibrary({ quiet: true })
      },
      busy ? 4000 : 20000,
    )
    return () => clearInterval(pollRef.current)
  }, [items, job?.status, refreshLibrary])

  const selectedLesson = useMemo(() => lessons.find((l) => l.courseId === lessonId) || null, [lessons, lessonId])
  const itemById = useMemo(() => new Map(items.map((x) => [String(x.id), x])), [items])
  const selectedCourse = useMemo(
    () => courses.find((c) => String(c.teclId) === courseId) || null,
    [courses, courseId],
  )
  const courseSummaryCount = useMemo(
    () => (selectedCourse ? items.filter((x) => x.courseName === selectedCourse.name && (x.hasSummary || x.hasConcise)).length : 0),
    [selectedCourse, items],
  )
  const batchTargets = useMemo(
    () => (selectedCourse ? lessons.filter((l) => batchIncludeDone || !hasVersion(itemById.get(String(l.courseId)), genMode)) : []),
    [selectedCourse, lessons, batchIncludeDone, itemById, genMode],
  )
  const batchSkipped = Math.max(0, lessons.length - batchTargets.length)

  const filtered = useMemo(() => {
    const search = query.trim() ? new Set(matchedIds || []) : null
    return items.filter((item) => {
      if (filter !== 'all' && item.status !== filter) return false
      if (search && !search.has(String(item.id))) return false
      return true
    })
  }, [items, query, filter, matchedIds])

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

  const jobRunning = job?.status === 'running'
  const startAutoJob = async (payload, okMessage) => {
    if (jobRunning || jobStarting) return
    setJobStarting(true)
    try {
      const data = await getJson('/zcmu-vod/jobs', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      })
      setJob(data.job || null)
      setJobDismissed(false)
      const derived = (data.job?.items || []).filter((item) => item.deriveFrom)
      const derivedHint = derived.length
        ? ` 其中 ${derived.length} 节直接由已有笔记转换（${[...new Set(derived.map((item) => `${item.deriveFrom === 'full' ? '详细版' : '精简版'}→${item.deriveFrom === 'full' ? '精简版' : '详细版'}`))].join('、')}），不重新读取转录稿或课件。`
        : ''
      showToast(`${okMessage}${derivedHint}`)
    } catch (err) {
      showToast(`无法开始自动总结：${String(err?.message ?? err)}`)
    } finally {
      setJobStarting(false)
    }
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
    return startAutoJob(
      { teclId: selectedCourse.teclId, courseName: selectedCourse.name, mode: genMode, regenerate: batchIncludeDone },
      `已开始自动总结整门课（${batchTargets.length} 节，${GEN_MODES.find((m) => m.key === genMode)?.label || ''}）；无需发送提示词，每完成一节会立即保存并显示在笔记库。`,
    )
  }

  const startLesson = () => {
    if (!selectedCourse || !selectedLesson) return
    return startAutoJob(
      { teclId: selectedCourse.teclId, courseName: selectedCourse.name, lessonIds: [selectedLesson.courseId], mode: genMode, regenerate: false },
      '已开始处理这堂课的所选版本；无需发送提示词，完成后会直接显示在笔记库。',
    )
  }

  const startRecord = (record, { mode = genMode, regenerate = false } = {}) => {
    if (!record) return
    const teclId = record.teclId || courses.find((course) => course.name === record.courseName)?.teclId
    if (!teclId) {
      showToast('找不到该记录所属的课程 teclId，请刷新课程列表后重试。')
      return
    }
    const targetLabel = mode === 'brief' ? '精简版' : '详细版'
    return startAutoJob(
      { teclId, courseName: record.courseName || '', lessonIds: [record.id || record.courseId], mode, regenerate },
      `已开始生成${targetLabel}；已有另一版时会直接由它整理，不重读课堂，完成后会直接显示。`,
    )
  }

  const cancelJob = async () => {
    if (!job || cancelBusy) return
    setCancelBusy(true)
    try {
      const data = await getJson('/zcmu-vod/jobs/cancel', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ id: job.id }),
      })
      let latest = data?.job || (await refreshJob())
      if (data?.job) setJob(data.job)
      const deadline = Date.now() + 15000
      while (latest?.status === 'running' && Date.now() < deadline) {
        await new Promise((resolve) => window.setTimeout(resolve, 350))
        latest = await refreshJob()
      }
      if (latest?.status === 'cancelled') {
        showToast(`已停止自动总结；已完成并保存的 ${latest.completed || 0} 节仍保留，其余未处理节次已跳过。`)
      } else if (latest?.status === 'running') {
        showToast('停止请求已发送，后台正在中止当前步骤，不会继续处理后面的节次；已完成并保存的笔记会保留。')
      } else if (latest?.status) {
        showToast(`自动总结已结束（${latest.status === 'completed' ? '在停止前已完成' : latest.status}）。`)
      }
    } catch (err) {
      showToast(`停止失败：${String(err?.message ?? err)}`)
    } finally {
      setCancelBusy(false)
    }
  }

  const stopLoginWatch = () => {
    if (loginPollRef.current) {
      clearInterval(loginPollRef.current)
      loginPollRef.current = null
    }
  }

  const beginBrowserLogin = async ({ createNew = false } = {}) => {
    if (loginBusy) return
    if (jobRunning) {
      showToast('自动总结任务进行中，暂不能切换或新增账号；请等任务完成或取消。')
      return
    }
    if (createNew && accountState.accounts.length >= (accountState.max || 5)) {
      showToast(`最多保存 ${accountState.max || 5} 个云课堂账号。`)
      return
    }
    const activeId = accountState.activeId
    const beforeCount = accountState.accounts.length
    const beforeActiveId = activeId
    const beforeUpdated = Object.fromEntries(accountState.accounts.map((account) => [account.id, account.updatedAt]))
    loginIntentRef.current = { createNew, beforeCount, beforeActiveId, beforeUpdated }
    setLoginBusy(true)
    const saveArgs = createNew
      ? '{ token: "<取到的 token>", createNew: true }'
      : activeId
        ? `{ token: "<取到的 token>", accountId: ${JSON.stringify(activeId)} }`
        : '{ token: "<取到的 token>" }'
    const casLoginUrl = 'https://cas.paas.zcmu.edu.cn/cas/login?service=https%3A%2F%2Fportal.paas.zcmu.edu.cn%2F%3Fpath%3Dhttps%3A%2F%2Fportal.paas.zcmu.edu.cn%2Fmain.html%23%2F'
    const accountRule = createNew
      ? '本次目标是添加一个新账号。如果打开 CAS 后没有出现登录页、而是自动用旧账号进入了门户或旧云课堂，不要自行点击退出登录、注销、清空 cookie/sessionStorage，也不要关闭或刷新覆盖页面；不要尝试替用户退出任何已保存账号。只在用户本人完成新账号登录后保存新账号。如果工具提示这个账号已经保存过，说明当前仍是旧账号，继续保留浏览器等待用户自行切换/退出旧账号并登录新账号。'
      : '本次目标是重新登录/更新当前选中的账号，请确认浏览器里登录的是同一个账号；不要自行注销其他已保存账号。'
    const prompt =
      `请立即完成浙江中医药大学云课堂的登录。用户已经点击了对应按钮，不需要用户再发消息；请不要把任务当作草稿或等待对话确认。${accountRule}\n` +
      `1. 立即用内置浏览器工具 ego_navigate 打开 ${casLoginUrl} 。这是带手机验证码登录方式的浙江中医药大学统一身份认证（CAS）页面；账号、密码、图形验证码、手机验证码等都由用户本人只在浏览器页面中输入，你不要索取、代填或复述。\n` +
      `2. 不要向用户提问或等待对话回复。页面打开后，每隔约 5 秒用 ego_wait({ ms: 5000 }) 等待并用 ego_js 检查当前标签的 location.href，总等待最多 45 分钟。以下都算用户已完成统一身份认证：地址离开 cas.paas.zcmu.edu.cn/cas/login；或地址进入门户 https://portal.paas.zcmu.edu.cn/main.html#/Student 或其他 portal.paas.zcmu.edu.cn 页面；或已经到达 live.zcmu.edu.cn 且 sessionStorage 中已有登录 token。只要还在 CAS 登录页就继续耐心等待，不要切换到别的登录页覆盖它，更不要退出或注销。\n` +
      `3. 一旦观察到上述任一认证成功状态，不需要用户再告知，立即自动继续：如果当前不在旧版云课堂，就在同一个标签用 ego_navigate 打开 https://live.zcmu.edu.cn/jy-mobile-resourcemanage-ui/#/liveList 。刚打开时地址可能先显示 .../#/login，这是旧版前端在后台自动换取 token，不要当成失败或关闭；用 ego_wait({ ms: 2000 }) 后再查。读取当前标签的 sessionStorage：主要读取键 jy-mobile-resourcemanage-ui_UserState，解析其中 JSON 的 token；若地址已经是 .../#/videoList 或 .../#/liveList 且该键有 token 就立即取用。若暂时没有，每隔约 2 秒重查，最多等约 120 秒让旧版云课堂自动完成登录。不要先去 live.zcmu.edu.cn 根路径的 #/login 新登录页。仅当旧版键始终为空时，才兼容读取 sessionStorage.getItem("STORAGE_KEY_TOKEN")（若外层带引号或 JSON 就解析出字符串）。\n` +
      `4. 取到 token 后立即调用工具 zcmu_vod_set_token(${saveArgs}) 校验并保存到指定账号槽位；绝不要把 token 显示、复述或写入回复。\n` +
      `5. 只有确认 zcmu_vod_set_token 返回 ok:true 且提示是新账号已保存/登录态已更新时，才算本次成功，随后自动关闭本次登录浏览器：先调用 ego_tabs({ action: "list" }) 查看本次任务空间的标签，找出 url 属于 live.zcmu.edu.cn 或 cas.paas.zcmu.edu.cn 的登录/认证/回调标签，再逐个调用 ego_tabs({ action: "close", targetId: "<对应 targetId>" })；如仍有云课堂相关标签则重复到全部关闭。只关闭本次云课堂登录相关标签，绝不能关闭 DeepSeek Harness 或其他无关标签；若该浏览器窗口已没有标签，让它随之关闭。随后简短记录“token 已保存，登录页已关闭”。\n` +
      `6. 如果要新增账号但工具返回 ok:false 且提示浏览器当前仍是已经保存过的账号，不要关闭浏览器、不要反复提交同一个旧 token；保留页面并继续等待用户自行退出旧账号后登录新账号。等用户完成新账号认证并再次出现门户/新 token 时，按第 3、4 步重试。\n` +
      `7. 若一直等到 45 分钟仍停留在 CAS 登录页或仍没有可保存的新登录态，保持浏览器和登录页打开，简短记录超时，不要关闭，也不要注销任何账号。`
    const ok = await startLogin(prompt)
    if (!ok) {
      setLoginBusy(false)
      showToast('无法启动后台登录流程，请确认 DSH 会话服务正常后重试。')
      return
    }
    showToast(
      createNew
        ? '正在添加云课堂账号：浏览器将自动打开登录页，请登录要新增的另一个账号；如果显示的是旧账号，请先退出旧账号。'
        : '登录流程已自动启动，正在打开云课堂登录页；请直接在浏览器中登录，成功后本面板会自动刷新。',
    )
    stopLoginWatch()
    const startedAt = Date.now()
    let checking = false
    loginPollRef.current = window.setInterval(async () => {
      if (Date.now() - startedAt > LOGIN_WATCH_MS) {
        stopLoginWatch()
        setLoginBusy(false)
        showToast('等待登录超时，请重新点击对应的登录按钮。')
        return
      }
      if (checking || document.visibilityState === 'hidden') return
      checking = true
      try {
        const result = await refreshHealth()
        const intent = loginIntentRef.current || {}
        const nextAccounts = result?.health?.accounts
        const list = Array.isArray(nextAccounts?.accounts) ? nextAccounts.accounts : []
        const nextCount = list.length
        // 旧账号的课程仍能读取不代表本次登录完成：必须看到账号数增加（新增）或账号更新时间变化（重登）。
        if (loginAttemptCompleted(intent, nextAccounts, result?.coursesOk)) {
          stopLoginWatch()
          setLoginBusy(false)
          if (intent.createNew) {
            showToast(`新账号已保存并切换为当前账号（共保存 ${nextCount} 个登录态），课程列表已刷新。`)
          } else {
            const refreshed = list.find((account) => intent.beforeUpdated?.[account.id] !== account.updatedAt) || list.find((account) => account.id === nextAccounts?.activeId)
            showToast(`云课堂登录成功${refreshed?.label ? `，「${refreshed.label}」` : ''}的登录态已更新，其他已保存账号保持不变。`)
          }
          loginIntentRef.current = null
        }
      } finally {
        checking = false
      }
    }, 2500)
  }

  const switchAccount = async (id, label) => {
    if (!id || id === accountState.activeId || switchingAccount || loginBusy) return
    if (jobRunning) {
      showToast('自动总结任务进行中，暂不能切换账号；请等任务完成或取消。')
      return
    }
    stopLoginWatch()
    setSwitchingAccount(id)
    try {
      const data = await getJson('/zcmu-vod/accounts/active', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ id }),
      })
      setAccountState(data.accounts)
      setTokenInvalid(false)
      setCourseError('')
      setCourses([])
      setCourseId('')
      setLessons([])
      setLessonId('')
      const result = await refreshHealth()
      showToast(result?.coursesOk ? `已切换到「${label}」，课程列表已刷新。` : `已切换到「${label}」，该账号需要重新登录。`)
    } catch (err) {
      showToast(`切换账号失败：${String(err?.message ?? err)}`)
    } finally {
      setSwitchingAccount('')
    }
  }

  const openDetail = useCallback(async (id) => {
    listScrollRef.current = rootRef.current?.scrollTop || 0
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

  const backToList = () => {
    restoreScrollRef.current = listScrollRef.current
    setDetailId('')
    setDetail(null)
    setTranscriptText('')
    setDetailError('')
    setViewMode('full')
    refreshLibrary({ quiet: true })
  }

  useLayoutEffect(() => {
    if (detailId || restoreScrollRef.current === null) return undefined
    const saved = restoreScrollRef.current
    restoreScrollRef.current = null
    const root = rootRef.current
    if (!root) return undefined
    root.scrollTop = saved
    const frame = window.requestAnimationFrame(() => {
      if (rootRef.current === root) root.scrollTop = saved
    })
    return () => window.cancelAnimationFrame(frame)
  }, [detailId])

  const removeItem = async (item) => {
    if (!item) return
    const ok = window.confirm(`删除《${item.title || item.courseName}》的总结记录和转录稿？`)
    if (!ok) return
    try {
      await getJson(`/zcmu-vod/item?id=${encodeURIComponent(item.id)}`, { method: 'DELETE' })
      if (detailId === item.id) {
        restoreScrollRef.current = listScrollRef.current
        setDetailId('')
        setDetail(null)
        setTranscriptText('')
        setDetailError('')
      }
      await refreshLibrary({ quiet: true })
    } catch (err) {
      showToast(`删除失败：${String(err?.message ?? err)}`)
    }
  }

  const hasConcise = Boolean(detail?.conciseSummary)
  const hasDetailed = Boolean(String(detail?.summary || '').trim())
  const missingVersion = detail?.status === 'summarized' && hasDetailed !== hasConcise ? (hasDetailed ? 'brief' : 'full') : ''
  const showingBrief = viewMode === 'brief' && hasConcise
  const activeSummary = showingBrief ? detail.conciseSummary : detail?.summary || ''
  const renderedSummary = useMemo(() => renderMarkdown(activeSummary), [activeSummary])
  const selectedJobItem = jobRunning && detail ? job.items?.find((item) => item.courseId === String(detail.id)) : null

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
    const usable = all.filter((item) => (mode === 'brief' ? Boolean(item.hasConcise) : Boolean(item.hasSummary)))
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
      const fullItems = await Promise.all(prepared.usable.map((item) => getJson(`/zcmu-vod/item?id=${encodeURIComponent(item.id)}`).then((data) => data.item)))
      const notes = fullItems
        .filter((item) => String((prepared.mode === 'brief' ? item?.conciseSummary : item?.summary) || '').trim())
        .map((item) => ({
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

  const packCourseFiles = async (group, scope = 'all') => {
    const key = group.key
    if (packingCourses.has(key)) return
    if (jobRunning && String(job?.course?.name || '') === String(group.name || '')) {
      showToast(`《${group.name}》正在自动总结，请等这门课全部完成或取消后再打包，避免漏掉正在生成的笔记。`)
      return
    }
    setPackingCourses((previous) => new Set(previous).add(key))
    try {
      const res = await fetch('/zcmu-vod/pack-course', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        cache: 'no-store',
        body: JSON.stringify({ courseName: group.name, scope }),
      })
      let data = null
      try {
        data = await res.json()
      } catch {
        /* 非 JSON 错误 */
      }
      if (!res.ok || !data?.ok) throw new Error(data?.error || `HTTP ${res.status}`)
      const noun = data.scope === 'html' ? 'HTML 页面' : data.scope === 'word' ? 'Word 文档' : '成品文件'
      showToast(`已把《${group.name}》的 ${data.files} 个 ${noun} 打包到「${group.name}\\打包文件」：${data.fileName}，已自动排除 Markdown、旧压缩包和临时文件${data.opened ? '；已打开所在文件夹。' : `；文件夹：${data.folder}`}`)
    } catch (error) {
      showToast(`打包《${group.name}》失败：${String(error?.message ?? error)}`)
    } finally {
      setPackingCourses((previous) => {
        const next = new Set(previous)
        next.delete(key)
        return next
      })
    }
  }

  const openCourseFolder = async (group, target = 'course') => {
    try {
      const res = await fetch('/zcmu-vod/course-folder', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        cache: 'no-store',
        body: JSON.stringify({ courseName: group.name, target }),
      })
      let data = null
      try {
        data = await res.json()
      } catch {
        /* 非 JSON 错误 */
      }
      if (!res.ok || !data?.ok) throw new Error(data?.error || `HTTP ${res.status}`)
      const label = target === 'packages' ? '打包文件夹' : '本课文件夹'
      showToast(data.opened ? `已打开《${group.name}》的${label}：${data.folder}` : `未能自动打开资源管理器；${label}位置：${data.folder}`)
    } catch (error) {
      showToast(`打开《${group.name}》文件夹失败：${String(error?.message ?? error)}`)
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
  // 过期标记可能来自旧 token；后台重新捕获或用户自行登录后，即使错过登录轮询也要自动复查并恢复绿色状态。
  useEffect(() => {
    if (!needLogin) return undefined
    const timer = window.setInterval(() => {
      if (document.visibilityState !== 'hidden') refreshHealth()
    }, 3000)
    return () => window.clearInterval(timer)
  }, [needLogin, refreshHealth])
  const savedAccounts = accountState.accounts
  const activeAccount = savedAccounts.find((account) => account.id === accountState.activeId) || null
  const activeAccountLabel = activeAccount?.label || ''
  const switchLocked = Boolean(jobRunning || jobStarting || loginBusy || switchingAccount)

  if (detailId) {
    return (
      <div className="zv-root" ref={rootRef}>
        <style>{STYLES}</style>
        <header className="zv-head zv-detail-head">
          <button type="button" className="zv-back" onClick={backToList}>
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
            {missingVersion ? (
              <button
                type="button"
                className="zv-btn zv-btn-primary"
                title={missingVersion === 'brief' ? '只把已有详细版压缩为精简版，不重新读取转录稿或课件，也不调用云端转写' : '只由已有精简版整理详细版，不重新读取转录稿或课件；精简版未记录的细节会如实标明，不能凭空补写'}
                onClick={() => startRecord(detail, { mode: missingVersion, regenerate: false })}
                disabled={jobRunning || jobStarting}
              >
                {jobRunning ? '已有任务运行中' : missingVersion === 'brief' ? '生成精简版（不重读课堂）' : '生成详细版（不重读课堂）'}
              </button>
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
                    <div className="zv-summary">{renderedSummary}</div>
                  ) : (
                    <div className="zv-empty zv-empty-inline">
                      <div className="zv-empty-title">{selectedJobItem ? '自动总结进行中…' : detail.status === 'working' ? '这堂课的材料正在准备中' : '还没有总结'}</div>
                      <div className="zv-empty-hint">
                        {selectedJobItem
                          ? `正在${selectedJobItem.stage || '处理'}；完成后本页和笔记库都会直接显示，无需发送提示词。`
                          : '点击下面的按钮后由插件自动准备材料并写复习笔记，无需发送提示词，完成后可直接在本页查看。'}
                      </div>
                      <button type="button" className="zv-btn zv-btn-primary" onClick={() => startRecord(detail)} disabled={jobRunning || jobStarting}>
                        {jobRunning ? '已有自动总结任务运行中' : jobStarting ? '正在启动…' : '自动总结这堂课'}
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
                    <dt>转写方式</dt>
                    <dd>{detail.sourceText || '—'}</dd>
                    <dt>材料字数</dt>
                    <dd>{formatCount(detail.chars)} 字 · {detail.segments || 0} 段</dd>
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
    <div className="zv-root" ref={rootRef}>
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
              refreshJob()
              refreshHealth()
            }}
          >
            刷新
          </button>
        </div>
      </header>

      {health && savedAccounts.length ? (
        <section className="zv-accounts" aria-label="云课堂账号">
          <span className="zv-accounts-label">云课堂账号</span>
          <div className="zv-accounts-list" role="group" aria-label="选择当前使用的云课堂账号">
            {savedAccounts.map((account) => {
              const active = account.id === accountState.activeId
              const invalid = active && Boolean(tokenInvalid)
              return (
                <button
                  key={account.id}
                  type="button"
                  className={`zv-account-chip${active ? ' is-active' : ''}${invalid ? ' is-invalid' : ''}`}
                  aria-pressed={active}
                  title={active ? (invalid ? '当前账号登录态已过期，请重新登录' : '当前正在使用的账号') : '点击切换到这个账号（只影响云课堂接口，本地笔记共用）'}
                  disabled={switchLocked || active}
                  onClick={() => switchAccount(account.id, account.label)}
                >
                  <span className={`zv-status-dot ${invalid ? 'is-red' : active ? 'is-green' : 'is-gray'}`} aria-hidden="true" />
                  <span>{account.label}</span>
                  <span className="zv-account-role">{switchingAccount === account.id ? '切换中…' : invalid ? '需重新登录' : active ? '当前' : '已保存'}</span>
                </button>
              )
            })}
          </div>
          <button
            type="button"
            className="zv-btn zv-account-add"
            onClick={() => beginBrowserLogin({ createNew: true })}
            disabled={switchLocked || savedAccounts.length >= (accountState.max || 5)}
            title={savedAccounts.length >= (accountState.max || 5) ? `最多保存 ${accountState.max || 5} 个账号` : '再登录并保存另一个云课堂账号，不覆盖已保存账号'}
          >
            {loginBusy && loginIntentRef.current?.createNew ? '等待新账号登录中…' : '＋ 添加账号'}
          </button>
          <span className="zv-accounts-hint">手动切换；本地笔记库共用，自动总结运行期间锁定账号</span>
        </section>
      ) : null}

      {health && needLogin ? (
        <div className="zv-login-box">
          <div className="zv-login-main">
            <div className="zv-login-title">{activeAccountLabel ? `需要登录云课堂 · ${activeAccountLabel}` : '需要登录云课堂'}</div>
            <div className="zv-login-hint">
              {savedAccounts.length > 1 ? '当前选中的账号登录态已过期或尚未完成登录。可以直接切换到其他已保存账号，或在下方重新登录当前账号。' : '登录态尚未配置或已过期。点击「在浏览器中登录」后会自动打开云课堂登录页，不需要你发送对话消息或按回车；你只需要在浏览器窗口中完成登录，token 会自动保存并刷新本面板。'}
            </div>
          </div>
          <div className="zv-login-actions">
            <button type="button" className="zv-btn zv-btn-primary" onClick={() => beginBrowserLogin()} disabled={loginBusy || jobRunning}>
              {loginBusy && !loginIntentRef.current?.createNew ? '等待浏览器登录中…' : activeAccountLabel ? '重新登录当前账号' : '在浏览器中登录'}
            </button>
            <button
              type="button"
              className="zv-btn"
              onClick={() => {
                stopLoginWatch()
                setLoginBusy(false)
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
            <TokenBox onSaved={tokenSaved} accountId={accountState.activeId} />
          </details>
        </div>
      ) : health ? (
        <details className="zv-token-details">
          <summary>云课堂：已登录{activeAccountLabel ? ` · 当前「${activeAccountLabel}」` : ''}（点开可重新登录当前账号 / 手动 token）</summary>
          <div className="zv-login-actions zv-login-actions--inline">
            <button type="button" className="zv-btn" onClick={() => beginBrowserLogin()} disabled={loginBusy || jobRunning}>
              {loginBusy && !loginIntentRef.current?.createNew ? '等待浏览器登录中…' : '重新登录当前账号'}
            </button>
          </div>
          <TokenBox onSaved={tokenSaved} accountId={accountState.activeId} />
        </details>
      ) : null}

      {job && !jobDismissed ? (
        <div className="zv-job-wrap">
          <AutoJobCard job={job} onCancel={cancelJob} onDismiss={() => setJobDismissed(true)} cancelBusy={cancelBusy} />
        </div>
      ) : null}

      <section className="zv-top">
        <div className="zv-pick-card">
          <div className="zv-pick-head">
            <div>
              <div className="zv-pick-title">选择课程与节次</div>
              <div className="zv-pick-sub">选课程 → 选节次 → 自动生成笔记。插件会逐节生成并保存，每完成一节即可在下方笔记库直接打开，无需发送提示词。</div>
              <div className="zv-pick-legend" aria-label="节次状态说明">
                <span className="zv-pick-legend-label">节次圆点：</span>
                <span className="zv-legend-item"><span className="zv-status-dot is-green" aria-hidden="true" />绿色：已总结</span>
                <span className="zv-legend-item"><span className="zv-status-dot is-red" aria-hidden="true" />红色：异常未总结/失败</span>
                <span className="zv-legend-item"><span className="zv-status-dot is-gray" aria-hidden="true" />灰色：未总结</span>
              </div>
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
            <LessonSelect
              lessons={lessons}
              value={lessonId}
              onChange={setLessonId}
              disabled={!lessons.length}
              loading={loadingLessons}
              getRecord={(id) => itemById.get(String(id)) || null}
            />
            <button
              type="button"
              className={`zv-btn ${jobRunning ? 'zv-btn-stop' : 'zv-btn-primary'}`}
              onClick={jobRunning ? cancelJob : startLesson}
              disabled={jobRunning ? cancelBusy : !selectedLesson || jobStarting}
              title={jobRunning ? '停止当前自动总结任务；已完成并保存的笔记会保留，尚未处理的节次不会再执行' : '自动准备这堂课的所选版本，无需发送提示词'}
            >
              {jobRunning ? <><span className="zv-stop-icon" aria-hidden="true" />{cancelBusy ? '正在停止…' : '停止自动总结'}</> : jobStarting ? '正在启动…' : '自动总结这堂课'}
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
              className={`zv-btn ${jobRunning ? 'zv-btn-stop' : 'zv-btn-primary'}`}
              onClick={jobRunning ? cancelJob : startCourseBatch}
              disabled={jobRunning ? cancelBusy : !selectedCourse || !lessons.length || loadingLessons || !batchTargets.length || jobStarting}
              title={jobRunning ? '停止当前自动总结任务；已完成并保存的笔记会保留，尚未处理的节次不会再执行' : '一键自动处理当前课程所选版本的所有目标节次；无需发送提示词，每完成一节立即保存，默认跳过已有对应版本的节次'}
            >
              {jobRunning ? <><span className="zv-stop-icon" aria-hidden="true" />{cancelBusy ? '正在停止…' : '停止自动总结'}</> : jobStarting ? '正在启动…' : '一键自动总结整门课'}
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
                  ? `将处理 ${batchTargets.length} 节${batchSkipped ? `，跳过已完成 ${batchSkipped} 节` : ''} · 每节独立保存，完成后可直接打开`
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
              {(() => {
                const record = itemById.get(String(selectedLesson.courseId))
                return record ? ` · ${lessonStatusText(record)}${record.sourceText ? ` · 转写方式：${record.sourceText}` : ''}` : ' · 未总结'
              })()}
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
          const fullCount = allCourseItems.filter((x) => x.hasSummary).length
          const briefCount = allCourseItems.filter((x) => x.hasConcise).length
          const exportMode = exportModes[group.key] || 'full'
          const wordBusy = groupExporting === `${group.key}:word`
          const packBusy = packingCourses.has(group.key)
          const courseJobRunning = jobRunning && String(job?.course?.name || '') === String(group.name || '')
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
                    disabled={wordBusy || packBusy}
                    title="把本课程的所有笔记合并导出为一个 Word 文档"
                  >
                    {wordBusy ? '导出中…' : '导出 Word'}
                  </button>
                  <CoursePackMenu
                    group={group}
                    busy={packBusy}
                    wordBusy={wordBusy}
                    courseJobRunning={courseJobRunning}
                    onPack={(scope) => packCourseFiles(group, scope)}
                    onOpenFolder={(target) => openCourseFolder(group, target)}
                  />
                </div>
              </div>
              {open ? (
                <div className="zv-folder-body">
                  {group.items.map((item) => {
                    const ds = dateStamp(item.beginText)
                    const preview = previewTextOf(item)
                    const isCurrentJobItem = jobRunning && job.items?.some((entry) => entry.courseId === String(item.id) && entry.status === 'running')
                    const cardExpanded = expandedCards.has(item.id)
                    const localBrief = briefCacheRef.current.get(String(item.id))
                    const briefItems = Array.isArray(item.cardBrief?.items) ? item.cardBrief.items : localBrief?.items || []
                    const briefPending = item.status === 'summarized' && !Array.isArray(item.cardBrief?.items) && !localBrief
                    const briefEmptyText = item.error || (isCurrentJobItem || item.status === 'working' ? '正在自动总结，完成后会生成本节小结。' : item.status === 'transcribed' ? '材料已就绪，总结完成后会生成本节小结。' : briefPending ? '正在提炼本节小结…' : item.status === 'summarized' ? '此笔记暂未提炼出小结，点开查看正文。' : '总结完成后自动生成本节小结。')
                    return (
                      <article key={item.id} className="zv-card" onClick={() => openDetail(item.id)}>
                        <div className="zv-cover zv-cover-date" aria-hidden="true">
                          <span className="zv-cover-md">{ds.md}</span>
                          <span className="zv-cover-leti">第{Number(item.letiNumber) || '?'}节</span>
                        </div>
                        <div className="zv-card-main">
                          <div className="zv-card-top">
                            <h2 className="zv-card-title">{item.title || item.courseName || '(无标题)'}</h2>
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
                              {item.error || (isCurrentJobItem || item.status === 'working' ? '正在自动准备材料并生成总结…' : item.status === 'transcribed' ? '材料已就绪，等待自动总结' : '还没有总结')}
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
                        <aside className="zv-card-brief" aria-label="本节小结">
                          <div className="zv-card-brief-head">
                            <span className="zv-card-brief-title">本节小结</span>
                            <StatusBadge status={item.status} stage={item.stage} statusText={item.statusText} />
                          </div>
                          {briefItems.length ? (
                            <ol className="zv-card-brief-list">
                              {briefItems.map((point, index) => (
                                <li key={`${item.id}-${index}`} className="zv-card-brief-item" title={point.text}>
                                  <span className="zv-card-brief-idx" aria-hidden="true">{String(index + 1).padStart(2, '0')}</span>
                                  <span className="zv-card-brief-text">{point.text}</span>
                                </li>
                              ))}
                            </ol>
                          ) : (
                            <p className="zv-card-brief-empty">{briefEmptyText}</p>
                          )}
                        </aside>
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
  color:var(--dsw-alias-label-primary);font-size:13px;line-height:1.55;position:relative;
  overflow-y:auto;overflow-x:hidden;scrollbar-gutter:stable;scrollbar-width:thin;
  scrollbar-color:var(--dsw-alias-border-l2) transparent}
.zv-root::-webkit-scrollbar{width:10px}
.zv-root::-webkit-scrollbar-track{background:transparent}
.zv-root::-webkit-scrollbar-thumb{background:var(--dsw-alias-border-l2);border-radius:999px;border:2px solid transparent;background-clip:padding-box}
.zv-root::-webkit-scrollbar-thumb:hover{background:var(--dsw-alias-label-caption);border:2px solid transparent;background-clip:padding-box}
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
.zv-btn.zv-btn-stop{display:inline-flex;align-items:center;gap:6px;font-weight:600;color:var(--dsw-alias-state-error-primary);
  border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary) 48%,var(--dsw-alias-border-l1));
  background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 9%,var(--dsw-alias-bg-layer-1))}
.zv-btn.zv-btn-stop:hover{color:var(--dsw-alias-state-error-primary);border-color:var(--dsw-alias-state-error-primary);
  background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 15%,var(--dsw-alias-bg-layer-1))}
.zv-btn.zv-btn-stop:disabled{opacity:.72;cursor:wait}
.zv-stop-icon{display:inline-block;flex:none;width:8px;height:8px;border-radius:2px;background:currentColor}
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
.zv-pick-legend{display:flex;align-items:center;flex-wrap:wrap;gap:4px 14px;margin-top:5px;font-size:11.5px;line-height:1.6;color:var(--dsw-alias-label-tertiary)}
.zv-pick-legend-label{white-space:nowrap;font-weight:600;color:var(--dsw-alias-label-secondary)}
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
.zv-accounts{flex:none;display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:2px max(24px,calc((100% - 1040px)/2)) 8px;padding:8px 12px;
  border:1px solid var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-1)}
.zv-accounts-label{flex:none;font-size:11.5px;font-weight:600;color:var(--dsw-alias-label-tertiary);white-space:nowrap}
.zv-accounts-list{display:flex;align-items:center;gap:6px;flex-wrap:wrap;flex:1 1 auto;min-width:0}
.zv-account-chip{display:inline-flex;align-items:center;gap:6px;height:28px;padding:0 10px;border:1px solid var(--dsw-alias-border-l1);border-radius:999px;
  background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-secondary);font:inherit;font-size:11.5px;cursor:pointer;white-space:nowrap}
.zv-account-chip:hover:not(:disabled){border-color:var(--dsw-alias-border-l2);color:var(--dsw-alias-label-primary)}
.zv-account-chip.is-active{border-color:var(--dsw-alias-brand-primary);background:color-mix(in srgb,var(--dsw-alias-brand-primary) 8%,var(--dsw-alias-bg-base));color:var(--dsw-alias-label-primary);font-weight:600;cursor:default}
.zv-account-chip.is-invalid{border-color:var(--dsw-alias-state-error-primary)}
.zv-account-chip:disabled{opacity:.6;cursor:not-allowed}
.zv-account-chip.is-active:disabled{opacity:1}
.zv-account-role{font-size:10px;font-weight:500;color:var(--dsw-alias-label-caption)}
.zv-account-chip.is-active .zv-account-role{color:var(--dsw-alias-brand-primary);font-weight:700}
.zv-account-chip.is-invalid .zv-account-role{color:var(--dsw-alias-state-error-primary)}
.zv-account-add{height:28px;padding:0 10px;font-size:11.5px;flex:none}
.zv-accounts-hint{flex-basis:100%;font-size:10.5px;line-height:1.5;color:var(--dsw-alias-label-caption)}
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
.zv-list{flex:none;min-height:auto;overflow:visible;display:flex;flex-direction:column;gap:8px;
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
.zv-pack-menu-wrap{position:relative;display:inline-flex;flex:none}
.zv-pack-menu-wrap.is-open{z-index:90}
.zv-pack-trigger{gap:5px}
.zv-pack-trigger[aria-expanded="true"]{border-color:var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-base)}
.zv-pack-caret{font-size:9px;line-height:1;opacity:.72;transform:translateY(-1px)}
.zv-pack-menu{position:absolute;right:0;top:calc(100% + 7px);z-index:90;width:326px;max-width:calc(100vw - 32px);box-sizing:border-box;
  padding:6px;border:1px solid var(--dsw-alias-border-l2);border-radius:11px;background:var(--dsw-alias-bg-base);
  box-shadow:0 12px 32px rgba(15,23,42,.18),0 2px 6px rgba(15,23,42,.08);display:flex;flex-direction:column;gap:1px;cursor:default}
.zv-pack-menu.is-up{top:auto;bottom:calc(100% + 7px)}
.zv-pack-menu-heading{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:6px 8px 4px;font-size:10.5px;font-weight:700;color:var(--dsw-alias-label-secondary);letter-spacing:.03em}
.zv-pack-menu-heading em{font-style:normal;font-weight:400;font-size:10px;color:var(--dsw-alias-label-caption);white-space:nowrap}
.zv-pack-menu-item{display:flex;align-items:flex-start;gap:9px;width:100%;box-sizing:border-box;padding:7px 8px;border:0;border-radius:7px;
  background:transparent;color:var(--dsw-alias-label-primary);font:inherit;text-align:left;cursor:pointer}
.zv-pack-menu-item:hover:not(:disabled),.zv-pack-menu-item:focus-visible{background:var(--dsw-alias-interactive-bg-hover);outline:none}
.zv-pack-menu-item:disabled{opacity:.42;cursor:not-allowed}
.zv-pack-item-icon{flex:none;width:32px;height:32px;border-radius:8px;display:inline-flex;align-items:center;justify-content:center;
  box-sizing:border-box;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-secondary);
  font-size:8px;font-weight:800;letter-spacing:.015em;line-height:1}
.zv-pack-item-icon.is-zip{color:var(--dsw-alias-brand-primary);border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 32%,var(--dsw-alias-border-l1));background:color-mix(in srgb,var(--dsw-alias-brand-primary) 9%,var(--dsw-alias-bg-base))}
.zv-pack-item-icon.is-html{color:#c2410c;border-color:color-mix(in srgb,#ea580c 30%,var(--dsw-alias-border-l1));background:color-mix(in srgb,#ea580c 9%,var(--dsw-alias-bg-base))}
.zv-pack-item-icon.is-word{color:#2563eb;border-color:color-mix(in srgb,#2563eb 30%,var(--dsw-alias-border-l1));background:color-mix(in srgb,#2563eb 9%,var(--dsw-alias-bg-base))}
.zv-pack-item-icon.is-folder{color:var(--dsw-alias-label-tertiary)}
.zv-pack-item-text{display:flex;flex-direction:column;gap:2px;min-width:0}
.zv-pack-item-text strong{font-size:12px;font-weight:600;line-height:1.45;color:var(--dsw-alias-label-primary)}
.zv-pack-item-text small{font-size:10.5px;line-height:1.5;color:var(--dsw-alias-label-tertiary)}
.zv-pack-menu-sep{height:1px;margin:4px 6px;background:var(--dsw-alias-border-l1)}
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
.zv-card-brief{flex:0 0 286px;min-width:0;display:flex;flex-direction:column;gap:6px;padding:2px 2px 2px 13px;
  border-left:1px solid var(--dsw-alias-border-l1);cursor:pointer}
.zv-card-brief-head{display:flex;align-items:center;justify-content:space-between;gap:8px;min-height:20px}
.zv-card-brief-title{display:inline-flex;align-items:center;gap:6px;font-size:11px;font-weight:700;letter-spacing:.08em;color:var(--dsw-alias-brand-primary);white-space:nowrap}
.zv-card-brief-title::before{content:"";width:3px;height:11px;border-radius:2px;background:var(--dsw-alias-brand-primary)}
.zv-card-brief-list{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:5px}
.zv-card-brief-item{display:flex;align-items:flex-start;gap:6px;min-width:0}
.zv-card-brief-idx{flex:none;display:inline-flex;align-items:center;justify-content:center;min-width:19px;height:16px;margin-top:1px;padding:0 3px;
  box-sizing:border-box;border-radius:4px;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-base);
  font-size:9px;line-height:1;font-weight:700;color:var(--dsw-alias-label-caption);font-variant-numeric:tabular-nums}
.zv-card-brief-item:first-child .zv-card-brief-idx{color:var(--dsw-alias-brand-primary);border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 42%,var(--dsw-alias-border-l1));background:color-mix(in srgb,var(--dsw-alias-brand-primary) 7%,var(--dsw-alias-bg-base))}
.zv-card-brief-text{min-width:0;font-size:11px;line-height:1.48;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere;
  display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.zv-card-brief-empty{margin:0;font-size:11px;line-height:1.55;color:var(--dsw-alias-label-caption)}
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
.zv-detail{flex:none;min-height:auto;overflow:visible;padding:14px max(24px,calc((100% - 1040px)/2)) 40px}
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
.zv-sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}
.zv-legend-item{display:inline-flex;align-items:center;gap:5px;white-space:nowrap}
.zv-lesson-select{position:relative;display:flex;flex:1 1 300px;min-width:0}
.zv-select-trigger{display:flex;align-items:center;gap:8px;width:100%;height:34px;font-size:12.5px;text-align:left;cursor:pointer;min-width:0}
.zv-select-trigger:disabled{opacity:.55;cursor:not-allowed}
.zv-lesson-select.is-open .zv-select-trigger{border-color:var(--dsw-alias-brand-primary)}
.zv-select-trigger:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
.zv-option-label{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.zv-select-caret{flex:none;font-size:10px;color:var(--dsw-alias-label-caption);transition:transform .15s}
.zv-lesson-select.is-open .zv-select-caret{transform:rotate(180deg)}
.zv-status-dot{flex:none;display:inline-block;width:8px;height:8px;border-radius:50%;vertical-align:middle}
.zv-status-dot.is-green{background:#16a34a;box-shadow:0 0 0 2px rgba(22,163,74,.18)}
.zv-status-dot.is-red{background:var(--dsw-alias-state-error-primary);box-shadow:0 0 0 2px color-mix(in srgb,var(--dsw-alias-state-error-primary) 18%,transparent)}
.zv-status-dot.is-gray{background:var(--dsw-alias-label-caption);opacity:.65;box-shadow:0 0 0 2px color-mix(in srgb,var(--dsw-alias-label-caption) 15%,transparent)}
.zv-lesson-menu{position:absolute;z-index:40;top:calc(100% + 4px);left:0;width:max(100%,560px);max-width:min(680px,calc(100vw - 40px));max-height:340px;overflow-y:auto;box-sizing:border-box;margin:0;padding:4px;list-style:none;background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md);box-shadow:0 10px 28px rgba(0,0,0,.18)}
.zv-lesson-opt{display:flex;align-items:center;gap:8px;padding:7px 8px;border-radius:6px;font-size:12.5px;line-height:1.55;color:var(--dsw-alias-label-secondary);cursor:pointer;user-select:none}
.zv-lesson-opt.is-active{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.zv-lesson-opt.is-selected{color:var(--dsw-alias-label-primary);font-weight:600}
.zv-option-status{flex:none;display:inline-flex;align-items:center;margin-left:4px;padding-left:10px;border-left:1px solid var(--dsw-alias-border-l1)}
.zv-job-wrap{flex:none;padding:4px max(24px,calc((100% - 1040px)/2)) 6px}
.zv-job{display:flex;flex-direction:column;gap:8px;padding:12px 14px;border:1px solid var(--dsw-alias-border-l1);border-left:4px solid var(--dsw-alias-brand-primary);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-1)}
.zv-job.has-failures{border-left-color:var(--dsw-alias-state-error-primary)}
.zv-job-head{display:flex;align-items:flex-start;justify-content:space-between;gap:10px}
.zv-job-title-wrap{min-width:0}
.zv-job-kicker{font-size:10.5px;font-weight:700;letter-spacing:.12em;color:var(--dsw-alias-brand-primary)}
.zv-job-title{margin:2px 0 0;font-size:13.5px;font-weight:600;color:var(--dsw-alias-label-primary);overflow-wrap:anywhere}
.zv-job-actions{flex:none}
.zv-gen-btn{height:28px;padding:0 10px;font-size:12px}
.zv-job-progress-row{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.zv-job-progress{flex:1 1 200px;height:6px;border-radius:999px;overflow:hidden;background:var(--dsw-alias-border-l1)}
.zv-job-progress-bar{display:block;height:100%;border-radius:999px;background:var(--dsw-alias-brand-primary);transition:width .25s}
.zv-job-count{flex:none;font-size:11.5px;color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums}
.zv-job-line{font-size:12px;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}
.zv-job-error{font-size:12px;color:var(--dsw-alias-state-error-primary);overflow-wrap:anywhere}
.zv-job-details{margin:0;font-size:11.5px;color:var(--dsw-alias-label-secondary);line-height:1.65}
.zv-job-details summary{cursor:pointer;user-select:none;color:var(--dsw-alias-label-tertiary)}
.zv-job-details ul{margin:4px 0 0;padding-left:18px}
.zv-job-details li{margin:2px 0;overflow-wrap:anywhere}
.zv-cost{display:flex;flex-direction:column;gap:5px;margin-top:2px;padding-top:8px;border-top:1px dashed var(--dsw-alias-border-l1)}
.zv-cost-total{display:flex;align-items:baseline;gap:8px;flex-wrap:wrap;font-size:12px;color:var(--dsw-alias-label-secondary)}
.zv-cost-total strong{font-size:17px;line-height:1.2;color:var(--dsw-alias-label-primary);font-variant-numeric:tabular-nums}
.zv-cost-total em{font-style:normal;font-size:11px;color:var(--dsw-alias-state-error-primary)}
.zv-cost-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:10px;margin-top:6px;font-size:11.5px;line-height:1.65;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}
.zv-cost-name{font-weight:600;color:var(--dsw-alias-label-primary);margin-bottom:2px}
.zv-cost-note{margin-top:6px;font-size:11px;line-height:1.6;color:var(--dsw-alias-label-caption)}
@media (max-width: 900px){
  .zv-card{flex-wrap:wrap}
  .zv-card-main{flex:1 1 calc(100% - 94px)}
  .zv-card-brief{flex:1 1 100%;margin-top:2px;padding:8px 0 0;border-left:0;border-top:1px dashed var(--dsw-alias-border-l1)}
}
@media (max-width: 720px){
  .zv-head{padding:12px 14px 8px;flex-wrap:wrap}
  .zv-head-actions{width:100%}
  .zv-search{flex:1;width:auto}
  .zv-top,.zv-detail,.zv-list,.zv-token-box,.zv-token-details,.zv-login-box,.zv-error,.zv-tabs,.zv-job-wrap{padding-left:14px;padding-right:14px}
  .zv-lesson-menu{width:100%;max-width:calc(100vw - 28px)}
  .zv-token-box,.zv-token-details,.zv-login-box,.zv-accounts{margin-left:14px;margin-right:14px}
  .zv-detail-body{flex-direction:column}
  .zv-detail-side{width:100%}
  .zv-cover{width:64px}
  .zv-card-foot{flex-wrap:wrap}
}
`
