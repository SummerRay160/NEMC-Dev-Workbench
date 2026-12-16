/** 编辑域切换同步：安全中止进行中的回合、清理跨域瞬态附件与权限、重建目标作用域 ACP 会话并提供分域输入提示。 */
import { computed, onScopeDispose, watch, type ComputedRef } from 'vue'
import type { useI18n } from 'vue-i18n'
import type { useMessage } from 'naive-ui'
import type { AgentChatDomain } from '../../../../../../shared/dto/agent-chat'
import { agentChatApi } from './agent-chat-api'
import { fetchMcpStatusOp, refreshMockupsOp } from './agent-chat-draft'
import {
  connectOp,
  refreshHistoryOp,
  switchDomainConversationOp,
  type ChatCtx
} from './agent-chat-session'

const DOMAIN_PLACEHOLDER_KEYS: Record<AgentChatDomain, string> = {
  jsonui: 'studioEditor.agentChat.placeholderJsonUi',
  model_anim: 'studioEditor.agentChat.placeholderModelAnim',
  vfx: 'studioEditor.agentChat.placeholder',
  map: 'studioEditor.agentChat.placeholder',
  workspace: 'studioEditor.agentChat.placeholderWorkspace'
}

const DOMAIN_EMPTY_DESC_KEYS: Record<AgentChatDomain, string> = {
  jsonui: 'studioEditor.agentChat.emptyDesc',
  model_anim: 'studioEditor.agentChat.emptyDescModelAnim',
  vfx: 'studioEditor.agentChat.emptyDesc',
  map: 'studioEditor.agentChat.emptyDesc',
  workspace: 'studioEditor.agentChat.emptyDescWorkspace'
}

interface DomainSyncUi {
  readonly t: ReturnType<typeof useI18n>['t']
  readonly toast: ReturnType<typeof useMessage>
}

export interface AgentDomainSyncExports {
  readonly composerPlaceholder: ComputedRef<string>
  readonly emptyDesc: ComputedRef<string>
}

function clearDomainTransientState(ctx: ChatCtx): void {
  ctx.s.permissions.value = []
  // 节点、诊断与画布截图附件绑定原编辑域，仅保留项目相对路径文件引用
  ctx.s.attachments.value = ctx.s.attachments.value.filter((a) => a.kind === 'file')
  ctx.s.acpSessionId.value = null
  ctx.s.configOptions.value = []
  ctx.s.commands.value = []
  ctx.s.usage.value = null
  ctx.s.statusMessage.value = null
}

function isLiveSessionState(ctx: ChatCtx): boolean {
  const st = ctx.s.status.value
  return st === 'ready' || st === 'idle' || st === 'streaming' || st === 'connecting'
}

async function reconnectDomainOp(
  ctx: ChatCtx,
  ui: DomainSyncUi,
  opts: { readonly targetDomain: AgentChatDomain; readonly hadLiveSession: boolean }
): Promise<void> {
  const adapter = ctx.getAdapter()
  if (adapter.domain !== opts.targetDomain) return
  if (!ctx.s.selectedAgentId.value || !adapter.projectId()) return
  if (opts.hadLiveSession) {
    const label = ui.t(`studioEditor.agentChat.domains.${opts.targetDomain}`)
    ui.toast.info(ui.t('studioEditor.agentChat.domainSwitchNotice', { domain: label }))
  }
  await connectOp(ctx, { silent: true })
}

interface PendingHiddenReconnect {
  readonly targetDomain: AgentChatDomain
  readonly hadLiveSession: boolean
}

async function handleBusySwitchCancel(
  ctx: ChatCtx,
  wasBusy: boolean,
  isStale: () => boolean
): Promise<'continue' | 'wait_stream' | 'stale'> {
  if (!wasBusy) return 'continue'
  await agentChatApi.cancel(ctx.getChatId())
  if (isStale()) return 'stale'
  return ctx.isStreaming.value ? 'wait_stream' : 'continue'
}

