// 总结记录本：library.json 原子写 + 上一版备份。参考 Limsanity/dsh-video-summary (MIT) 的存储思路。
import { copyFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises'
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
    this.pending = Promise.resolve()
  }

  async ensureLoaded() {
    if (this.loaded || this.loadFailed) return
    try {
      const raw = await readFile(this.file, 'utf8')
      const data = JSON.parse(raw)
      const items = Array.isArray(data?.items) ? data.items : []
      this.records = items
        .filter((item) => item && typeof item.id === 'string' && item.id)
        .map((item) => ({ ...item }))
        .sort((a, b) => String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? '')))
      this.loaded = true
    } catch (error) {
      if (error?.code === 'ENOENT') {
        this.loaded = true
        this.records = []
        return
      }
      this.loadFailed = true
      this.log.warn?.(`zcmu-vod-summary: 读取 ${this.file} 失败，本次拒绝写盘：${error?.message ?? error}`)
    }
  }

  list() {
    return this.records.map((item) => ({ ...item }))
  }

  get(id) {
    const hit = this.records.find((item) => item.id === id)
    return hit ? { ...hit } : null
  }

  async upsert(patch) {
    await this.ensureLoaded()
    const id = String(patch?.id ?? '').trim()
    if (!id) throw new Error('upsert 需要 id')
    if (this.loadFailed) throw new Error('记录文件损坏，已停止写入（请先修好 library.json）')

    const at = nowIso()
    const index = this.records.findIndex((item) => item.id === id)
    let record
    if (index >= 0) {
      record = { ...this.records[index], ...patch, id, updatedAt: at }
      this.records[index] = record
    } else {
      record = { createdAt: at, status: 'working', ...patch, id, updatedAt: at }
      this.records.unshift(record)
    }
    this.records.sort((a, b) => String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? '')))
    if (this.records.length > this.max) this.records.length = this.max
    await this.flush()
    return { ...record }
  }

  async remove(id) {
    await this.ensureLoaded()
    if (this.loadFailed) throw new Error('记录文件损坏，已停止写入')
    const before = this.records.length
    this.records = this.records.filter((item) => item.id !== id)
    if (this.records.length !== before) await this.flush()
    return before !== this.records.length
  }

  async flush() {
    if (!this.loaded || this.loadFailed) return
    this.pending = this.pending.then(async () => {
      const payload = JSON.stringify({ version: VERSION, items: this.records }, null, 1)
      await mkdir(dirname(this.file), { recursive: true })
      try {
        await copyFile(this.file, `${this.file}.bak`)
      } catch {
        /* 第一次写没有旧文件 */
      }
      const tmp = join(dirname(this.file), `.library.${process.pid}.${Date.now()}.tmp`)
      await writeFile(tmp, payload, 'utf8')
      await rename(tmp, this.file)
    })
    return this.pending
  }
}
