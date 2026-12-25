// 云课堂多账号登录态：多个 token 只在宿主本机保存，接口永不回传 token；同时把当前账号镜像到旧 token.txt 保持兼容。
import { randomBytes } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

export const MAX_ACCOUNTS = 5
const VERSION = 1

function nowIso() {
  return new Date().toISOString()
}

function clone(value) {
  return JSON.parse(JSON.stringify(value))
}

export function tokenSubject(token) {
  try {
    const parts = String(token ?? '').trim().split('.')
    if (parts.length < 2 || !parts[1]) return ''
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'))
    const sub = typeof payload?.sub === 'string' || typeof payload?.sub === 'number' ? String(payload.sub).trim() : ''
    return sub.slice(0, 64)
  } catch {
    return ''
  }
}

export function maskSubject(subject) {
  const value = String(subject ?? '').trim()
  if (!value) return ''
  if (value.length <= 6) return value
  return `${value.slice(0, 4)}…${value.slice(-4)}`
}

export function labelFromToken(token, fallbackIndex = 1) {
  const masked = maskSubject(tokenSubject(token))
  return masked ? `账号 ${masked}` : `云课堂账号 ${fallbackIndex}`
}

function normalizeState(raw) {
  const accounts = []
  const seenIds = new Set()
  const seenTokens = new Set()
  for (const item of Array.isArray(raw?.accounts) ? raw.accounts : []) {
    const id = typeof item?.id === 'string' ? item.id.trim().slice(0, 80) : ''
    const token = typeof item?.token === 'string' ? item.token.trim() : ''
    if (!id || !token || seenIds.has(id) || seenTokens.has(token)) continue
    seenIds.add(id)
    seenTokens.add(token)
    accounts.push({
      id,
      label: labelFromToken(token, accounts.length + 1),
      token,
      createdAt: typeof item.createdAt === 'string' ? item.createdAt : nowIso(),
      updatedAt: typeof item.updatedAt === 'string' ? item.updatedAt : nowIso(),
    })
  }
  const activeId = accounts.some((account) => account.id === raw?.activeId) ? raw.activeId : accounts[0]?.id ?? ''
  return { version: VERSION, activeId, accounts }
}

export class AccountStore {
  constructor({ file, mirrorFile, log = console, max = MAX_ACCOUNTS, now = nowIso, newId = () => `acc-${randomBytes(5).toString('hex')}` }) {
    this.file = file
    this.mirrorFile = mirrorFile
    this.log = log
    this.max = max
    this.now = now
    this.newId = newId
    this.state = { version: VERSION, activeId: '', accounts: [] }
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
    let raw = null
    try {
      raw = JSON.parse(await readFile(this.file, 'utf8'))
    } catch (error) {
      if (error?.code !== 'ENOENT') {
        this.loadFailed = true
        this.loaded = true
        this.log.warn?.(`zcmu-vod-summary: 读取 ${this.file} 失败，已停止写入多账号登录态：${error?.message ?? error}`)
        return
      }
    }
    this.state = normalizeState(raw)
    // 首次启用多账号：把旧的单个 token.txt 无损迁移为第一个账号。
    if (!this.state.accounts.length) {
      let legacy = ''
      try {
        legacy = (await readFile(this.mirrorFile, 'utf8')).trim()
      } catch {
        legacy = ''
      }
      if (legacy) {
        const at = this.now()
        const id = this.newId()
        this.state = {
          version: VERSION,
          activeId: id,
          accounts: [{ id, label: labelFromToken(legacy, 1), token: legacy, createdAt: at, updatedAt: at }],
        }
        this.loaded = true
        try {
          await this.writeState(this.state)
        } catch (error) {
          this.state = { version: VERSION, activeId: '', accounts: [] }
          this.loadFailed = true
          this.log.warn?.(`zcmu-vod-summary: 迁移旧登录态失败：${error?.message ?? error}`)
        }
        return
      }
    }
    this.loaded = true
    if (this.state.accounts.length) {
      await this.mirrorActive(this.state).catch((error) =>
        this.log.warn?.(`zcmu-vod-summary: 同步当前账号镜像失败：${error?.message ?? error}`),
      )
    }
  }

  enqueue(task) {
    const run = this.pending.then(task, task)
    this.pending = run.then(
      () => undefined,
      () => undefined,
    )
    return run
  }

  activeAccount(state = this.state) {
    return state.accounts.find((account) => account.id === state.activeId) ?? null
  }

  snapshot() {
    return {
      activeId: this.state.activeId,
      max: this.max,
      accounts: this.state.accounts.map((account) => ({
        id: account.id,
        label: account.label,
        createdAt: account.createdAt,
        updatedAt: account.updatedAt,
      })),
    }
  }

  async activeToken() {
    await this.ensureLoaded()
    if (this.loadFailed) {
      try {
        return (await readFile(this.mirrorFile, 'utf8')).trim()
      } catch {
        return ''
      }
    }
    return this.activeAccount()?.token ?? ''
  }

