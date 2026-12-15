/** 编辑器窗口标签与宿主辅助：Agent 宽度持久化、WebGL 宿主管理、后台草稿快照渲染与窗口操作构建。 */
import { inferRigPhysicsMeta, type RigSidecarDocument } from '@workbench/mc-model-anim-engine'
import { onBeforeUnmount, provide, ref, watch, type Ref } from 'vue'
import { crc32 } from '@workbench/shared'
import type {
  EditorTabSummary,
  ModelAnimDraftComparison
} from '../../../../../shared/dto/studio-editor'
import type { useRequest } from '../../../composables/use-request'
import type {
  AgentChatPanelHandle,
  EditorAgentAttachment,
  EditorAgentCanvasSnapshot
} from '../agent'
import type { CreateAssetTemplateItem } from '../components/create-asset-templates'
import type { EditorDomainId } from '../components/EditorDomainBar.vue'
import {
  applyRpcBendExpansion,
  parseRpcSidecarJson,
  resolveRpcClipFromText,
  resolveRpcTabScene,
  type WindowActiveRpcContext
} from '../editors/model-anim/composables'
import {
  createWebGLRendererHost,
  STUDIO_WEBGL_HOST_KEY,
  type ExtendedWebGLRendererHost
} from '../editors/model-anim/rendering'
import { renderPoseSnapshotDataUrl } from '../editors/model-anim/rendering/contact-sheet'
import { studioEditorApi } from '../studio-editor-api'

const AGENT_WIDTH_KEY = 'nw.studioEditor.agentWidth'
const DEFAULT_AGENT_WIDTH = 400
const MIN_AGENT_WIDTH = 300
const MAX_AGENT_WIDTH = 720

function loadAgentWidth(): number {
  try {
    const n = Number(localStorage.getItem(AGENT_WIDTH_KEY))
    if (Number.isFinite(n) && n >= MIN_AGENT_WIDTH && n <= MAX_AGENT_WIDTH) return n
  } catch {
    // 忽略存储异常
  }
  return DEFAULT_AGENT_WIDTH
}

function saveAgentWidth(width: number): void {
  try {
    localStorage.setItem(AGENT_WIDTH_KEY, String(width))
  } catch {
    // 忽略存储异常
  }
}

export function useWindowAgentPanelState() {
  const agentOpen = ref(false)
  const agentMounted = ref(false)
  const agentWidth = ref(loadAgentWidth())
  const agentPanelRef = ref<AgentChatPanelHandle | null>(null)
  let pendingAgentSend: { readonly att: EditorAgentAttachment; readonly draft?: string } | null =
    null

  watch(agentPanelRef, (panel) => {
    if (!panel || !pendingAgentSend) return
    const next = pendingAgentSend
    pendingAgentSend = null
    panel.receiveAttachment(next.att, next.draft)
  })

  return {
    agentOpen,
    agentMounted,
    agentWidth,
    agentPanelRef,
    toggleAgent(): void {
      if (!agentOpen.value) agentMounted.value = true
      agentOpen.value = !agentOpen.value
    },
    onAgentResize(delta: number): void {
      const upper = Math.min(
        MAX_AGENT_WIDTH,
        Math.max(MIN_AGENT_WIDTH, Math.floor(window.innerWidth * 0.62))
      )
      const next = Math.min(upper, Math.max(MIN_AGENT_WIDTH, agentWidth.value - delta))
      agentWidth.value = next
      saveAgentWidth(next)
    },
    resetAgentWidth(): void {
      agentWidth.value = DEFAULT_AGENT_WIDTH
      saveAgentWidth(DEFAULT_AGENT_WIDTH)
    },
    handleSendToAgent(attachment: EditorAgentAttachment, draft?: string): void {
      if (!agentOpen.value) {
        agentMounted.value = true
        agentOpen.value = true
      }
      if (agentPanelRef.value) agentPanelRef.value.receiveAttachment(attachment, draft)
      else pendingAgentSend = { att: attachment, draft }
    }
  }
}

