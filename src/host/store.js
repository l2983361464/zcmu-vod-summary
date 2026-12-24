// 总结记录本：library.json 原子写 + 上一版备份。参考 Limsanity/dsh-video-summary (MIT) 的存储思路。
import { copyFile, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

const VERSION = 1
const MAX_ITEMS = 500

function nowIso() {
  return new Date().toISOString()
}

export class Store {
  constructor(file, { max = MAX_ITEMS, log = console } = {}) {
    this.file = file
    this.max = max
    this.log = log
    this.records = []
    this.loaded = false
    this.loadFailed = false
    this.loading = null
    this.pending = Promise.resolve()
  }

  async ensureLoaded() {
    if (this.loaded) return
    if (this.loading) return this.loading
    this.loading = this.load().finally(() => {
      this.loading = null
    })
    return this.loading
  }

  async load() {
    try {
      const raw = await readFile(this.file, 'utf8')
      const data = JSON.parse(raw)
      const items = Array.isArray(data?.items) ? data.items : []
      this.records = items
        .filter((item) => item && typeof item.id === 'string' && item.id)
        .map((item) => ({ ...item }))
        .sort((a, b) => String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? '')))
    } catch (error) {
      if (error?.code === 'ENOENT') this.records = []
      else {
        this.loadFailed = true
        this.log.warn?.(`zcmu-vod-summary: 读取 ${this.file} 失败，本次拒绝写盘：${error?.message ?? error}`)
      }
    }
    this.loaded = true
  }

  list() {
    return this.records.map((item) => ({ ...item }))
  }

  get(id) {
    const hit = this.records.find((item) => item.id === id)
    return hit ? { ...hit } : null
  }

  enqueue(task) {
    const run = this.pending.then(task, task)
    this.pending = run.then(
      () => undefined,
      () => undefined,
    )
    return run
  }

  async writeRecords(records) {
    await mkdir(dirname(this.file), { recursive: true })
    try {
      await copyFile(this.file, `${this.file}.bak`)
    } catch {
      /* 第一次写没有旧文件 */
    }
    const tmp = join(dirname(this.file), `.library.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2)}.tmp`)
    const payload = JSON.stringify({ version: VERSION, items: records }, null, 1)
    try {
      await writeFile(tmp, payload, 'utf8')
      await rename(tmp, this.file)
    } catch (error) {
      await rm(tmp, { force: true }).catch(() => {})
      throw error
    }
  }

  async upsert(patch) {
    return this.enqueue(async () => {
      await this.ensureLoaded()
      const id = String(patch?.id ?? '').trim()
      if (!id) throw new Error('upsert 需要 id')
      if (this.loadFailed) throw new Error('记录文件损坏，已停止写入（请先修好 library.json）')

      const at = nowIso()
      const next = this.records.slice()
      const index = next.findIndex((item) => item.id === id)
      let record
      if (index >= 0) {
        record = { ...next[index], ...patch, id, updatedAt: at }
        next[index] = record
      } else {
        record = { createdAt: at, status: 'working', ...patch, id, updatedAt: at }
        next.unshift(record)
      }
      next.sort((a, b) => String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? '')))
      if (next.length > this.max) next.length = this.max
      await this.writeRecords(next)
      this.records = next
      return { ...record }
    })
  }

  async remove(id) {
    return this.enqueue(async () => {
      await this.ensureLoaded()
      if (this.loadFailed) throw new Error('记录文件损坏，已停止写入')
      const next = this.records.filter((item) => item.id !== id)
      if (next.length === this.records.length) return false
      await this.writeRecords(next)
      this.records = next
      return true
    })
  }
}
