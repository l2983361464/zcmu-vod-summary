// ZCMU 云课堂 · 单堂课总结：宿主插件
// 工具：课程/节次、准备课堂材料（字幕或本地转写 + 课件）、保存复习笔记、归档列表、分段读稿
// 路由：给「课堂总结」面板提供同源 API；数据落在 host 磁盘，桌面与手机访问同一 DSH 看到同一份记录
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { defineTool } from '@deepseek-ai/dsh-tools'
import { Store } from './store.js'
import {
  TRANSCRIPTION_PROVIDERS,
  getTranscriptionProvider,
  isProviderConfigured,
  resolveProviderSettings,
  transcribeCloud,
} from './cloud.js'
import {
  formatTranscript,
  lessonMetaFromRaw,
  pickView,
  probeEnvironment,
  runFrames,
  runTranscribe,
  slidesFromPpt,
  spawnCapture,
  subtitleSegments,
} from './pipeline.js'
import { parseMarkdown, groupNote, toneForTitle, renderStandaloneHtml } from '../client/note.js'
import { cnTime, listCourses, listLessons, fetchLessonRaw, fetchCoursesRaw } from './api.js'
import { SummaryJobStore } from './summary-jobs.js'
import { AutoSummaryRunner } from './auto-summary.js'
import { extractCardBrief, normalizeCardBrief } from '../shared/card-brief.js'
import { AccountStore, MAX_ACCOUNTS } from './accounts.js'
import { extractTechnicalDetail, humanizeError } from '../shared/human-errors.js'

export const name = 'zcmu-vod-summary'
export const inject = ['tools', 'webServer', 'llm']

const DSH_HOME = process.env.DSH_HOME || join(homedir(), '.dsh')
const STATUS_TEXT = {
  working: '准备中',
  transcribed: '待总结',
  summarized: '已总结',
  failed: '失败',
}
const SOURCE_TEXT = { subtitle: '平台字幕', asr: '本地语音转写', cloud: '云端语音转写', none: '未转写' }

function sourceTextOf(record) {
  if (record?.source === 'cloud') {
    const label = getTranscriptionProvider(record.provider)?.label ?? ''
    return label ? `云端转写（${label}）` : '云端转写'
  }
  return SOURCE_TEXT[record?.source] ?? record?.source ?? ''
}

function tidy(value, max = 100) {
  const cleaned = String(value ?? '')
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+|\.+$/g, '')
    .trim()
    .slice(0, max)
    .replace(/^\.+|\.+$/g, '')
    .trim()
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i.test(cleaned)) return ''
  return cleaned
}

function lessonTimeKey(record) {
  const text = String(record?.beginText || '').trim()
  const match = /^(\d{4}-\d{2}-\d{2})[ T](\d{1,2}):(\d{2})/.exec(text)
  if (match) return `${match[1]}-${match[2].padStart(2, '0')}-${match[3]}`
  const date = (text || '未定日期').slice(0, 10)
  return `${date}-第${Number(record?.letiNumber) || 0}节`
}

function notePaths(notesDir, record) {
  const courseDir = tidy(record?.courseName || '未命名课程', 60) || '未命名课程'
  const timeKey = tidy(lessonTimeKey(record), 80) || `第${Number(record?.letiNumber) || 0}节`
  const mdDir = join(notesDir, courseDir, 'md')
  const fullDir = join(notesDir, courseDir, '详细版')
  const briefDir = join(notesDir, courseDir, '精简版')
  return {
    courseDir,
    timeKey,
    mdDir,
    fullDir,
    briefDir,
    fullMd: join(mdDir, `${timeKey}-详细版.md`),
    fullDocx: join(fullDir, `${timeKey}-详细版.docx`),
    fullHtml: join(fullDir, `${timeKey}-详细版.html`),
    briefMd: join(mdDir, `${timeKey}-精简版.md`),
    briefDocx: join(briefDir, `${timeKey}-精简版.docx`),
    briefHtml: join(briefDir, `${timeKey}-精简版.html`),
  }
}

const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/