export function provideWindowWebglHost(
  projectId: Ref<string | null>,
  tabs: Ref<readonly EditorTabSummary[]>,
  activeTabId: Ref<string | null>
): {
  readonly webglHost: ExtendedWebGLRendererHost
  readonly lastTabByDomain: Map<EditorDomainId, string>
} {
  const webglHost = createWebGLRendererHost({ crc32 })
  const lastTabByDomain = new Map<EditorDomainId, string>()
  provide(STUDIO_WEBGL_HOST_KEY, webglHost)

  watch(projectId, (next, prev) => {
    if (prev && prev !== next) webglHost.clearProjectTextures(prev)
  })
  watch(activeTabId, (id) => {
    const tab = id ? tabs.value.find((t) => t.tabId === id) : undefined
    if (tab && (tab.kind === 'jsonui' || tab.kind === 'model_anim')) {
      lastTabByDomain.set(tab.kind, tab.tabId)
    }
  })
  watch(
    () => tabs.value.map((t) => t.tabId),
    (nextIds, prevIds = []) => {
      const alive = new Set(nextIds)
      for (const id of prevIds) {
        if (!alive.has(id)) webglHost.releaseTabState(id)
      }
    }
  )
  onBeforeUnmount(() => webglHost.dispose())
  return { webglHost, lastTabByDomain }
}

function toCanvasSnapshot(shot: {
  readonly dataUrl: string
  readonly width: number
  readonly height: number
}): EditorAgentCanvasSnapshot {
  return { dataUrl: shot.dataUrl, width: shot.width, height: shot.height, propsByPath: {} }
}

function resolveDraftRenderRig(
  sourceDoc: Parameters<typeof applyRpcBendExpansion>[0],
  liveRigMeta: ReturnType<typeof inferRigPhysicsMeta> | null,
  draftSidecar: RigSidecarDocument | null
) {
  if (!draftSidecar?.bendConfig) return null
  return applyRpcBendExpansion(sourceDoc, {
    ...draftSidecar,
    rigMeta: draftSidecar.rigMeta ?? liveRigMeta ?? inferRigPhysicsMeta(sourceDoc)
  })
}

interface BackgroundRenderInputs {
  readonly cmp: ModelAnimDraftComparison
  readonly renderer: NonNullable<ReturnType<ExtendedWebGLRendererHost['ensureRenderer']>>
  readonly scene: Awaited<ReturnType<typeof resolveRpcTabScene>>
  readonly inspect: {
    readonly activeClipName?: string | null
    readonly timeSec?: number | null
  } | null
}

function buildLiveSnapshotInput(
  opts: BackgroundRenderInputs,
  baseSidecar: RigSidecarDocument | null,
  liveClip: ReturnType<typeof resolveRpcClipFromText>
) {
  return {
    renderer: opts.renderer,
    profile: opts.scene.profile,
    threeTextures: opts.scene.threeTextures,
    pixelDataMap: opts.scene.pixelDataMap,
    sourceDoc: opts.scene.sourceDoc,
    attachments: opts.scene.attachments,
    targetSource: opts.cmp.targetSource ?? undefined,
    timeSec: opts.inspect?.timeSec ?? 0,
    doc: opts.scene.doc,
    rigMeta: opts.scene.rigMeta,
    bendConfig: opts.scene.bendConfig,
    liveClip,
    draftClip: null,
    targetMode: 'live' as const,
    stanceBasePose: baseSidecar?.stanceBasePose ?? opts.scene.stanceBasePose
  }
}

function resolveDraftSceneAndRig(
  opts: BackgroundRenderInputs,
  draftSidecar: RigSidecarDocument | null
) {
  const draftExpanded = resolveDraftRenderRig(
    opts.scene.sourceDoc,
    opts.scene.rigMeta,
    draftSidecar
  )
  return {
    doc: draftExpanded?.doc ?? opts.scene.doc,
    rigMeta: draftExpanded?.rigMeta ?? opts.scene.rigMeta,
    bendConfig: draftSidecar?.bendConfig ?? opts.scene.bendConfig,
    stanceBasePose: draftSidecar?.stanceBasePose ?? opts.scene.stanceBasePose
  }
}