function createDomainSyncRunner(ctx: ChatCtx, ui: DomainSyncUi) {
  let syncSeq = 0
  let pendingReconnect = false
  let pendingWhileHidden: PendingHiddenReconnect | null = null
  let disposed = false

  const tryReconnect = async (opts: PendingHiddenReconnect): Promise<void> => {
    if (ctx.isPanelActive && !ctx.isPanelActive()) {
      pendingWhileHidden = opts
      return
    }
    pendingWhileHidden = null
    await reconnectDomainOp(ctx, ui, opts)
  }

  const handleDomainSwitch = async (
    nextDomain: AgentChatDomain,
    prevDomain?: AgentChatDomain
  ): Promise<void> => {
    const seq = ++syncSeq
    ctx.sendSeq = (ctx.sendSeq ?? 0) + 1
    ctx.connectSeq += 1
    ctx.pendingTurnEvents.clear()
    const wasBusy =
      ctx.isStreaming.value ||
      ctx.s.status.value === 'connecting' ||
      (ctx.pendingConnectOrSend ?? 0) > 0
    const hadLiveSession = isLiveSessionState(ctx)
    if (prevDomain && prevDomain !== nextDomain)
      switchDomainConversationOp(ctx, nextDomain, prevDomain)
    clearDomainTransientState(ctx)
    void fetchMcpStatusOp(ctx.s.mcpStatus)
    void refreshMockupsOp(ctx.s.mockups, ctx.getAdapter())
    void refreshHistoryOp(ctx)
    pendingReconnect = false
    pendingWhileHidden = null
    const nextStep = await handleBusySwitchCancel(ctx, wasBusy, () => disposed || seq !== syncSeq)
    if (nextStep === 'wait_stream') pendingReconnect = true
    if (nextStep !== 'continue' || disposed || seq !== syncSeq) return
    await tryReconnect({ targetDomain: nextDomain, hadLiveSession })
  }

  return {
    handleDomainSwitch,
    onStreamingChange(streaming: boolean) {
      if (streaming || !pendingReconnect || disposed) return
      pendingReconnect = false
      void tryReconnect({ targetDomain: ctx.getAdapter().domain, hadLiveSession: true })
    },
    onActiveChange(active: boolean) {
      if (!active || !pendingWhileHidden || disposed) return
      const pending = pendingWhileHidden
      pendingWhileHidden = null
      if (ctx.getAdapter().domain === pending.targetDomain) void reconnectDomainOp(ctx, ui, pending)
    },
    dispose() {
      disposed = true
      pendingReconnect = false
      pendingWhileHidden = null
    }
  }
}

export function useAgentDomainSync(ctx: ChatCtx, ui: DomainSyncUi): AgentDomainSyncExports {
  const runner = createDomainSyncRunner(ctx, ui)
  const composerPlaceholder = computed(() =>
    ui.t(DOMAIN_PLACEHOLDER_KEYS[ctx.getAdapter().domain] ?? 'studioEditor.agentChat.placeholder')
  )
  const emptyDesc = computed(() =>
    ui.t(DOMAIN_EMPTY_DESC_KEYS[ctx.getAdapter().domain] ?? 'studioEditor.agentChat.emptyDesc')
  )
  watch(
    () => ctx.getAdapter().domain,
    (next, prev) => {
      if (prev && next !== prev) void runner.handleDomainSwitch(next, prev)
    },
    { flush: 'post' }
  )
  watch(ctx.isStreaming, (streaming) => runner.onStreamingChange(streaming))
  if (ctx.isPanelActive) {
    watch(
      () => ctx.isPanelActive?.() ?? true,
      (active) => runner.onActiveChange(active),
      { flush: 'post' }
    )
  }
  onScopeDispose(() => runner.dispose())
  return { composerPlaceholder, emptyDesc }
}