  async writeState(state) {
    await mkdir(dirname(this.file), { recursive: true })
    const tmp = join(dirname(this.file), `.accounts.${process.pid}.${Date.now()}.${randomBytes(3).toString('hex')}.tmp`)
    try {
      await writeFile(tmp, JSON.stringify(state, null, 1), { encoding: 'utf8', mode: 0o600 })
      await rename(tmp, this.file)
    } catch (error) {
      await rm(tmp, { force: true }).catch(() => {})
      throw error
    }
  }

  async mirrorActive(state) {
    const token = this.activeAccount(state)?.token ?? ''
    await mkdir(dirname(this.mirrorFile), { recursive: true })
    if (token) await writeFile(this.mirrorFile, token, { encoding: 'utf8', mode: 0o600 })
    else await rm(this.mirrorFile, { force: true }).catch(() => {})
  }

  async commit(next) {
    await this.writeState(next)
    this.state = next
    await this.mirrorActive(next).catch((error) => this.log.warn?.(`zcmu-vod-summary: 镜像当前账号失败：${error?.message ?? error}`))
  }

  async saveToken({ token: rawToken, accountId = '', createNew = false }) {
    return this.enqueue(async () => {
      await this.ensureLoaded()
      if (this.loadFailed) throw new Error('多账号登录文件损坏，已停止写入；请先备份并修复 accounts.json')
      const token = String(rawToken ?? '').trim()
      if (!token) throw new Error('token 不能为空')
      const next = clone(this.state)
      const at = this.now()
      const wantedId = String(accountId ?? '').trim()
      const incomingSubject = tokenSubject(token)
      const duplicate =
        next.accounts.find(
          (account) => account.token === token || (incomingSubject && tokenSubject(account.token) === incomingSubject),
        ) ?? null
      let target = null
      let mode = 'updated'
      if (createNew) {
        if (duplicate) {
          target = duplicate
          target.token = token
          target.updatedAt = at
          target.label = labelFromToken(token, next.accounts.indexOf(duplicate) + 1)
          next.activeId = duplicate.id
          mode = 'existing'
        } else {
          if (next.accounts.length >= this.max) throw new Error(`最多保存 ${this.max} 个云课堂账号`)
          let id = this.newId()
          for (let attempt = 0; next.accounts.some((account) => account.id === id) && attempt < 5; attempt++) id = this.newId()
          if (next.accounts.some((account) => account.id === id)) throw new Error('生成账号标识失败，请重试')
          target = { id, label: labelFromToken(token, next.accounts.length + 1), token, createdAt: at, updatedAt: at }
          next.accounts.push(target)
          next.activeId = id
          mode = 'created'
        }
      } else {
        target = wantedId ? next.accounts.find((account) => account.id === wantedId) ?? null : this.activeAccount(next)
        if (wantedId && !target) throw new Error('要更新的账号已不存在，请重新从面板添加或选择账号')
        if (duplicate && (!target || duplicate.id !== target.id)) {
          target = duplicate
          target.token = token
          target.updatedAt = at
          target.label = labelFromToken(token, next.accounts.indexOf(duplicate) + 1)
          mode = 'existing'
        } else if (target) {
          target.token = token
          target.label = labelFromToken(token, next.accounts.indexOf(target) + 1)
          target.updatedAt = at
          mode = 'updated'
        } else {
          if (next.accounts.length >= this.max) throw new Error(`最多保存 ${this.max} 个云课堂账号`)
          let id = this.newId()
          for (let attempt = 0; next.accounts.some((account) => account.id === id) && attempt < 5; attempt++) id = this.newId()
          target = { id, label: labelFromToken(token, next.accounts.length + 1), token, createdAt: at, updatedAt: at }
          next.accounts.push(target)
          mode = 'created'
        }
        next.activeId = target.id
      }
      await this.commit(next)
      const saved = this.snapshot()
      return { mode, activeId: saved.activeId, account: saved.accounts.find((account) => account.id === saved.activeId) ?? null, accounts: saved }
    })
  }

  async setActive(accountId) {
    return this.enqueue(async () => {
      await this.ensureLoaded()
      if (this.loadFailed) throw new Error('多账号登录文件损坏，已停止写入')
      const id = String(accountId ?? '').trim()
      const next = clone(this.state)
      if (!next.accounts.some((account) => account.id === id)) throw new Error('账号不存在，请刷新后重试')
      if (next.activeId !== id) {
        next.activeId = id
        await this.commit(next)
      }
      return this.snapshot()
    })
  }

  async remove(accountId) {
    return this.enqueue(async () => {
      await this.ensureLoaded()
      if (this.loadFailed) throw new Error('多账号登录文件损坏，已停止写入')
      const id = String(accountId ?? '').trim()
      const next = clone(this.state)
      const before = next.accounts.length
      next.accounts = next.accounts.filter((account) => account.id !== id)
      if (next.accounts.length === before) return { removed: false, ...this.snapshot() }
      if (!next.accounts.some((account) => account.id === next.activeId)) next.activeId = next.accounts[0]?.id ?? ''
      await this.commit(next)
      return { removed: true, ...this.snapshot() }
    })
  }
}