function buildDraftSnapshotInput(input: {
  readonly opts: BackgroundRenderInputs
  readonly draftSidecar: RigSidecarDocument | null
  readonly liveClip: ReturnType<typeof resolveRpcClipFromText>
  readonly clipName: string
}) {
  const { opts, draftSidecar, liveClip, clipName } = input
  const isSidecarOnly = opts.cmp.targetSource === 'sidecar_only'
  return {
    renderer: opts.renderer,
    profile: opts.scene.profile,
    threeTextures: opts.scene.threeTextures,
    pixelDataMap: opts.scene.pixelDataMap,
    sourceDoc: opts.scene.sourceDoc,
    attachments: opts.scene.attachments,
    targetSource: opts.cmp.targetSource ?? undefined,
    timeSec: opts.inspect?.timeSec ?? 0,
    ...resolveDraftSceneAndRig(opts, draftSidecar),
    liveClip: isSidecarOnly ? null : liveClip,
    draftClip: isSidecarOnly ? null : resolveRpcClipFromText(opts.cmp.draftAnimText, clipName),
    targetMode: 'draft' as const
  }
}

async function renderBackgroundSnapshotPair(opts: BackgroundRenderInputs): Promise<{
  readonly before: EditorAgentCanvasSnapshot
  readonly after: EditorAgentCanvasSnapshot
}> {
  const baseSidecar = parseRpcSidecarJson(opts.cmp.baseSidecarJson)
  const draftSidecar = parseRpcSidecarJson(opts.cmp.draftSidecarJson)
  const clipName = opts.cmp.summary?.affectedClips[0] ?? opts.inspect?.activeClipName ?? ''
  const liveClip = resolveRpcClipFromText(opts.cmp.baseAnimText, clipName)
  const [beforeShot, afterShot] = await Promise.all([
    renderPoseSnapshotDataUrl(buildLiveSnapshotInput(opts, baseSidecar, liveClip)),
    renderPoseSnapshotDataUrl(buildDraftSnapshotInput({ opts, draftSidecar, liveClip, clipName }))
  ])
  return { before: toCanvasSnapshot(beforeShot), after: toCanvasSnapshot(afterShot) }
}

/** 为后台 model_anim 标签页离屏渲染 Live 与 Draft 对比缩略图（不干扰激活视口与相机）。 */
export async function renderBackgroundModelAnimSnapshots(opts: {
  readonly cmp: ModelAnimDraftComparison
  readonly projectId: string | null
  readonly webglHost: ExtendedWebGLRendererHost
  readonly activeContext: WindowActiveRpcContext | null
}): Promise<{
  readonly before: EditorAgentCanvasSnapshot
  readonly after: EditorAgentCanvasSnapshot
} | null> {
  const renderer = opts.webglHost.ensureRenderer()
  if (!renderer) return null
  const inspectRes = await studioEditorApi
    .animInspect({ tabId: opts.cmp.tabId, target: 'live' })
    .catch(() => null)
  const inspect = inspectRes && inspectRes.kind === 'ok' ? inspectRes.value : null
  const scene = await resolveRpcTabScene({
    tabId: opts.cmp.tabId,
    projectId: opts.projectId,
    webglHost: opts.webglHost,
    activeContext: opts.activeContext,
    sidecarJson: opts.cmp.baseSidecarJson,
    previewModel: inspect?.previewModel ?? null,
    attachmentSpecs: inspect?.attachments ?? []
  })
  return renderBackgroundSnapshotPair({ cmp: opts.cmp, renderer, scene, inspect })
}

export async function createWindowAssetOp(opts: {
  readonly run: ReturnType<typeof useRequest>['run']
  readonly windowId: string
  readonly projectId: string | null
  readonly packRoot: string | null
  readonly payload: {
    readonly template: CreateAssetTemplateItem
    readonly fileName: string
    readonly namespace: string
  }
}): Promise<boolean> {
  if (!opts.projectId) return false
  const { template, fileName, namespace } = opts.payload
  if (template.isUi && opts.packRoot) {
    const res = await opts.run(() =>
      studioEditorApi.createUiFile({
        windowId: opts.windowId,
        projectId: opts.projectId!,
        packRoot: opts.packRoot!,
        fileName,
        namespace,
        template: template.uiTemplate
      })
    )
    return Boolean(res)
  }
  if (template.projectFileKind) {
    const kind = template.projectFileKind
    const res = await opts.run(() =>
      studioEditorApi.createProjectFile({ projectId: opts.projectId!, kind, fileName })
    )
    return Boolean(res)
  }
  return false
}