function idOf(courseId) {
  const id = String(courseId ?? '').trim()
  if (id && !ID_PATTERN.test(id)) throw new Error('记录 id 格式不合法')
  return id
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

function previewOf(record) {
  for (const source of [record?.summary, record?.conciseSummary]) {
    const summary = String(source || '')
    if (!summary) continue
    const lines = summary.replace(/\r/g, '').split('\n')
    for (let i = 0; i < lines.length; i++) {
      if (!/^##\s+/.test(lines[i]) || !/一句话主题|主题|导读|概述|先记这一句/.test(lines[i])) continue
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
  return stripPreviewMarkdown(record?.summaryHead || record?.summary || record?.conciseSummary).slice(0, 180)
}

function resolveNoteFile(notesDir, record) {
  const paths = notePaths(notesDir, record)
  if (existsSync(paths.fullMd)) return paths.fullMd
  if (existsSync(paths.briefMd)) return paths.briefMd
  const original = String(record?.filePath || '')
  if (!original) return ''
  if (existsSync(original)) return original
  const courseDir = tidy(record?.courseName || '未命名课程', 60) || '未命名课程'
  const base = basename(original)
  for (const sub of ['详细版', '精简版', 'md']) {
    const candidate = join(notesDir, courseDir, sub, base)
    if (existsSync(candidate)) return candidate
  }
  return original
}

function docxAstFor(record, summary = record.summary) {
  const blocks = parseMarkdown(summary ?? '')
  const grouped = groupNote(blocks)
  return {
    record: {
      id: record.id,
      title: record.title,
      courseName: record.courseName,
      teacher: record.teacher,
      beginText: record.beginText,
      room: record.room,
      letiNumber: record.letiNumber,
      filePath: record.filePath,
      chars: record.chars,
    },
    cover: grouped.cover,
    sections: grouped.sections.map((section, index) => ({
      ...section,
      tone: toneForTitle(section.title, index),
      number: String(index + 1).padStart(2, '0'),
    })),
  }
}

export function apply(ctx, config = {}) {
  const log = ctx.logger ?? console
  const dataDir = String(config.dataDir || process.env.ZCMU_VOD_DATA_DIR || join(DSH_HOME, 'zcmu-vod-summary'))
  const notesDir = String(config.notesDir || join(dataDir, 'notes'))
  const tokenFile = String(config.tokenFile || join(dataDir, 'token.txt'))
  const transcriptionFile = join(dataDir, 'transcription.json')
  const hfHome = String(config.hfHome || process.env.HF_HOME || join(homedir(), '.cache', 'huggingface'))
  const whisperModel = String(config.whisperModel || 'small')
  const pythonPath = String(config.pythonPath || '')
  const frameInterval = Math.max(10, Number(config.frameInterval) || 60)
  const maxChars = Math.max(4_000, Number(config.maxChars) || 24_000)
  const framesEnabled = config.framesEnabled !== false
  const transcribeScript = fileURLToPath(new URL('./transcribe.py', import.meta.url))
  const framesScript = fileURLToPath(new URL('./frames.py', import.meta.url))
  const docxScript = fileURLToPath(new URL('./docx_export.py', import.meta.url))
  const packScript = fileURLToPath(new URL('./pack_archive.py', import.meta.url))

  const store = new Store(join(dataDir, 'library.json'), { log })
  const accountStore = new AccountStore({ file: join(dataDir, 'accounts.json'), mirrorFile: tokenFile, log })
  const transcriptDir = join(dataDir, 'transcripts')
  const slidesDir = join(dataDir, 'slides')
  const workRoot = join(dataDir, 'work')

  // --------------------------------------------------- 多账号登录态 ---
  async function getToken() {
    if (config.token) return String(config.token).trim()
    if (process.env.ZCMU_JWT_TOKEN) return String(process.env.ZCMU_JWT_TOKEN).trim()
    return accountStore.activeToken()
  }

  async function saveToken(token, options = {}) {
    return accountStore.saveToken({ token, accountId: options.accountId, createNew: options.createNew === true })
  }

  async function hasToken() {
    return Boolean(await getToken())
  }

  async function accountSnapshot() {
    await accountStore.ensureLoaded()
    return accountStore.snapshot()
  }

  function rejectAccountChangeDuringJob() {
    if (!autoSummary.getState().active) return
    const error = new Error('自动总结任务进行中，暂不能切换或新增账号；请等任务完成或取消后再切换')
    error.status = 409
    throw error
  }

  // 内置浏览器登录：面板领一次性 nonce → 云课堂页面把 token POST 回插件路由（带 CORS）
  const LOGIN_ORIGIN = 'https://live.zcmu.edu.cn'
  let loginChallenge = { nonce: '', expiresAt: 0 }
  function issueLoginNonce() {
    loginChallenge = { nonce: randomBytes(18).toString('hex'), expiresAt: Date.now() + 15 * 60 * 1000 }
    return loginChallenge
  }
  function checkLoginNonce(value) {
    return Boolean(
      value &&
        loginChallenge.nonce &&
        Date.now() <= loginChallenge.expiresAt &&
        String(value) === loginChallenge.nonce,
    )
  }
  function clearLoginNonce() {
    loginChallenge = { nonce: '', expiresAt: 0 }
  }

  // ------------------------------------------------------ 转写引擎配置 ---
  async function loadTranscriptionConfig() {
    let raw = {}
    try {
      raw = JSON.parse(await readFile(transcriptionFile, 'utf8')) || {}
    } catch {
      raw = {}
    }
    const provider = TRANSCRIPTION_PROVIDERS.some((item) => item.id === raw.provider) ? raw.provider : 'local'
    const providers = {}
    for (const item of TRANSCRIPTION_PROVIDERS) {
      const saved = raw.providers && typeof raw.providers[item.id] === 'object' ? raw.providers[item.id] : {}
      providers[item.id] = resolveProviderSettings(item.id, saved)
    }
    return { provider, providers }
  }

  async function saveTranscriptionConfig(cfg) {
    await mkdir(dataDir, { recursive: true })
    await writeFile(transcriptionFile, JSON.stringify(cfg, null, 2), { encoding: 'utf8', mode: 0o600 })
  }

  function transcriptionConfigView(cfg) {
    const activeProvider = getTranscriptionProvider(cfg.provider)
    return {
      active: cfg.provider,
      activeLabel: activeProvider?.label ?? cfg.provider,
      providers: TRANSCRIPTION_PROVIDERS.map((item) => {
        const settings = cfg.providers[item.id] ?? {}
        return {
          id: item.id,
          label: item.label,
          description: item.description ?? '',
          ready: item.id === 'local' ? true : isProviderConfigured(item.id, settings),
          fields: item.fields.map((field) => ({
            key: field.key,
            label: field.label,
            secret: Boolean(field.secret),
            required: Boolean(field.required),
            placeholder: field.placeholder ?? '',
            hint: field.hint ?? '',
            saved: Boolean(String(settings[field.key] ?? '').trim()),
            value: field.secret ? '' : String(settings[field.key] ?? ''),
          })),
        }
      }),
    }
  }

  async function buildHealth(force = false) {
    const probe = await getProbe(force)
    const token = await hasToken()
    await store.ensureLoaded()
    const cfg = await loadTranscriptionConfig()
    const providerId = cfg.provider
    const settings = cfg.providers[providerId] ?? {}
    const provider = getTranscriptionProvider(providerId)
    const engineReady = providerId === 'local' ? Boolean(probe.ready) : isProviderConfigured(providerId, settings)
    const transcription = {
      provider: providerId,
      label: provider?.label ?? providerId,
      ready: Boolean(engineReady),
    }
    const hints = []
    if (providerId === 'local') {
      if (!probe.ffmpeg?.ok) hints.push('缺少 ffmpeg')
      if (!probe.python?.ok) hints.push(`Python/faster-whisper 不可用：${probe.python?.detail || '请设置 pythonPath'}`)
      if (!probe.hasModel) hints.push(`模型 ${probe.model} 未在 ${probe.hfHome} 找到（首次转写会下载；或配置 hfHome）`)
    } else if (!engineReady) {
      hints.push(`云端转写（${transcription.label}）未配置完整，请在面板的「转写方式」里填写 Key 并保存`)
    }
    if (!token) hints.push('还没有云课堂登录态，请点面板的「在浏览器中登录」')
    return {
      probe,
      token,
      cfg,
      providerId,
      settings,
      transcription,
      ready: Boolean(token && engineReady),
      hint: hints.join('；'),
    }
  }

  // ----------------------------------------------------------- 环境探针 ---
  let probeCache = { at: 0, value: null, pending: null }
  function getProbe(force = false) {
    if (!force && probeCache.value && Date.now() - probeCache.at < 60_000) return probeCache.value
    if (probeCache.pending) return probeCache.pending
    probeCache.pending = Promise.resolve()
      .then(() => probeEnvironment({ pythonPath, hfHome, whisperModel, dataDir }))
      .then((value) => {
        probeCache = { at: Date.now(), value, pending: null }
        return value
      })
      .catch((error) => {
        probeCache.pending = null
        throw error
      })
    return probeCache.pending
  }

  // ---------------------------------------------------------- 文件存储 ---
  async function atomicWrite(file, text) {
    await mkdir(dirname(file), { recursive: true })
    const tmp = `${file}.${process.pid}.${Date.now()}.tmp`
    await writeFile(tmp, text, 'utf8')
    await rename(tmp, file)
  }

  async function writeTranscript(id, payload) {
    await atomicWrite(join(transcriptDir, `${id}.json`), JSON.stringify(payload))
  }

  async function readTranscript(id) {
    try {
      return JSON.parse(await readFile(join(transcriptDir, `${id}.json`), 'utf8'))
    } catch {
      return null
    }
  }

  async function writeSlides(id, text) {
    await mkdir(slidesDir, { recursive: true })
    await writeFile(join(slidesDir, `${id}.txt`), text, 'utf8')
  }

  async function cleanupLesson(id) {
    await rm(join(transcriptDir, `${id}.json`), { force: true }).catch(() => {})
    await rm(join(slidesDir, `${id}.txt`), { force: true }).catch(() => {})
    await rm(join(workRoot, id), { recursive: true, force: true }).catch(() => {})
  }

  // ----------------------------------------------------------- 记录格式 ---
  function recordView(record, { full = false } = {}) {
    const summary = String(record.summary ?? '')
    const conciseSummary = String(record.conciseSummary ?? '')
    const view = {
      id: record.id,
      courseId: record.courseId ?? record.id,
      teclId: record.teclId ?? '',
      courseName: record.courseName ?? '',
      teacher: record.teacher ?? '',
      beginText: record.beginText ?? '',
      room: record.room ?? '',
      letiNumber: Number(record.letiNumber) || 0,
      title: record.title ?? '',
      status: record.status ?? '',
      statusText: STATUS_TEXT[record.status] ?? record.status ?? '',
      stage: record.stage ?? '',
      source: record.source ?? '',
      sourceText: sourceTextOf(record),
      provider: record.provider ?? '',
      chars: Number(record.chars) || 0,
      segments: Number(record.segments) || 0,
      slidesCount: Number(record.slidesCount) || 0,
      hasSummary: Boolean(summary.trim()),
      hasConcise: Boolean(conciseSummary.trim()),
      summaryPreview: previewOf(record),
      cardBrief: normalizeCardBrief(record.cardBrief) || extractCardBrief({ summary, conciseSummary }),
      summaryHead: String(summary || conciseSummary || '').replace(/\s+/g, ' ').slice(0, 140),
      error: humanizeError(record.error ?? ''),
      sessionId: record.sessionId ?? '',
      filePath: resolveNoteFile(notesDir, record),
      createdAt: record.createdAt ?? '',
      updatedAt: record.updatedAt ?? '',
    }
    if (!full) return view
    return {
      ...view,
      summary,
      conciseSummary,
      takeaways: Array.isArray(record.takeaways) ? record.takeaways : [],
    }
  }

  function packet(record, segments, slidesText, { note = '' } = {}) {
    const formatted = formatTranscript(segments, { maxChars })
    const header = [
      `# ${record.courseName || '云课堂'} · ${record.beginText || ''}（第${record.letiNumber ?? ''}节）`,
      [
        record.teacher ? `主讲 ${record.teacher}` : '',
        record.room ? `教室 ${record.room}` : '',
        record.source ? `文稿来源 ${sourceTextOf(record)}` : '',
      ]
        .filter(Boolean)
        .join(' · '),
      `记录 id: ${record.id}`,
    ]
      .filter(Boolean)
      .join('\n')

    const parts = [header, '', `## 转录稿（全文 ${formatted.total} 字）`, formatted.text || '（没有转录稿）']
    if (formatted.truncated) {
      parts.push(
        '',
        `> 转录稿太长，只给了前 ${formatted.text.length} 字；继续读请调用 zcmu_vod_transcript({ id: "${record.id}", offset: ${formatted.nextOffset} })。`,
      )
    }
    parts.push('', '## 课件 OCR 切片')
    if (slidesText) parts.push(slidesText)
    else if (record.slidesDir) {
      parts.push(
        `（本堂课没有平台 AI PPT 切片；课件抽帧总览图在 ${record.slidesDir}，如可看图可自行查看 sheet-*.jpg；也可以只依据转录稿总结，并注明课件未识别。）`,
      )
    } else parts.push('（无课件文字，且没有抽到课件图）')

    parts.push('', '---')
    if (record.summary || record.conciseSummary) {
      parts.push(
        `这条记录之前已有笔记，可直接转述给用户；若要重新准备，请调用 zcmu_vod_prepare({ courseId: "${record.id}", force: true })。`,
      )
    } else {
      parts.push(
        `下一步：按用户/面板要求的版本写总结，必须覆盖整堂课。详细版按「单堂课复习笔记」结构（一句话主题、本节学习目标、教学流程用 [mm:ss] 时间点、核心知识点/公式/步骤、课上例题与答案、易错点、老师反复强调/考试提示、3–6 道自测题与简要答案、数据来源与不确定项）；精简版按「分级精简版」格式（先记这一句 + ★★★非常重要/★★重点/★一般/○了解，每条附依据时间点）。只写本堂课实际出现的内容。写完后调用 zcmu_vod_save({ id: "${record.id}", summary: "<详细版Markdown>", conciseSummary: "<精简版Markdown>", takeaways: ["..."] }) 保存对应版本（只生成其中一种时只传对应字段）。`,
      )
    }
    return {
      id: record.id,
      courseId: record.courseId ?? record.id,
      title: record.title ?? '',
      courseName: record.courseName ?? '',
      teacher: record.teacher ?? '',
      begin: record.beginText ?? '',
      room: record.room ?? '',
      letiNumber: Number(record.letiNumber) || 0,
      source: record.source ?? '',
      sourceText: sourceTextOf(record),
      provider: record.provider ?? '',
      chars: Number(record.chars) || 0,
      segments: Array.isArray(segments) ? segments.length : 0,
      slidesCount: Number(record.slidesCount) || 0,
      slidesDir: record.slidesDir ?? '',
      truncated: formatted.truncated,
      existing: Boolean(record.summary || record.conciseSummary),
      note,
      text: parts.join('\n'),
    }
  }

  // ----------------------------------------------------------- 准备课堂 ---
  const inflight = new Map()
  const prepareAudit = new Map()

  async function prepareLesson({ courseId, force = false, fast = false, sessionId = '', signal }) {
    const id = idOf(courseId)
    if (!id) throw new Error('courseId 不能为空')
    await store.ensureLoaded()

    if (!force) {
      const existing = store.get(id)
      if (existing) {
        const stored = await readTranscript(id)
        if ((existing.summary || existing.conciseSummary) && existing.status === 'summarized' && stored) {
          prepareAudit.set(id, { fresh: false, reused: true, source: existing.source ?? '', asr: null })
          return packet(existing, stored.segments ?? [], existing.slidesText ?? '', {
            note: '已有笔记，直接回放；要重新准备请传 force=true',
          })
        }
        if (existing.status === 'transcribed' && stored) {
          prepareAudit.set(id, { fresh: false, reused: true, source: existing.source ?? '', asr: null })
          return packet(existing, stored.segments ?? [], existing.slidesText ?? '', {
            note: '复用了已准备好的课堂材料（尚未写总结）；请直接写总结并调用 zcmu_vod_save',
          })
        }
      }
    }

    if (inflight.has(id)) return inflight.get(id)

    const task = (async () => {
      const token = await getToken()
      if (!token) throw new Error('还没有配置云课堂登录 token：先在「课堂总结」面板保存 token，或设置环境变量 ZCMU_JWT_TOKEN。')

      let record = store.get(id)
      const seed = record
        ? { id }
        : { id, status: 'working', stage: 'meta', courseId: id }
      await store.upsert({
        ...seed,
        sessionId: sessionId || record?.sessionId || undefined,
      })

      try {
        const raw = await fetchLessonRaw(id, token, { signal })
        const meta = lessonMetaFromRaw(raw)
        const beginText = cnTime(meta.beginMs)
        const titleBase = `${meta.courseName || '云课堂'} · ${beginText}`
        record = await store.upsert({
          id,
          courseId: id,
          teclId: meta.teclId,
          courseName: meta.courseName,
          teacher: meta.teacher,
          beginMs: meta.beginMs,
          beginText,
          room: meta.room,
          letiNumber: meta.letiNumber,
          title: record?.title || titleBase,
          status: 'working',
          stage: 'parse',
          sessionId: sessionId || record?.sessionId || undefined,
          error: '',
        })

        const subEntries = raw.subtitles?.data?.courseTransferEsDtoList ?? []
        const subSegments = subtitleSegments(subEntries)
        const pptDocs = raw.ppt?.data?.docList ?? []
        const slides = slidesFromPpt(pptDocs)
        const view = pickView(raw.urls?.data)
        const videoUrl = view?.url || ''
        const probe = await getProbe()
        const transcriptionCfg = await loadTranscriptionConfig()
        const engineId = transcriptionCfg.provider
        const engineSettings = transcriptionCfg.providers[engineId] ?? {}

        let segments = []
        let source = 'none'
        let framesNote = ''
        let cloudUsage = null

        if (subSegments.length > 0) {
          segments = subSegments
          source = 'subtitle'
        } else if (fast) {
          source = 'none'
        } else {
          if (!videoUrl) throw new Error('没有可用的视频地址（这节课可能没有生成录播）')
          if (engineId === 'local') {
            if (!probe.python.ok) {
              throw new Error('找不到装有 faster_whisper 的 Python。请在插件配置里设置 pythonPath，或在「课堂总结」面板把转写方式改为云端厂商。')
            }
            await store.upsert({ id, status: 'working', stage: 'transcribe' })
            const asrDir = join(workRoot, id, 'asr')
            const transcribeTask = runTranscribe({
              scriptPath: transcribeScript,
              pythonPath: probe.python.path,
              input: videoUrl,
              outDir: asrDir,
              model: whisperModel,
              device: String(config.device || 'auto'),
              hfHome,
              signal,
              timeoutMs: Number(config.transcribeTimeoutSec || 2100) * 1000,
            })
            const frameTask =
              framesEnabled && slides.count === 0
                ? runFrames({
                    scriptPath: framesScript,
                    pythonPath: probe.python.path,
                    input: videoUrl,
                    outDir: join(workRoot, id, 'frames'),
                    interval: frameInterval,
                    signal,
                    timeoutMs: Number(config.framesTimeoutSec || 1200) * 1000,
                  })
                : Promise.resolve('')
            const [asrResult, frameResult] = await Promise.allSettled([transcribeTask, frameTask])
            if (asrResult.status === 'rejected') throw asrResult.reason
            segments = asrResult.value
            source = 'asr'
            if (frameResult.status === 'fulfilled') framesNote = frameResult.value
            else log.warn?.('zcmu-vod-summary: 抽帧失败（不影响转写）: ' + String(frameResult.reason?.message ?? frameResult.reason))
          } else {
            if (!isProviderConfigured(engineId, engineSettings)) {
              throw new Error(
                `云端转写（${getTranscriptionProvider(engineId)?.label ?? engineId}）未配置完整：请在「课堂总结」面板的「转写方式」里填写 Key 并保存。`,
              )
            }
            await store.upsert({ id, status: 'working', stage: 'cloud' })
            const cloudResult = await transcribeCloud({
              providerId: engineId,
              settings: engineSettings,
              videoUrl,
              signal,
              timeoutMs: Number(config.transcribeTimeoutSec || 2100) * 1000,
              onProgress: (stage) => log.info?.(`zcmu-vod-summary: 云端转写 ${engineId} ${stage}`),
            })
            segments = cloudResult.segments
            source = 'cloud'
            cloudUsage = {
              provider: engineId,
              model: cloudResult.model,
              durationSec: Number(cloudResult.durationSec) || 0,
              durationSource: cloudResult.durationSource || 'segments',
            }
          }
        }

        if (framesEnabled && slides.count === 0 && source !== 'asr' && videoUrl && probe.python.ok) {
          const frameTask = runFrames({
            scriptPath: framesScript,
            pythonPath: probe.python.path,
            input: videoUrl,
            outDir: join(workRoot, id, 'frames'),
            interval: frameInterval,
            signal,
            timeoutMs: Number(config.framesTimeoutSec || 1200) * 1000,
          })
          try {
            framesNote = await frameTask
          } catch (error) {
            log.warn?.('zcmu-vod-summary: 抽帧失败: ' + String(error?.message ?? error))
          }
        }

        const chars = segments.reduce((sum, seg) => sum + String(seg.text ?? '').length, 0)
        if (!fast && chars === 0) throw new Error('准备课堂材料后没有拿到任何文字（没有字幕，语音转写也为空）。')
        await writeTranscript(id, { source, lang: 'zh', segments, provider: source === 'cloud' ? engineId : '' })
        if (slides.text) await writeSlides(id, slides.text)
        const framesDir = join(workRoot, id, 'frames')
        const hasFrames = existsSync(framesDir) && framesNote !== ''

        record = await store.upsert({
          id,
          status: 'transcribed',
          stage: '',
          source,
          provider: source === 'cloud' ? engineId : '',
          chars,
          segments: segments.length,
          slidesCount: slides.count,
          slidesText: slides.text,
          slidesDir: hasFrames ? framesDir : '',
          asrUsage: cloudUsage || undefined,
          error: '',
          errorDetail: '',
        })
        prepareAudit.set(id, { fresh: true, reused: false, source, asr: cloudUsage })
        return packet(record, segments, slides.text, { note: fast ? 'fast 模式：没有做语音转写，仅用课件材料' : '' })
      } catch (error) {
        const raw = String(error?.message ?? error)
        const friendly = humanizeError(raw)
        const detail = error?.rawDetail || extractTechnicalDetail(raw)
        if (id) {
          await store
            .upsert({ id, status: 'failed', stage: '', error: friendly, ...(detail ? { errorDetail: detail } : {}) })
            .catch(() => {})
        }
        if (friendly === raw) throw error
        const wrapped = new Error(friendly, { cause: error })
        wrapped.name = error?.name === 'AbortError' ? 'AbortError' : error?.name || 'Error'
        if (error?.code) wrapped.code = error.code
        wrapped.rawDetail = detail
        throw wrapped
      }
    })()

    inflight.set(id, task)
    try {
      return await task
    } finally {
      inflight.delete(id)
    }
  }

  // ------------------------------------------------------------- 工具 ---
  function textResult(text) {
    return [{ type: 'text', text }]
  }

  ctx.tools.register(
    defineTool({
      name: 'zcmu_vod_health',
      description:
        '检查「课堂总结」插件是否就绪：当前转写方式（本地 faster-whisper 或云端厂商）、所需环境/Key、云课堂登录态。准备课堂前可先查一次。',
      parameters: {},
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            ok: { type: 'boolean', required: true },
            ready: { type: 'boolean', required: true },
            backend: { type: 'string', required: true },
            model: { type: 'string', required: true },
            transcription: {
              type: 'object',
              required: true,
              additionalProperties: false,
              properties: {
                provider: { type: 'string', required: true },
                label: { type: 'string', required: true },
                ready: { type: 'boolean', required: true },
              },
            },
            hasToken: { type: 'boolean', required: true },
            dataDir: { type: 'string', required: true },
            notesDir: { type: 'string', required: true },
            hint: { type: 'string', required: true },
          },
        },
        render: (_a, v) =>
          textResult(
            `环境：${v.ready ? '就绪' : '未就绪'} · 转写方式 ${v.transcription.label}${v.transcription.ready ? '' : '（未配置）'} · token ${v.hasToken ? '已配置' : '未配置'}${v.hint ? `\n${v.hint}` : ''}`,
          ),
      },
      async execute() {
        const health = await buildHealth(true)
        return {
          ok: true,
          ready: health.ready,
          backend: health.probe.backend,
          model: health.probe.model,
          transcription: health.transcription,
          hasToken: health.token,
          dataDir,
          notesDir,
          hint: health.hint,
        }
      },
    }),
  )

  ctx.tools.register(
    defineTool({
      name: 'zcmu_vod_courses',
      description: '列出浙江中医药大学云课堂「点播」里的课程（需要已配置登录 token）。返回 teclId、课程名、教师等，用来让用户选择课程。',
      parameters: {},
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            courses: {
              type: 'array',
              required: true,
              items: {
                type: 'object',
                additionalProperties: false,
                properties: {
                  teclId: { type: 'integer', required: true },
                  name: { type: 'string', required: true },
                  teachers: { type: 'string', required: true },
                  yearTerm: { type: 'string', required: true },
                },
              },
            },
          },
        },
        render: (_a, v) => textResult(v.courses.map((c) => `- ${c.name}（${c.teachers || '未知教师'}）teclId=${c.teclId}`).join('\n') || '没有点播课程'),
      },
      async execute() {
        const token = await getToken()
        const courses = await listCourses(token)
        return {
          courses: courses.map((c) => ({
            teclId: Number(c.teclId) || 0,
            name: c.name || '',
            teachers: c.teachers || '',
            yearTerm: c.yearTerm || '',
          })),
        }
      },
    }),
  )

  ctx.tools.register(
    defineTool({
      name: 'zcmu_vod_lessons',
      description: '列出某门云课堂点播课程的节次（日期、节次、教室、是否有 AI PPT 切片、courseId）。注意「节次」就是平台的一次课记录；总结时用 courseId 调用 zcmu_vod_prepare。',
      parameters: {
        teclId: { type: 'string', required: true, description: '课程 teclId（从 zcmu_vod_courses 得到）' },
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            lessons: {
              type: 'array',
              required: true,
              items: {
                type: 'object',
                additionalProperties: false,
                properties: {
                  courseId: { type: 'string', required: true },
                  begin: { type: 'string', required: true },
                  end: { type: 'string', required: true },
                  leti: { type: 'integer', required: true },
                  room: { type: 'string', required: true },
                  hasPpt: { type: 'boolean', required: true },
                  courseName: { type: 'string', required: true },
                },
              },
            },
          },
        },
        render: (_a, v) =>
          textResult(
            v.lessons.map((x) => `- ${x.begin}（第${x.leti}节）${x.room} · courseId=${x.courseId}${x.hasPpt ? ' · 有PPT切片' : ''}`).join('\n') || '这节课没有节次',
          ),
      },
      async execute(args) {
        const token = await getToken()
        const lessons = await listLessons(String(args.teclId ?? ''), token)
        return {
          lessons: lessons.map((l) => ({
            courseId: String(l.courseId),
            begin: l.begin || '',
            end: l.end || '',
            leti: Number(l.leti) || 0,
            room: l.room || '',
            hasPpt: Boolean(l.hasPpt),
            courseName: l.courseName || '',
          })),
        }
      },
    }),
  )

  ctx.tools.register(
    defineTool({
      name: 'zcmu_vod_prepare',
      description:
        '准备一堂云课堂点播课的材料：取元数据 → 有平台字幕就用字幕，没有就按面板里设置的转写方式处理（本地 faster-whisper，或阿里云百炼/腾讯云等云端厂商）→ 有 AI PPT 切片就用，没有就抽帧留图 → 在「课堂总结」面板建/更新一条记录，返回带 [mm:ss] 的转录稿与课件文字。' +
        '拿到材料后请写完整的中文单堂课复习笔记，再调用 zcmu_vod_save 存回同一条记录。同一 courseId 再次调用会复用已存材料（除非 force=true）。',
      parameters: {
        courseId: { type: 'string', required: true, description: '节次的 courseId（从 zcmu_vod_lessons 得到，或面板选课得到）' },
        force: { type: 'boolean', description: '已准备过也重新取/重新转写（默认 false 复用）' },
        fast: { type: 'boolean', description: '快速模式：跳过语音转写，只用平台字幕/课件（无字幕的课会没有正文）' },
      },
      timeoutMs: 40 * 60 * 1000,
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            id: { type: 'string', required: true },
            courseId: { type: 'string', required: true },
            title: { type: 'string', required: true },
            courseName: { type: 'string', required: true },
            teacher: { type: 'string', required: true },
            begin: { type: 'string', required: true },
            room: { type: 'string', required: true },
            letiNumber: { type: 'integer', required: true },
            source: { type: 'string', required: true },
            sourceText: { type: 'string', required: true },
            provider: { type: 'string', required: true },
            chars: { type: 'integer', required: true },
            segments: { type: 'integer', required: true },
            slidesCount: { type: 'integer', required: true },
            slidesDir: { type: 'string', required: true },
            truncated: { type: 'boolean', required: true },
            existing: { type: 'boolean', required: true },
            note: { type: 'string', required: true },
            text: { type: 'string', required: true },
          },
        },
        render: (_a, v) => textResult(v.text),
      },
      async execute(args, exec) {
        const sessionId = exec?.agent?.session?.id ?? ''
        const result = await prepareLesson({
          courseId: String(args.courseId ?? ''),
          force: args.force === true,
          fast: args.fast === true,
          sessionId,
          signal: exec?.signal,
        })
        return result
      },
    }),
  )

  async function writeNoteArtifacts(record, variant, summary) {
    const paths = notePaths(notesDir, record)
    const htmlTarget = variant === 'brief' ? paths.briefHtml : paths.fullHtml
    await mkdir(dirname(htmlTarget), { recursive: true })
    await atomicWrite(htmlTarget, renderStandaloneHtml(summary, record))
    const target = variant === 'brief' ? paths.briefDocx : paths.fullDocx
    const workDir = join(workRoot, record.id)
    await mkdir(workDir, { recursive: true })
    const inputFile = join(workDir, `docx-auto-${variant}-${randomBytes(4).toString('hex')}.json`)
    await writeFile(inputFile, JSON.stringify(docxAstFor(record, summary)), 'utf8')
    await mkdir(dirname(target), { recursive: true })
    const probe = await Promise.resolve(getProbe()).catch(() => null)
    const python = pythonPath || probe?.python?.path || 'python'
    const result = await spawnCapture(python, [docxScript, inputFile, target], { timeoutMs: 120000 })
    if (result.code !== 0) {
      const detail = String(result.stderr || result.stdout || '').trim().slice(-500)
      throw new Error(detail || `Python 退出码 ${result.code}`)
    }
    return { html: htmlTarget, docx: target }
  }

  async function saveNote(args) {
    const id = idOf(args.id)
    await store.ensureLoaded()
    const existing = store.get(id)
    if (!existing) throw new Error(`没有这条记录：${id}（先调用 zcmu_vod_prepare 拿 id）`)
    const summary = String(args.summary ?? '').trim()
    const conciseSummary = String(args.conciseSummary ?? '').trim()
    if (!summary && !conciseSummary) throw new Error('summary 和 conciseSummary 至少提供一个')
    if (summary && summary.length < 20) throw new Error('详细版 summary 太短了，至少写 20 个字')
    if (conciseSummary && conciseSummary.length < 20) throw new Error('精简版 conciseSummary 太短了，至少写 20 个字')
    const takeaways = Array.isArray(args.takeaways)
      ? args.takeaways.map((x) => String(x).trim()).filter(Boolean).slice(0, 12)
      : existing.takeaways ?? []
    const title = String(args.title ?? '').trim() || existing.title || `${existing.courseName || '云课堂'} ${existing.beginText || ''}`

    const paths = notePaths(notesDir, existing)
    const existingPath = resolveNoteFile(notesDir, existing)
    const fullPath = paths.fullMd
    const concisePath = paths.briefMd
    const patch = { id, title, status: 'summarized', stage: '', error: '' }

    if (summary) {
      const content = summary.startsWith('#') ? summary : `# ${title}\n\n${summary}`
      await atomicWrite(fullPath, content + '\n')
      patch.summary = summary
      patch.takeaways = takeaways
      patch.filePath = fullPath
    }
    if (conciseSummary) {
      const content = conciseSummary.startsWith('#') ? conciseSummary : `# ${title}（精简版）\n\n${conciseSummary}`
      await atomicWrite(concisePath, content + '\n')
      patch.conciseSummary = conciseSummary
      if (!summary && !existingPath) patch.filePath = concisePath
    }
    // 只更新其中一版时，用刚写入的正文生成卡片小结，避免新旧内容混用。
    patch.cardBrief = extractCardBrief({
      summary: summary || existing.summary || '',
      conciseSummary: conciseSummary || (summary ? '' : existing.conciseSummary || ''),
    })

    // 先落库让面板可立即访问；Word/HTML 导出稍后完成，不阻塞逐节可见。
    const record = await store.upsert(patch)
    const artifactErrors = []
    if (summary) {
      try {
        await writeNoteArtifacts(record, 'full', summary)
      } catch (error) {
        artifactErrors.push(`详细版 Word/HTML：${String(error?.message ?? error)}`)
      }
    }
    if (conciseSummary) {
      try {
        await writeNoteArtifacts(record, 'brief', conciseSummary)
      } catch (error) {
        artifactErrors.push(`精简版 Word/HTML：${String(error?.message ?? error)}`)
      }
    }
    if (artifactErrors.length) {
      log.warn?.(`zcmu-vod-summary: 笔记已保存，但导出文件生成失败：${artifactErrors.join('；')}`)
    }
    return {
      ok: true,
      id,
      title: record.title ?? '',
      status: record.status,
      filePath: resolveNoteFile(notesDir, record) || (summary ? fullPath : concisePath),
      summaryChars: summary ? summary.length : Number(existing.summary?.length) || 0,
      conciseChars: conciseSummary ? conciseSummary.length : Number(existing.conciseSummary?.length) || 0,
      artifactErrors,
    }
  }

  const summaryJobs = new SummaryJobStore(join(dataDir, 'summary-jobs.json'), { log })
  const autoSummary = new AutoSummaryRunner({
    ctx,
    config,
    log,
    store,
    jobs: summaryJobs,
    prepareLesson,
    prepareAudit,
    readTranscript,
    saveNote,
  })

  async function startAutoJob(body) {
    if (autoSummary.getState().active) {
      const error = new Error('已有自动总结任务正在运行，请等待完成或先取消当前任务')
      error.status = 409
      throw error
    }
    const teclId = String(body?.teclId ?? '').trim()
    if (!teclId) {
      const error = new Error('teclId 不能为空')
      error.status = 400
      throw error
    }
    const token = await getToken()
    const lessons = await listLessons(teclId, token)
    return autoSummary.start({
      teclId,
      courseName: String(body?.courseName ?? '').trim() || lessons[0]?.courseName || '',
      lessons,
      lessonIds: Array.isArray(body?.lessonIds) ? body.lessonIds : null,
      mode: String(body?.mode ?? 'full').trim(),
      regenerate: body?.regenerate === true,
    })
  }

  ctx.tools.register(
    defineTool({
      name: 'zcmu_vod_save',
      description:
        '把写好的单堂课复习笔记存进「课堂总结」面板对应的记录，并写出 Markdown 文件。文件按课程归档：Markdown 统一写到 <课程名>/md/<日期-时间>-详细版.md 或 <日期-时间>-精简版.md，导出文件放在 <课程名>/详细版/ 或 <课程名>/精简版/。summary 是详细版（单堂课复习笔记），conciseSummary 是精简版（即分级精简版，唯一精简版本）；两者至少提供一个。只传其中一个时不会覆盖已有的另一个版本。写完总结后必须调用一次，否则面板只有材料、没有总结。',
      parameters: {
        id: { type: 'string', required: true, description: 'zcmu_vod_prepare 返回的记录 id（= courseId）' },
        summary: { type: 'string', description: '详细版 Markdown（可选；与 conciseSummary 至少提供一个）' },
        conciseSummary: { type: 'string', description: '精简版 Markdown（可选；与 summary 至少提供一个）' },
        takeaways: { type: 'array', description: '可选：3–8 条一句话要点', items: { type: 'string' } },
        title: { type: 'string', description: '可选：笔记短标题（用于列表和文件名）' },
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            ok: { type: 'boolean', required: true },
            id: { type: 'string', required: true },
            title: { type: 'string', required: true },
            status: { type: 'string', required: true },
            filePath: { type: 'string', required: true },
            summaryChars: { type: 'integer', required: true },
            conciseChars: { type: 'integer', required: true },
            artifactErrors: { type: 'array', required: true, items: { type: 'string' } },
          },
        },
        render: (_a, v) => {
          const parts = []
          if (v.summaryChars) parts.push(`详细版 ${v.summaryChars} 字`)
          if (v.conciseChars) parts.push(`精简版 ${v.conciseChars} 字`)
          const warnings = v.artifactErrors?.length ? `\n导出提示：${v.artifactErrors.join('；')}` : ''
          return textResult(`已保存：《${v.title || v.id}》${parts.join(' / ') || '0 字'} → ${v.filePath || '面板「课堂总结」'}${warnings}`)
        },
      },
      async execute(args) {
        return saveNote(args)
      },
    }),
  )

  ctx.tools.register(
    defineTool({
      name: 'zcmu_vod_list',
      description: '列出「课堂总结」面板里已有的记录（按时间倒序），可按课程/标题/摘要关键词过滤。想知道某堂课是否总结过、拿了哪些 id 时用。',
      parameters: {
        query: { type: 'string', description: '课程名/标题/摘要关键词，可空' },
        limit: { type: 'integer', description: '最多返回几条，默认 20，上限 50' },
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            total: { type: 'integer', required: true },
            items: {
              type: 'array',
              required: true,
              items: {
                type: 'object',
                additionalProperties: false,
                properties: {
                  id: { type: 'string', required: true },
                  title: { type: 'string', required: true },
                  courseName: { type: 'string', required: true },
                  beginText: { type: 'string', required: true },
                  status: { type: 'string', required: true },
                  summaryHead: { type: 'string', required: true },
                },
              },
            },
          },
        },
        render: (_a, v) =>
          textResult(
            v.items.length
              ? `${v.total} 条记录：\n` + v.items.map((x) => `- [${STATUS_TEXT[x.status] ?? x.status}] ${x.title || x.courseName} ${x.beginText} — id=${x.id}`).join('\n')
              : '还没有任何记录。',
          ),
      },
      async execute(args) {
        await store.ensureLoaded()
        const query = String(args.query ?? '').trim().toLowerCase()
        const limit = Math.min(50, Math.max(1, Number(args.limit) || 20))
        const all = store.list()
        const filtered = query
          ? all.filter((x) =>
              [x.title, x.courseName, x.teacher, x.summary, x.conciseSummary].some((s) => String(s ?? '').toLowerCase().includes(query)),
            )
          : all
        return {
          total: filtered.length,
          items: filtered.slice(0, limit).map((x) => ({
            id: x.id,
            title: x.title ?? '',
            courseName: x.courseName ?? '',
            beginText: x.beginText ?? '',
            status: x.status ?? '',
            summaryHead: String(x.summary || x.conciseSummary || '').replace(/\s+/g, ' ').slice(0, 120),
          })),
        }
      },
    }),
  )

  ctx.tools.register(
    defineTool({
      name: 'zcmu_vod_transcript',
      description: '按记录 id 读取某堂课的转录稿，可分段读。zcmu_vod_prepare 返回的文稿被截断，或要回看细节时用。',
      parameters: {
        id: { type: 'string', required: true, description: '记录 id（= courseId）' },
        offset: { type: 'integer', description: '从第几个字开始读，默认 0' },
        maxChars: { type: 'integer', description: '本次最多读多少字，默认 12000' },
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            id: { type: 'string', required: true },
            title: { type: 'string', required: true },
            total: { type: 'integer', required: true },
            offset: { type: 'integer', required: true },
            nextOffset: { type: 'integer', required: true },
            text: { type: 'string', required: true },
          },
        },
        render: (_a, v) => textResult(v.text),
      },
      async execute(args) {
        const id = idOf(args.id)
        const stored = await readTranscript(id)
        if (!stored) throw new Error(`没有 ${id} 的转录稿（先跑 zcmu_vod_prepare）`)
        const limit = Math.min(maxChars, Math.max(1000, Number(args.maxChars) || 12000))
        const formatted = formatTranscript(stored.segments ?? [], { maxChars: limit, offset: Number(args.offset) || 0 })
        return {
          id,
          title: store.get(id)?.title ?? '',
          total: formatted.total,
          offset: formatted.offset,
          nextOffset: formatted.nextOffset,
          text: formatted.text,
        }
      },
    }),
  )

  ctx.tools.register(
    defineTool({
      name: 'zcmu_vod_set_token',
      description:
        '保存云课堂登录 token。面板登录会后台启动任务：agent 先打开浙江中医药大学 CAS 统一身份认证页面（支持手机验证码登录），用户完成登录后再进入旧版云课堂取得登录 token 并调用本工具。传入面板指定的 accountId 可更新该已保存账号，createNew=true 则新增账号并设为当前；不要把 token 显示或复述给用户。',
      parameters: {
        token: { type: 'string', required: true, description: '从云课堂登录态取出的 token：CAS 登录后进入旧版云课堂，优先解析 sessionStorage 的 jy-mobile-resourcemanage-ui_UserState；兼容新版 STORAGE_KEY_TOKEN' },
        accountId: { type: 'string', description: '可选：面板指定的已保存账号 id（重新登录当前账号时传入）；省略则更新当前账号' },
        createNew: { type: 'boolean', description: '可选：true 表示尝试新增一个云课堂账号并设为当前；若当前登录的还是已保存账号，则不改动任何账号并返回 ok:false，应保留浏览器等待用户切换并登录新账号' },
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            ok: { type: 'boolean', required: true },
            hint: { type: 'string', required: true },
          },
        },
        render: (_a, v) => textResult(v.hint),
      },
      async execute(args) {
        const token = String(args.token ?? '').trim()
        if (!token) throw new Error('token 不能为空')
        const createNew = args.createNew === true
        const accountId = String(args.accountId ?? '').trim()
        await accountStore.ensureLoaded()
        if (createNew) rejectAccountChangeDuringJob()
        else if (accountId && accountId !== (await accountSnapshot()).activeId) rejectAccountChangeDuringJob()
        await fetchCoursesRaw(token)
        const saved = await saveToken(token, { accountId, createNew })
        if (createNew && saved.mode === 'existing') {
          // 添加账号时遇到旧账号不能当作成功关闭浏览器；保留页面让用户自行退出旧账号、登录新的账号。
          return {
            ok: false,
            hint: `浏览器当前登录的「${saved.account?.label}」之前已经保存过，本次没有新增账号，浏览器不会关闭。不要反复提交这个旧 token；请保留页面，让用户自行退出旧账号并登录要新增的另一个账号，等出现新的登录态后再调用本工具。不要把 token 显示给用户。`,
          }
        }
        const hint =
          saved.mode === 'created'
            ? `新账号「${saved.account?.label}」已保存并设为当前账号（已保存 ${saved.accounts.accounts.length} 个登录态），面板会自动刷新。`
            : `账号「${saved.account?.label}」的登录态已更新，其他已保存账号不受影响；面板会自动刷新。`
        return { ok: true, hint: `${hint}已在浏览器中校验通过；不要把 token 显示给用户。` }
      },
    }),
  )

  // ------------------------------------------------------------- 路由 ---
  function sendJson(res, status, body, headers = {}) {
    const payload = JSON.stringify(body)
    res.writeHead(status, {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'content-length': Buffer.byteLength(payload),
      ...headers,
    })
    res.end(payload)
  }

  function readBody(req, limit = 2 * 1024 * 1024) {
    return new Promise((resolve, reject) => {
      let body = ''
      req.on('data', (chunk) => {
        body += chunk
        if (body.length > limit) {
          reject(new Error('请求体过大'))
          req.destroy()
        }
      })
      req.on('end', () => resolve(body))
      req.on('error', reject)
    })
  }

  function openLocalFolder(folder, revealFile = '') {
    try {
      const command = process.platform === 'win32' ? 'explorer.exe' : process.platform === 'darwin' ? 'open' : 'xdg-open'
      const args = process.platform === 'darwin' && revealFile ? ['-R', revealFile] : [folder]
      const child = spawn(command, args, { detached: true, stdio: 'ignore' })
      child.on('error', (error) => log.warn?.(`zcmu-vod-summary: 打开文件夹失败：${error?.message ?? error}`))
      child.unref()
      return Boolean(child.pid)
    } catch (error) {
      log.warn?.(`zcmu-vod-summary: 打开文件夹失败：${error?.message ?? error}`)
      return false
    }
  }

  const disposers = []

  disposers.push(
    ctx.webServer.register({
      kind: 'exact',
      path: '/zcmu-vod/health',
      handler: async (req, res) => {
        if (req.method !== 'GET') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
        try {
          const health = await buildHealth(false)
          await store.ensureLoaded()
          const accounts = await accountSnapshot()
          const probe = health.probe
          return sendJson(res, 200, {
            ok: true,
            ready: health.ready,
            backend: probe.backend,
            model: probe.model,
            transcription: health.transcription,
            ffmpeg: probe.ffmpeg,
            python: probe.python,
            hasModel: probe.hasModel,
            hfHome: probe.hfHome,
            token: { ok: health.token },
            accounts,
            dataDir,
            notesDir,
            counts: {
              total: store.records.length,
              summarized: store.records.filter((x) => x.status === 'summarized').length,
              working: store.records.filter((x) => x.status === 'working').length,
            },
          })
        } catch (error) {
          return sendJson(res, 500, { ok: false, error: String(error?.message ?? error) })
        }
      },
    }),
  )

  disposers.push(
    ctx.webServer.register({
      kind: 'exact',
      path: '/zcmu-vod/courses',
      handler: async (req, res) => {
        if (req.method !== 'GET') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
        try {
          const token = await getToken()
          const courses = await listCourses(token)
          return sendJson(res, 200, { ok: true, courses })
        } catch (error) {
          return sendJson(res, 400, { ok: false, error: String(error?.message ?? error) })
        }
      },
    }),
  )

  disposers.push(
    ctx.webServer.register({
      kind: 'exact',
      path: '/zcmu-vod/lessons',
      handler: async (req, res) => {
        if (req.method !== 'GET') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
        try {
          const url = new URL(req.url ?? '/zcmu-vod/lessons', 'http://localhost')
          const teclId = String(url.searchParams.get('teclId') ?? '').trim()
          if (!teclId) return sendJson(res, 400, { ok: false, error: 'teclId required' })
          const token = await getToken()
          const lessons = await listLessons(teclId, token)
          return sendJson(res, 200, { ok: true, lessons })
        } catch (error) {
          return sendJson(res, 400, { ok: false, error: String(error?.message ?? error) })
        }
      },
    }),
  )

  disposers.push(
    ctx.webServer.register({
      kind: 'exact',
      path: '/zcmu-vod/transcription-config',
      handler: async (req, res) => {
        try {
          const rawBody = req.method === 'POST' ? await readBody(req) : ''
          const cfg = await loadTranscriptionConfig()
          if (req.method === 'GET') return sendJson(res, 200, { ok: true, ...transcriptionConfigView(cfg) })
          if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
          const body = JSON.parse(rawBody || '{}')
          const providerId = String(body.provider ?? '').trim()
          const provider = getTranscriptionProvider(providerId)
          if (!provider) return sendJson(res, 400, { ok: false, error: '未知的转写厂商' })
          const incoming = body.values && typeof body.values === 'object' ? body.values : {}
          const current = cfg.providers[providerId] ?? {}
          const next = { ...current }
          for (const field of provider.fields) {
            if (!Object.prototype.hasOwnProperty.call(incoming, field.key)) continue
            const value = String(incoming[field.key] ?? '').trim()
            if (field.secret) {
              if (value) next[field.key] = value
            } else {
              next[field.key] = value || field.default || ''
            }
          }
          const updated = {
            provider: providerId,
            providers: { ...cfg.providers, [providerId]: resolveProviderSettings(providerId, next) },
          }
          await saveTranscriptionConfig(updated)
          return sendJson(res, 200, { ok: true, ...transcriptionConfigView(updated) })
        } catch (error) {
          return sendJson(res, 400, { ok: false, error: String(error?.message ?? error) })
        }
      },
    }),
  )

  disposers.push(
    ctx.webServer.register({
      kind: 'exact',
      path: '/zcmu-vod/login-nonce',
      handler: async (req, res) => {
        if (req.method !== 'GET') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
        const challenge = issueLoginNonce()
        return sendJson(res, 200, { ok: true, nonce: challenge.nonce, expiresAt: challenge.expiresAt })
      },
    }),
  )

  disposers.push(
    ctx.webServer.register({
      kind: 'exact',
      path: '/zcmu-vod/token',
      handler: async (req, res) => {
        const requestOrigin = String(req.headers?.origin ?? '')
        const cors =
          requestOrigin === LOGIN_ORIGIN
            ? {
                'access-control-allow-origin': LOGIN_ORIGIN,
                'access-control-allow-methods': 'POST, OPTIONS',
                'access-control-allow-headers': 'content-type',
                'access-control-allow-private-network': 'true',
                vary: 'Origin',
              }
            : {}
        if (req.method === 'OPTIONS') {
          res.writeHead(204, { ...cors, 'access-control-max-age': '600' })
          res.end()
          return
        }
        if (req.method === 'GET') return sendJson(res, 200, { ok: true, hasToken: await hasToken() })
        if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method not allowed' }, cors)
        try {
          const body = JSON.parse((await readBody(req)) || '{}')
          const token = String(body.token ?? '').trim()
          if (!token) return sendJson(res, 400, { ok: false, error: 'token 不能为空' }, cors)
          if (!checkLoginNonce(body.nonce)) {
            return sendJson(
              res,
              403,
              { ok: false, error: '登录请求已过期，请回到「课堂总结」面板重新点击「在浏览器中登录」' },
              cors,
            )
          }
          await accountStore.ensureLoaded()
          if (body.createNew === true) rejectAccountChangeDuringJob()
          else if (body.accountId && body.accountId !== (await accountSnapshot()).activeId) rejectAccountChangeDuringJob()
          await fetchCoursesRaw(token)
          clearLoginNonce()
          const saved = await saveToken(token, { accountId: body.accountId, createNew: body.createNew === true })
          return sendJson(res, 200, { ok: true, hasToken: true, account: saved.account, mode: saved.mode, accounts: saved.accounts }, cors)
        } catch (error) {
          return sendJson(res, 400, { ok: false, error: String(error?.message ?? error) }, cors)
        }
      },
    }),
  )

  disposers.push(
    ctx.webServer.register({
      kind: 'exact',
      path: '/zcmu-vod/accounts/active',
      handler: async (req, res) => {
        if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
        try {
          await autoSummary.initialize()
          rejectAccountChangeDuringJob()
          const body = JSON.parse((await readBody(req)) || '{}')
          const accounts = await accountStore.setActive(body.id)
          return sendJson(res, 200, { ok: true, accounts })
        } catch (error) {
          return sendJson(res, Number(error?.status) || 400, { ok: false, error: String(error?.message ?? error) })
        }
      },
    }),
  )

  disposers.push(
    ctx.webServer.register({
      kind: 'exact',
      path: '/zcmu-vod/accounts/remove',
      handler: async (req, res) => {
        if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
        try {
          await autoSummary.initialize()
          rejectAccountChangeDuringJob()
          const body = JSON.parse((await readBody(req)) || '{}')
          const result = await accountStore.remove(body.id)
          return sendJson(res, 200, { ok: true, removed: result.removed, accounts: { activeId: result.activeId, max: result.max, accounts: result.accounts } })
        } catch (error) {
          return sendJson(res, Number(error?.status) || 400, { ok: false, error: String(error?.message ?? error) })
        }
      },
    }),
  )

  disposers.push(
    ctx.webServer.register({
      kind: 'exact',
      path: '/zcmu-vod/library',
      handler: async (req, res) => {
        if (req.method !== 'GET') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
        try {
          await store.ensureLoaded()
          const url = new URL(req.url ?? '/zcmu-vod/library', 'http://localhost')
          const query = String(url.searchParams.get('q') ?? '').trim().toLowerCase()
          const all = store.list()
          const matched = query
            ? all.filter((x) =>
                [x.title, x.courseName, x.teacher, x.summary, x.conciseSummary].some((s) => String(s ?? '').toLowerCase().includes(query)),
              )
            : all
          return sendJson(res, 200, {
            ok: true,
            items: all.map((x) => recordView(x)),
            matches: query ? matched.map((x) => String(x.id)) : null,
          })
        } catch (error) {
          return sendJson(res, 500, { ok: false, error: String(error?.message ?? error) })
        }
      },
    }),
  )

  disposers.push(
    ctx.webServer.register({
      kind: 'exact',
      path: '/zcmu-vod/item',
      handler: async (req, res) => {
        const url = new URL(req.url ?? '/zcmu-vod/item', 'http://localhost')
        let id = ''
        try {
          id = idOf(url.searchParams.get('id') ?? '')
        } catch (error) {
          return sendJson(res, 400, { ok: false, error: String(error?.message ?? error) })
        }
        if (req.method === 'GET') {
          if (!id) return sendJson(res, 400, { ok: false, error: 'id required' })
          try {
            await store.ensureLoaded()
            const record = store.get(id)
            if (!record) return sendJson(res, 404, { ok: false, error: 'not found' })
            const stored = await readTranscript(id)
            const formatted = stored ? formatTranscript(stored.segments ?? [], { maxChars: 40000 }) : null
            return sendJson(res, 200, {
              ok: true,
              item: recordView(record, { full: true }),
              transcript: stored
                ? { source: stored.source ?? '', segments: (stored.segments ?? []).length, text: formatted?.text ?? '' }
                : null,
            })
          } catch (error) {
            return sendJson(res, 500, { ok: false, error: String(error?.message ?? error) })
          }
        }
        if (req.method === 'DELETE') {
          if (!id) return sendJson(res, 400, { ok: false, error: 'id required' })
          try {
            await store.ensureLoaded()
            const removed = await store.remove(id)
            if (removed) await cleanupLesson(id)
            return sendJson(res, 200, { ok: true, removed })
          } catch (error) {
            return sendJson(res, 500, { ok: false, error: String(error?.message ?? error) })
          }
        }
        if (req.method === 'POST') {
          try {
            const body = JSON.parse((await readBody(req)) || '{}')
            const target = idOf(body.id ?? id)
            if (!target) return sendJson(res, 400, { ok: false, error: 'id required' })
            await store.ensureLoaded()
            const existing = store.get(target)
            if (!existing) return sendJson(res, 404, { ok: false, error: 'not found' })
            const patch = { id: target }
            if (typeof body.summary === 'string') patch.summary = body.summary.slice(0, 300_000)
            if (typeof body.conciseSummary === 'string') patch.conciseSummary = body.conciseSummary.slice(0, 300_000)
            if (Array.isArray(body.takeaways)) patch.takeaways = body.takeaways.map((x) => String(x).slice(0, 300)).slice(0, 12)
            if (typeof body.sessionId === 'string' && body.sessionId) patch.sessionId = body.sessionId.slice(0, 100)
            if (typeof body.title === 'string' && body.title.trim()) patch.title = body.title.trim().slice(0, 120)
            const record = await store.upsert(patch)
            return sendJson(res, 200, { ok: true, item: recordView(record, { full: true }) })
          } catch (error) {
            return sendJson(res, 500, { ok: false, error: String(error?.message ?? error) })
          }
        }
        return sendJson(res, 405, { ok: false, error: 'method not allowed' })
      },
    }),
  )

  disposers.push(
    ctx.webServer.register({
      kind: 'exact',
      path: '/zcmu-vod/jobs',
      handler: async (req, res) => {
        try {
          await autoSummary.initialize()
          if (req.method === 'GET') {
            return sendJson(res, 200, { ok: true, ...autoSummary.getState() })
          }
          if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
          const body = JSON.parse((await readBody(req)) || '{}')
          const job = await startAutoJob(body)
          return sendJson(res, 202, { ok: true, job })
        } catch (error) {
          return sendJson(res, Number(error?.status) || 400, { ok: false, error: String(error?.message ?? error) })
        }
      },
    }),
  )

  disposers.push(
    ctx.webServer.register({
      kind: 'exact',
      path: '/zcmu-vod/jobs/cancel',
      handler: async (req, res) => {
        if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
        try {
          await autoSummary.initialize()
          const body = JSON.parse((await readBody(req)) || '{}')
          const cancelled = autoSummary.cancel(String(body.id ?? '') || '')
          if (!cancelled) return sendJson(res, 409, { ok: false, error: '没有正在运行的自动总结任务' })
          return sendJson(res, 200, { ok: true, ...autoSummary.getState() })
        } catch (error) {
          return sendJson(res, 400, { ok: false, error: String(error?.message ?? error) })
        }
      },
    }),
  )


  disposers.push(
    ctx.webServer.register({
      kind: 'exact',
      path: '/zcmu-vod/pack-course',
      handler: async (req, res) => {
        if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
        try {
          const body = JSON.parse((await readBody(req)) || '{}')
          const courseName = tidy(String(body.courseName ?? ''), 60)
          if (!courseName) return sendJson(res, 400, { ok: false, error: '请指定要打包的课程。' })
          const scope = String(body.scope ?? 'all')
          if (!['all', 'html', 'word'].includes(scope)) return sendJson(res, 400, { ok: false, error: '未知的打包类型。' })
          const scopeLabels = { all: '全部资料', html: 'HTML 页面', word: 'Word 文档' }
          const fileLabels = { all: '全部文件', html: 'HTML', word: 'Word' }
          const courseDir = join(notesDir, courseName)
          if (!existsSync(courseDir)) return sendJson(res, 404, { ok: false, error: `《${courseName}》还没有可打包的资料。` })
          await autoSummary.initialize()
          const activeJob = autoSummary.getState()
          if (activeJob.active && String(activeJob.job?.course?.name || '') === courseName) {
            return sendJson(res, 409, { ok: false, error: `《${courseName}》正在自动总结，请等这门课全部完成或取消后再打包，避免漏掉正在生成的笔记。` })
          }
          const packagesDir = join(courseDir, '打包文件')
          await mkdir(packagesDir, { recursive: true })
          const at = new Date()
          const pad = (value) => String(value).padStart(2, '0')
          const stamp = `${at.getFullYear()}${pad(at.getMonth() + 1)}${pad(at.getDate())}-${pad(at.getHours())}${pad(at.getMinutes())}${pad(at.getSeconds())}`
          let target = join(packagesDir, `${courseName}-${fileLabels[scope]}-${stamp}.zip`)
          if (existsSync(target)) target = join(packagesDir, `${courseName}-${fileLabels[scope]}-${stamp}-${randomBytes(2).toString('hex')}.zip`)
          const probe = await Promise.resolve(getProbe()).catch(() => null)
          const python = pythonPath || probe?.python?.path || 'python'
          const result = await spawnCapture(python, [packScript, courseDir, target, '--prefix', courseName, '--kind', scope], { timeoutMs: 5 * 60 * 1000 })
          if (result.code !== 0) {
            let detail = String(result.stderr || result.stdout || '').trim()
            try {
              const parsed = JSON.parse(detail.split(/\r?\n/).filter(Boolean).at(-1) || '{}')
              if (parsed.error) detail = parsed.error
            } catch {
              /* 保留原始错误 */
            }
            return sendJson(res, 500, { ok: false, error: `打包失败：${detail || `Python 退出码 ${result.code}`}` })
          }
          const info = JSON.parse(String(result.stdout || '').trim().split(/\r?\n/).filter(Boolean).at(-1) || '{}')
          if (!info.ok || !existsSync(target)) return sendJson(res, 500, { ok: false, error: '打包程序没有生成压缩包。' })
          const opened = openLocalFolder(packagesDir, target)
          return sendJson(res, 200, {
            ok: true,
            courseName,
            scope,
            scopeLabel: scopeLabels[scope],
            fileName: basename(target),
            filePath: target,
            folder: packagesDir,
            files: Number(info.files) || 0,
            skipped: Number(info.skipped) || 0,
            sourceBytes: Number(info.bytes) || 0,
            zipBytes: Number(info.zipBytes) || 0,
            opened,
          })
        } catch (error) {
          return sendJson(res, 500, { ok: false, error: String(error?.message ?? error) })
        }
      },
    }),
  )

  disposers.push(
    ctx.webServer.register({
      kind: 'exact',
      path: '/zcmu-vod/course-folder',
      handler: async (req, res) => {
        if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
        try {
          const body = JSON.parse((await readBody(req)) || '{}')
          const courseName = tidy(String(body.courseName ?? ''), 60)
          if (!courseName) return sendJson(res, 400, { ok: false, error: '请指定课程。' })
          const target = String(body.target ?? 'course')
          if (!['course', 'packages'].includes(target)) return sendJson(res, 400, { ok: false, error: '未知的文件夹类型。' })
          const courseDir = join(notesDir, courseName)
          if (!existsSync(courseDir)) return sendJson(res, 404, { ok: false, error: `《${courseName}》的文件夹还不存在。` })
          const folder = target === 'packages' ? join(courseDir, '打包文件') : courseDir
          if (target === 'packages') await mkdir(folder, { recursive: true })
          const opened = openLocalFolder(folder)
          return sendJson(res, 200, { ok: true, courseName, target, folder, opened })
        } catch (error) {
          return sendJson(res, 500, { ok: false, error: String(error?.message ?? error) })
        }
      },
    }),
  )

  disposers.push(
    ctx.webServer.register({
      kind: 'exact',
      path: '/zcmu-vod/export-docx',
      handler: async (req, res) => {
        if (req.method !== 'GET') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
        try {
          await store.ensureLoaded()
          const url = new URL(req.url ?? '/zcmu-vod/export-docx', 'http://localhost')
          const id = idOf(url.searchParams.get('id') ?? '')
          if (!id) return sendJson(res, 400, { ok: false, error: 'id required' })
          const variant = String(url.searchParams.get('variant') ?? 'full').trim() === 'brief' ? 'brief' : 'full'
          const record = store.get(id)
          if (!record) return sendJson(res, 404, { ok: false, error: 'not found' })
          const summary = variant === 'brief' ? record.conciseSummary ?? '' : record.summary ?? ''
          if (!summary) {
            return sendJson(res, 400, {
              ok: false,
              error: variant === 'brief' ? '这条记录还没有精简版，先生成精简版' : '这条记录还没有总结，先写复习笔记',
            })
          }
          const workDir = join(workRoot, id)
          await mkdir(workDir, { recursive: true })
          const inputFile = join(workDir, 'docx-export.json')
          await writeFile(inputFile, JSON.stringify(docxAstFor(record, summary)), 'utf8')
          const paths = notePaths(notesDir, record)
          const target = variant === 'brief' ? paths.briefDocx : paths.fullDocx
          await mkdir(dirname(target), { recursive: true })
          const probe = await Promise.resolve(getProbe()).catch(() => null)
          const python = pythonPath || probe?.python?.path || 'python'
          const result = await spawnCapture(python, [docxScript, inputFile, target], { timeoutMs: 120000 })
          if (result.code !== 0) {
            const detail = String(result.stderr || result.stdout || '').trim().slice(-700)
            return sendJson(res, 500, { ok: false, error: `导出 Word 失败：${detail || `Python 退出码 ${result.code}`}` })
          }
          const bytes = await readFile(target)
          const fileName = basename(target)
          res.writeHead(200, {
            'content-type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
            'content-disposition': `attachment; filename="note.docx"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
            'content-length': bytes.length,
            'cache-control': 'no-store',
          })
          res.end(bytes)
        } catch (error) {
          return sendJson(res, 500, { ok: false, error: String(error?.message ?? error) })
        }
      },
    }),
  )

  disposers.push(
    ctx.webServer.register({
      kind: 'exact',
      path: '/zcmu-vod/export-docx-group',
      handler: async (req, res) => {
        if (req.method !== 'GET') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
        try {
          await store.ensureLoaded()
          const url = new URL(req.url ?? '/zcmu-vod/export-docx-group', 'http://localhost')
          const ids = String(url.searchParams.get('ids') ?? '')
            .split(',')
            .map((id) => idOf(id))
            .filter(Boolean)
          if (!ids.length) return sendJson(res, 400, { ok: false, error: 'ids required' })
          const variant = String(url.searchParams.get('variant') ?? 'full').trim() === 'brief' ? 'brief' : 'full'
          const variantLabel = variant === 'brief' ? '精简版' : '详细版'
          const notes = []
          for (const id of ids) {
            const record = store.get(id)
            if (!record) continue
            const summary = variant === 'brief' ? record.conciseSummary ?? '' : record.summary ?? ''
            if (!String(summary).trim()) continue
            notes.push({ record, summary })
          }
          if (!notes.length) {
            return sendJson(res, 400, {
              ok: false,
              error: variant === 'brief' ? '选中的节次都还没有精简版，先生成精简版' : '选中的节次都还没有总结，先写复习笔记',
            })
          }
          const courseName = notes[0].record.courseName || '课程合集'
          const workDir = join(workRoot, 'group-export')
          await mkdir(workDir, { recursive: true })
          const inputFile = join(workDir, `docx-${variant}-${randomBytes(4).toString('hex')}.json`)
          const ast = {
            group: { courseName, variant, variantLabel, count: notes.length },
            notes: notes.map(({ record, summary }) => docxAstFor(record, summary)),
          }
          await writeFile(inputFile, JSON.stringify(ast), 'utf8')
          const target = join(
            notesDir,
            tidy(courseName || '未命名课程', 60),
            variant === 'brief' ? '精简版' : '详细版',
            `${tidy(courseName || '课程合集', 60)}-整组-${variantLabel}.docx`,
          )
          await mkdir(dirname(target), { recursive: true })
          const probe = await Promise.resolve(getProbe()).catch(() => null)
          const python = pythonPath || probe?.python?.path || 'python'
          const result = await spawnCapture(python, [docxScript, inputFile, target], { timeoutMs: 180000 })
          if (result.code !== 0) {
            const detail = String(result.stderr || result.stdout || '').trim().slice(-700)
            return sendJson(res, 500, { ok: false, error: `导出整组 Word 失败：${detail || `Python 退出码 ${result.code}`}` })
          }
          const bytes = await readFile(target)
          const fileName = basename(target)
          res.writeHead(200, {
            'content-type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
            'content-disposition': `attachment; filename="course.docx"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
            'content-length': bytes.length,
            'cache-control': 'no-store',
          })
          res.end(bytes)
        } catch (error) {
          return sendJson(res, 500, { ok: false, error: String(error?.message ?? error) })
        }
      },
    }),
  )

  disposers.push(
    ctx.webServer.register({
      kind: 'exact',
      path: '/zcmu-vod/save-html',
      handler: async (req, res) => {
        if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
        try {
          const body = JSON.parse((await readBody(req)) || '{}')
          const html = String(body.html ?? '')
          if (!html.trim()) return sendJson(res, 400, { ok: false, error: 'html required' })
          const variant = String(body.variant ?? 'full').trim() === 'brief' ? 'brief' : 'full'
          const variantLabel = variant === 'brief' ? '精简版' : '详细版'
          await store.ensureLoaded()
          let target = ''
          const id = idOf(body.id ?? '')
          if (id) {
            const record = store.get(id)
            if (!record) return sendJson(res, 404, { ok: false, error: 'not found' })
            const paths = notePaths(notesDir, record)
            target = variant === 'brief' ? paths.briefHtml : paths.fullHtml
          } else {
            const courseName = String(body.courseName ?? '').trim()
            if (!courseName) return sendJson(res, 400, { ok: false, error: 'id or courseName required' })
            const courseDir = tidy(courseName, 60) || '未命名课程'
            target = join(
              notesDir,
              courseDir,
              variant === 'brief' ? '精简版' : '详细版',
              `${tidy(courseName, 60)}-整组-${variantLabel}.html`,
            )
          }
          await mkdir(dirname(target), { recursive: true })
          await atomicWrite(target, html)
          return sendJson(res, 200, { ok: true, filePath: target })
        } catch (error) {
          return sendJson(res, 500, { ok: false, error: String(error?.message ?? error) })
        }
      },
    }),
  )

  ctx.effect?.(() => () => {
    for (const dispose of disposers.splice(0)) {
      try {
        dispose()
      } catch {
        /* 卸载时别抛 */
      }
    }
  }, 'zcmu-vod-summary: dispose routes')
}
