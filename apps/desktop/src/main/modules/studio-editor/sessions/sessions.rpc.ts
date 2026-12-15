/** 主进程到编辑器渲染窗口的请求-响应 RPC 桥（复用 EditorWindowsPort 单向推送与 reply IPC）。 */
import { randomBytes } from 'node:crypto'
import { fail, ok, type Result } from '@workbench/shared'
import type {
  EditorRendererRpcMethod,
  EditorRendererRpcReply,
  EditorRendererRpcRequest
} from '../../../../shared/dto/studio-editor'
import type {
  EditorRendererRpcPort,
  EditorRendererRpcResultMap,
  EditorWindowsPort
} from '../studio-editor.ports'

const DEFAULT_RPC_TIMEOUT_MS = 15_000

interface PendingRpc {
  readonly windowId: string
  readonly tabId: string
  readonly timer: ReturnType<typeof setTimeout>
  readonly finish: (result: Result<never>) => void
}

function failRpc(
  kind: 'invalid' | 'unknown',
  message: string,
  code: 'editor_renderer_unavailable' | 'editor_renderer_rpc_timeout'
): Result<never> {
  return fail(kind, message, { code })
}

function settlePending(
  pending: Map<string, PendingRpc>,
  requestId: string,
  result: Result<unknown>
): boolean {
  const entry = pending.get(requestId)
  if (!entry) return false
  pending.delete(requestId)
  clearTimeout(entry.timer)
  entry.finish(result as Result<never>)
  return true
}

function rejectPendingBy(
  pending: Map<string, PendingRpc>,
  pred: (entry: PendingRpc) => boolean,
  message: string
): void {
  for (const [reqId, entry] of [...pending.entries()]) {
    if (pred(entry)) {
      settlePending(pending, reqId, failRpc('invalid', message, 'editor_renderer_unavailable'))
    }
  }
}

function dispatchRpcRequest<M extends EditorRendererRpcMethod>(
  ctx: {
    readonly windows: EditorWindowsPort
    readonly pending: Map<string, PendingRpc>
    readonly defaultTimeout: number
  },
  input: {
    readonly windowId: string
    readonly tabId: string
    readonly method: M
    readonly params: unknown
    readonly timeoutMs?: number
  }
): Promise<Result<EditorRendererRpcResultMap[M]>> {
  if (ctx.windows.isRpcReady?.(input.windowId) === false) {
    return Promise.resolve(
      failRpc('invalid', '渲染器窗口尚未就绪，无法发送离屏请求', 'editor_renderer_unavailable')
    )
  }
  const requestId = `rpc_${randomBytes(6).toString('hex')}`
  const timeoutMs = Math.max(50, input.timeoutMs ?? ctx.defaultTimeout)
  return new Promise<Result<EditorRendererRpcResultMap[M]>>((resolvePromise) => {
    const timer = setTimeout(() => {
      settlePending(
        ctx.pending,
        requestId,
        failRpc('unknown', '渲染器离屏请求超时', 'editor_renderer_rpc_timeout')
      )
    }, timeoutMs)
    ctx.pending.set(requestId, {
      windowId: input.windowId,
      tabId: input.tabId,
      timer,
      finish: resolvePromise as (result: Result<never>) => void
    })
    const req = {
      requestId,
      windowId: input.windowId,
      tabId: input.tabId,
      method: input.method,
      params: input.params
    } as EditorRendererRpcRequest
    try {
      const sent = ctx.windows.send(input.windowId, 'studio-editor:renderer-rpc-request', req)
      if (sent === false) {
        settlePending(
          ctx.pending,
          requestId,
          failRpc('invalid', '渲染器窗口不可用，无法发送离屏请求', 'editor_renderer_unavailable')
        )
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error)
      settlePending(ctx.pending, requestId, failRpc('invalid', msg, 'editor_renderer_unavailable'))
    }
  })
}

const rpcByWindows = new WeakMap<EditorWindowsPort, Set<(tabId: string) => void>>()

/** 取消指定窗口池关联的所有挂起标签 RPC（供关闭标签页时即时熔断）。 */
export function cancelRendererRpcForTab(windows: EditorWindowsPort, tabId: string): void {
  const set = rpcByWindows.get(windows)
  if (!set) return
  for (const cancel of set) cancel(tabId)
}

/** 在 studio-editor 内部构建渲染进程 RPC 端口（支持超时熔断、窗口/标签失效清理与测试替换）。 */
export function createEditorRendererRpc(
  windows: EditorWindowsPort,
  opts?: { readonly defaultTimeoutMs?: number }
): EditorRendererRpcPort {
  const defaultTimeout = opts?.defaultTimeoutMs ?? DEFAULT_RPC_TIMEOUT_MS
  const pending = new Map<string, PendingRpc>()
  const cancelWin = (winId: string, msg: string) =>
    rejectPendingBy(pending, (e) => e.windowId === winId, msg)
  const unsubClose = windows.onClosed((w) => cancelWin(w, '渲染器窗口已关闭，无法完成离屏请求'))
  const unsubUnavail = windows.onUnavailable?.((w) =>
    cancelWin(w, '渲染器页面已重载或崩溃，无法完成离屏请求')
  )
  const cancelTab = (tabId: string) =>
    rejectPendingBy(pending, (e) => e.tabId === tabId, '标签页已关闭，无法完成离屏请求')
  const tabCancelSet = rpcByWindows.get(windows) ?? new Set<(tabId: string) => void>()
  tabCancelSet.add(cancelTab)
  rpcByWindows.set(windows, tabCancelSet)

  return {
    request: (<M extends EditorRendererRpcMethod>(input: {
      readonly windowId: string
      readonly tabId: string
      readonly method: M
      readonly params: Extract<EditorRendererRpcRequest, { readonly method: M }>['params']
      readonly timeoutMs?: number
    }) =>
      dispatchRpcRequest<M>(
        { windows, pending, defaultTimeout },
        input
      )) as EditorRendererRpcPort['request'],
    reply(replyMsg: EditorRendererRpcReply): boolean {
      if (replyMsg.ok) return settlePending(pending, replyMsg.requestId, ok(replyMsg.result))
      const code =
        replyMsg.errorCode === 'editor_renderer_rpc_timeout'
          ? 'editor_renderer_rpc_timeout'
          : 'editor_renderer_unavailable'
      return settlePending(
        pending,
        replyMsg.requestId,
        failRpc('invalid', replyMsg.errorMessage ?? '渲染器执行离屏请求失败', code)
      )
    },
    cancelTab,
    dispose(): void {
      unsubClose()
      unsubUnavail?.()
      tabCancelSet.delete(cancelTab)
      rejectPendingBy(pending, () => true, '编辑器运行时已释放，取消渲染器请求')
    }
  }
}
