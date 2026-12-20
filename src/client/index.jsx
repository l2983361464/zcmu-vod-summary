// 课堂总结 · 客户端半：侧栏入口 + 主面板
import { ZcmuPanel, ZcmuIcon } from './Panel.jsx'

export const PANEL_ID = 'zcmu-vod-summary'
export const inject = ['slots']

export function apply(ctx) {
  let workspace
  ctx.inject(['uiWorkspace'], (child) => {
    workspace = child.uiWorkspace
    return () => {
      workspace = undefined
    }
  })

  const openSession = (sessionId) => {
    if (!sessionId || !workspace || typeof workspace.openSession !== 'function') return false
    try {
      workspace.openSession(sessionId)
      return true
    } catch (error) {
      ctx.logger?.error?.('zcmu-vod-summary: openSession failed: %o', error)
      return false
    }
  }

  const startSummary = (prompt) => {
    const text = String(prompt ?? '').trim()
    if (!text) return false
    if (!workspace || typeof workspace.startSession !== 'function') return false
    try {
      workspace.startSession(undefined, { prompt: text, clearPreviousDraft: true })
      return true
    } catch (error) {
      ctx.logger?.error?.('zcmu-vod-summary: startSession failed: %o', error)
      return false
    }
  }

  ctx.slots.inject('sidebar.panellist', () =>
    ctx.slots.register(
      {
        name: 'sidebar.panellist',
        id: PANEL_ID,
        order: 18,
        label: '课堂总结',
      },
      ZcmuIcon,
    ),
  )

  ctx.slots.inject('main', () =>
    ctx.slots.register(
      {
        name: 'main',
        key: PANEL_ID,
        inject: () => ({ startSummary, openSession }),
      },
      ZcmuPanel,
    ),
  )
}
