// 课堂总结 · 客户端半：侧栏入口 + 主面板
import { ZcmuPanel, ZcmuIcon } from './Panel.jsx'

export const PANEL_ID = 'zcmu-vod-summary'
export const inject = ['slots']

export function apply(ctx) {
  let workspace
  let sessions
  ctx.inject(['uiWorkspace'], (child) => {
    workspace = child.uiWorkspace
    return () => {
      workspace = undefined
    }
  })
  ctx.inject(['sessions'], (child) => {
    sessions = child.sessions
    return () => {
      sessions = undefined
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

  // 登录在宿主会话中直接启动并提交，不切走课堂总结面板，也不需要用户按回车。
  const startLogin = async (prompt) => {
    const text = String(prompt ?? '').trim()
    if (!text || !sessions) return false
    let reference
    try {
      const sessionId = await sessions.create({})
      reference = sessions.retain(sessionId, { source: 'controllerOperation' })
      await reference.ready
      const result = await reference.binding.session.prompt([{ type: 'text', text }], 'queue')
      if (!result?.ok) throw new Error(result?.error?.message || '会话拒绝了登录任务')
      return true
    } catch (error) {
      ctx.logger?.error?.('zcmu-vod-summary: startLogin failed: %o', error)
      return false
    } finally {
      reference?.release()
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
        inject: () => ({ startSummary, startLogin, openSession }),
      },
      ZcmuPanel,
    ),
  )
}
