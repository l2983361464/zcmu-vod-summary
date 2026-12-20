// 环境探测、音频转写、抽帧、字幕格式化
import { spawn, spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { readFile, rm } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'

export function formatSec(seconds) {
  const value = Math.max(0, Math.round(Number(seconds) || 0))
  const h = Math.floor(value / 3600)
  const m = Math.floor((value % 3600) / 60)
  const s = value % 60
  const ss = String(s).padStart(2, '0')
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`
}

export function formatTranscript(segments, { maxChars = 24000, offset = 0 } = {}) {
  const lines = (segments ?? [])
    .map((s) => `[${formatSec(s.start)}] ${String(s.text ?? '').trim()}`)
    .filter((line) => line.length > 4)
  const full = lines.join('\n')
  const total = full.length
  const off = Math.max(0, Math.min(Number(offset) || 0, total))
  const end = Math.min(total, off + Math.max(1000, Number(maxChars) || 24000))
  return {
    total,
    offset: off,
    nextOffset: end < total ? end : off,
    text: full.slice(off, end),
    truncated: end < total,
  }
}

export function subtitleSegments(entries) {
  return (entries ?? [])
    .filter((e) => e && String(e.res ?? '').trim())
    .map((e) => ({
      start: Math.round((Number(e.bg) || 0) / 1000),
      end: Math.round((Number(e.ed) || 0) / 1000),
      text: String(e.res ?? '').trim(),
    }))
}

export function slidesFromPpt(docs) {
  const seen = new Set()
  const out = []
  for (const doc of docs ?? []) {
    const text = String(doc?.ocrText ?? '').replace(/\s+/g, ' ').trim()
    if (!text) continue
    const key = text.slice(0, 80)
    if (seen.has(key)) continue
    seen.add(key)
    out.push({ seek: Number(doc?.imageSeekTime) || 0, text })
  }
  out.sort((a, b) => a.seek - b.seek)
  return {
    count: out.length,
    text: out.map((s) => `[${formatSec(s.seek)}] ${s.text}`).join('\n'),
  }
}

export function spawnCapture(command, args, { env, signal, timeoutMs = 30 * 60 * 1000, cwd } = {}) {
  return new Promise((resolve, reject) => {
    let child
    try {
      child = spawn(command, args, { env: { ...process.env, ...(env ?? {}) }, cwd, windowsHide: true })
    } catch (error) {
      reject(error)
      return
    }
    let stdout = ''
    let stderr = ''
    const append = (chunk, toErr) => {
      const text = chunk.toString('utf8')
      if (toErr) stderr = (stderr + text).slice(-6000)
      else stdout = (stdout + text).slice(-6000)
    }
    child.stdout?.on('data', (c) => append(c, false))
    child.stderr?.on('data', (c) => append(c, true))
    let settled = false
    const finish = (fn, value) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (signal) signal.removeEventListener('abort', onAbort)
      fn(value)
    }
    const timer = setTimeout(() => {
      try {
        child.kill()
      } catch {
        /* ignore */
      }
      finish(reject, new Error(`进程超时（${Math.round(timeoutMs / 1000)} 秒）：${command}`))
    }, timeoutMs)
    const onAbort = () => {
      try {
        child.kill()
      } catch {
        /* ignore */
      }
      const err = new Error('已取消')
      err.name = 'AbortError'
      finish(reject, err)
    }
    if (signal) {
      if (signal.aborted) onAbort()
      else signal.addEventListener('abort', onAbort, { once: true })
    }
    child.on('error', (error) => finish(reject, error))
    child.on('close', (code) => finish(resolve, { code, stdout, stderr }))
  })
}

function tail(text, count = 500) {
  const clean = String(text || '').trim()
  return clean.slice(-count)
}

const PY_PROBE = `import json, importlib.util as u
out = {}
try:
    import faster_whisper
    out['fasterWhisper'] = getattr(faster_whisper, '__version__', 'ok')
    import ctranslate2
    out['cudaDevices'] = int(ctranslate2.get_cuda_device_count())
except Exception as e:
    out['error'] = str(e)
for name in ('cublas', 'cudnn'):
    try:
        out[name] = bool(u.find_spec('nvidia.' + name))
    except Exception:
        out[name] = False
print(json.dumps(out))`

export function probeEnvironment(config = {}) {
  const ffmpegPath = config.ffmpegPath || 'ffmpeg'
  let ffmpegOk = false
  let ffmpegDetail = ''
  try {
    const r = spawnSync(ffmpegPath, ['-version'], { encoding: 'utf8', timeout: 15000 })
    ffmpegOk = r.status === 0
    ffmpegDetail = r.status === 0 ? String(r.stdout || '').split(/\r?\n/)[0].slice(0, 120) : tail(r.stderr || r.error, 200)
  } catch (error) {
    ffmpegDetail = String(error?.message ?? error)
  }

  const candidates = [...new Set([config.pythonPath, process.env.ZCMU_PYTHON, 'python', 'python3', 'py'].filter(Boolean))]
  let pythonPath = ''
  let pythonInfo = null
  let pythonError = ''
  for (const candidate of candidates) {
    try {
      const r = spawnSync(candidate, ['-c', PY_PROBE], { encoding: 'utf8', timeout: 30000 })
      if (r.status !== 0) {
        pythonError = tail(r.stderr || r.error, 300)
        continue
      }
      const parsed = JSON.parse(String(r.stdout || '').trim().split(/\r?\n/).pop())
      if (parsed.fasterWhisper) {
        pythonPath = candidate
        pythonInfo = parsed
        break
      }
      pythonError = parsed.error || '未安装 faster_whisper'
    } catch (error) {
      pythonError = String(error?.message ?? error)
    }
  }

  const model = String(config.whisperModel || 'small')
  const hfHome = String(config.hfHome || process.env.HF_HOME || join(homedir(), '.cache', 'huggingface'))
  const modelDir = join(hfHome, 'hub', `models--Systran--faster-whisper-${model}`)
  const hasModel = existsSync(modelDir)
  const cudaReady = Boolean(pythonInfo && Number(pythonInfo.cudaDevices) > 0 && pythonInfo.cublas && pythonInfo.cudnn)
  return {
    ready: ffmpegOk && Boolean(pythonPath),
    ffmpeg: { ok: ffmpegOk, path: ffmpegPath, detail: ffmpegDetail },
    python: { ok: Boolean(pythonPath), path: pythonPath || (pythonError ? candidates[0] || '' : ''), detail: pythonError },
    fasterWhisper: pythonInfo?.fasterWhisper ?? '',
    cudaDevices: Number(pythonInfo?.cudaDevices) || 0,
    backend: cudaReady ? 'CUDA' : 'CPU',
    cudaReady,
    model,
    hfHome,
    hasModel,
    dataDir: config.dataDir || '',
  }
}

export async function runTranscribe({ scriptPath, pythonPath, input, outDir, model, device, hfHome, signal, timeoutMs = 35 * 60 * 1000 }) {
  const env = {
    HF_HOME: hfHome,
    PYTHONIOENCODING: 'utf-8',
    HF_HUB_DISABLE_SYMLINKS_WARNING: '1',
  }
  if (!process.env.HF_ENDPOINT) env.HF_ENDPOINT = 'https://hf-mirror.com'
  const r = await spawnCapture(
    pythonPath,
    [scriptPath, '--input', input, '--out', outDir, '--model', model, '--device', device, '--language', 'zh', '--batch-size', '16'],
    { env, signal, timeoutMs },
  )
  if (r.code !== 0) {
    throw new Error(`语音转写失败（退出码 ${r.code}）：${tail(r.stderr || r.stdout, 700)}`)
  }
  const parsed = JSON.parse(await readFile(join(outDir, 'transcript.json'), 'utf8'))
  const segments = (Array.isArray(parsed) ? parsed : [])
    .map((s) => ({
      start: Number(s.start) || 0,
      end: Number(s.end) || 0,
      text: String(s.text ?? '').trim(),
    }))
    .filter((s) => s.text)
  await rm(join(outDir, 'audio-16k.wav'), { force: true }).catch(() => {})
  return segments
}

export async function runFrames({ scriptPath, pythonPath, input, outDir, interval, signal, timeoutMs = 20 * 60 * 1000 }) {
  const r = await spawnCapture(
    pythonPath,
    [scriptPath, '--input', input, '--out', outDir, '--interval', String(interval), '--width', '1280'],
    { signal, timeoutMs },
  )
  if (r.code !== 0) {
    throw new Error(`课件抽帧失败（退出码 ${r.code}）：${tail(r.stderr || r.stdout, 700)}`)
  }
  return r.stdout
}

export function pickView(urlsData) {
  const views = Array.isArray(urlsData?.courseVodViewList) ? urlsData.courseVodViewList : []
  return (
    views.find((v) => v.viewNum === 5 && v.url) ||
    views.find((v) => v.viewNum === 1 && v.url) ||
    views.find((v) => v.url) ||
    null
  )
}

export function lessonMetaFromRaw(raw) {
  const d = raw?.urls?.data || {}
  const vi = raw?.videoinfo?.data || {}
  const teacher = d.tecName || vi.tecName || (Array.isArray(vi.tecList) ? vi.tecList[0]?.userName : '') || ''
  const beginMs = d.courBeginTime || vi.courBeginTime || null
  return {
    courseName: String(d.subjName || vi.subjName || ''),
    teacher: String(teacher),
    beginMs: beginMs ? Number(beginMs) : null,
    endMs: Number(d.courEndTime || vi.courEndTime) || null,
    room: String(d.classRoomName || vi.classRoomName || ''),
    letiNumber: d.letiNumber ?? vi.letiNumber ?? null,
    teclId: d.teclId ?? vi.teclId ?? null,
  }
}
