// 自动总结任务的轻量持久化：只保存进度、错误和费用，不保存笔记/转录稿正文。
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { extractTechnicalDetail, humanizeError } from '../shared/human-errors.js'

const MAX_JOBS = 20

function nowIso() {
  return new Date().toISOString()
}

function clone(value) {
  return JSON.parse(JSON.stringify(value))
}

function humanizeStoredJob(job) {
  const error = job.error ? humanizeError(job.error) : job.error
  const errorDetail = job.errorDetail || (error && error !== job.error ? extractTechnicalDetail(job.error) : '')
  return {
    ...job,
    error,
    ...(errorDetail ? { errorDetail } : {}),
    items: (job.items || []).map((item) => {
      const itemError = item.error ? humanizeError(item.error) : item.error
      const itemDetail = item.errorDetail || (itemError && itemError !== item.error ? extractTechnicalDetail(item.error) : '')
      return { ...item, error: itemError, ...(itemDetail ? { errorDetail: itemDetail } : {}) }
    }),
  }
}

export class SummaryJobStore {
  constructor(file, { max = MAX_JOBS, log = console, now = nowIso } = {}) {
    this.file = file
    this.max = max
    this.log = log
    this.now = now
    this.jobs = []
    this.loaded = false
    this.loadFailed = false
    this.pending = null
  }

  async ensureLoaded() {
    if (this.loaded) return
    if (this.pending) return this.pending
    this.pending = this.load().finally(() => {
      this.pending = null
    })
    return this.pending
  }

  async load() {
    let raw
    try {
      raw = await readFile(this.file, 'utf8')
    } catch (error) {
      if (error?.code !== 'ENOENT') this.log.warn?.(`zcmu-vod-summary: 读取自动总结任务失败：${error?.message ?? error}`)
      this.jobs = []
      this.loaded = true
      return
    }
    try {
      const data = JSON.parse(raw)
      const items = Array.isArray(data) ? data : Array.isArray(data?.jobs) ? data.jobs : []
      let changed = false
      this.jobs = items
        .filter((job) => job && typeof job.id === 'string' && job.id)
        .map((job) => {
          if (job.status !== 'running' && job.status !== 'queued') return humanizeStoredJob(job)
          changed = true
          const at = this.now()
          return humanizeStoredJob({
            ...job,
            status: 'failed',
            finishedAt: job.finishedAt || at,
            error: job.error || '宿主已重启，本次任务中断；已完成并保存的课节仍可直接查看。',
            items: (job.items || []).map((item) => {
              if (item.status === 'running') return { ...item, status: 'failed', error: item.error || '任务中断' }
              if (item.status === 'pending') return { ...item, status: 'skipped', error: '任务中断' }
              return item
            }),
          })
        })
        .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
        .slice(0, this.max)
      this.jobs = this.jobs.map(clone)
      this.loaded = true
      if (changed) await this.write(this.jobs).catch((error) => this.log.warn?.(`zcmu-vod-summary: 回收中断任务状态失败：${error?.message ?? error}`))
    } catch (error) {
      this.loadFailed = true
      this.loaded = true
      this.log.warn?.(`zcmu-vod-summary: 自动总结任务文件损坏，已停止写入：${error?.message ?? error}`)
    }
  }

  latest() {
    return this.jobs[0] ? clone(this.jobs[0]) : null
  }

  get(id) {
    const hit = this.jobs.find((job) => job.id === id)
    return hit ? clone(hit) : null
  }

  async save(job) {
    await this.ensureLoaded()
    if (this.loadFailed) throw new Error('自动总结任务记录损坏，已停止写入')
    const copy = clone(job)
    const next = this.jobs.filter((item) => item.id !== copy.id)
    next.unshift(copy)
    next.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
    if (next.length > this.max) next.length = this.max
    await this.write(next)
    this.jobs = next
    return clone(copy)
  }

  async write(jobs) {
    await mkdir(dirname(this.file), { recursive: true })
    const tmp = join(dirname(this.file), `.summary-jobs.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2)}.tmp`)
    const payload = JSON.stringify({ version: 1, jobs }, null, 1)
    try {
      await writeFile(tmp, payload, 'utf8')
      await rename(tmp, this.file)
    } catch (error) {
      await rm(tmp, { force: true }).catch(() => {})
      throw error
    }
  }
}
