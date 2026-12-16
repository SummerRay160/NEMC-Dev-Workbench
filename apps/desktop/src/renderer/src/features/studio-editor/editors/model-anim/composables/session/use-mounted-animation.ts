/** 模型页签反向挂载与新建动作管理：JSONC Span 保留编码、独立撤销栈、脏状态同步与安全写盘。 */
import {
  autoMatchControllerShortNames,
  decodeBedrockAnimation,
  decodeBedrockControllers,
  encodeBedrockAnimation,
  extractControllerAnimRefs,
  type AnimationClip,
  type AnimationController
} from '@workbench/mc-model-anim-engine'
import { parseJsonc } from '@workbench/shared'
import { useMessage } from 'naive-ui'
import { computed, ref, shallowRef, watch, type ComputedRef, type Ref } from 'vue'
import { useI18n } from 'vue-i18n'
import type {
  ModelContextRelatedAsset,
  MountedAnimBufferSnapshot,
  ProjectAssetEntry,
  ProjectAssetSemanticKind
} from '../../../../../../../../shared/dto/studio-editor'
import { useRequest } from '../../../../../../composables/use-request'
import { studioEditorApi } from '../../../../studio-editor-api'
import type { TimelinePlaybackState } from '../../rendering/types'
import {
  normalizePrefRelativePath,
  readPreviewPrefsEntry,
  writePreviewPrefsEntry
} from '../rig/preview-rig-ranking'
import {
  applyExternalClipsToMounted,
  clearMountedSyncTimer,
  commitMountedClips,
  hydrateMountedSnapshot,
  stepMountedHistory,
  syncMainBufferIfChanged,
  syncTimelineForClips,
  type MountedFullTargetState
} from './mounted-animation-sync'

export interface UseMountedAnimationOptions {
  readonly tabId: Ref<string>
  readonly projectId: Ref<string | null>
  readonly hostAssetKind: ComputedRef<ProjectAssetSemanticKind | null>
  readonly hostRelativePath: ComputedRef<string | null>
  readonly contextAnimations: ComputedRef<readonly ModelContextRelatedAsset[]>
  readonly mountedAnimSnapshot?: ComputedRef<MountedAnimBufferSnapshot | null>
  readonly projectFiles: Ref<readonly ProjectAssetEntry[]>
  readonly getTimeline: () => TimelinePlaybackState
  readonly updateTimeline: (patch: Partial<TimelinePlaybackState>) => void
  readonly onSwitchToControllerMode?: () => void
}

interface MountedAnimState extends MountedFullTargetState {
  readonly opts: UseMountedAnimationOptions
  readonly run: ReturnType<typeof useRequest>['run']
  readonly savedToast: (name: string) => void
  readonly saving: Ref<boolean>
  readonly dirty: ComputedRef<boolean>
}

function parseAnimationFormatVersion(text: string): string {
  try {
    const parsed = parseJsonc(text) as Record<string, unknown> | null
    const fv =
      parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? parsed['format_version']
        : null
    if (typeof fv === 'string' && fv.trim().length > 0) return fv.trim()
  } catch {
    // 忽略解析异常并回退默认版本
  }
  return '1.8.0'
}

function isControllerFile(filePath: string, text: string): boolean {
  if (filePath.toLowerCase().endsWith('.animation_controllers.json')) return true
  try {
    const parsed = parseJsonc(text)
    return Boolean(
      parsed &&
      typeof parsed === 'object' &&
      !Array.isArray(parsed) &&
      'animation_controllers' in (parsed as Record<string, unknown>)
    )
  } catch {
    return false
  }
}

async function resolveControllerRelatedClips(
  pid: string,
  st: MountedAnimState
): Promise<AnimationClip[]> {
  const out: AnimationClip[] = []
  const seenFiles = new Set<string>()
  for (const rel of st.opts.contextAnimations.value) {
    seenFiles.add(rel.filePath)
    if (rel.text) out.push(...decodeBedrockAnimation(rel.text).animations)
  }
  if (out.length > 0) return out
  const animFiles = st.opts.projectFiles.value
    .filter((f) => f.assetKind === 'animation')
    .slice(0, 8)
  for (const f of animFiles) {
    if (seenFiles.has(f.filePath)) continue
    const res = await st.run(() => studioEditorApi.readProjectText(pid, f.filePath))
    if (res) out.push(...decodeBedrockAnimation(res.text).animations)
  }
  return out
}

async function applyAnimationTarget(
  st: MountedAnimState,
  target: { readonly filePath: string; readonly relativePath: string; readonly text: string },
  opts?: { readonly syncToMain?: boolean }
): Promise<void> {
  clearMountedSyncTimer(st)
  const decoded = decodeBedrockAnimation(target.text)
  st.mountedKind.value = 'animation'
  st.targetFilePath.value = target.filePath
  st.targetRelativePath.value = target.relativePath
  st.savedText.value = target.text
  st.currentText.value = target.text
  st.formatVersion.value = parseAnimationFormatVersion(target.text)
  st.clips.value = decoded.animations
  st.controllers.value = []
  st.shortNameBindings.value = {}
  st.undoStack.value = []
  st.redoStack.value = []
  st.localClipUndo.value = []
  st.localClipRedo.value = []
  st.hasPendingUnsavedEdits.value = false
  syncTimelineForClips(decoded.animations, st.opts.getTimeline, st.opts.updateTimeline)
  writePreviewPrefsEntry(st.opts.projectId.value, st.opts.hostRelativePath.value, {
    modelMountedAnim: { fileRelativePath: normalizePrefRelativePath(target.relativePath) }
  })
  if (opts?.syncToMain === false) {
    st.lastSyncedText = target.text
    st.lastSyncedSavedText = target.text
    st.lastSyncedPath = target.filePath
    return
  }
  await syncMainBufferIfChanged(st)
}

async function applyControllerTarget(
  st: MountedAnimState,
  pid: string,
  target: {
    readonly filePath: string
    readonly relativePath: string
    readonly text: string
    readonly syncToMain?: boolean
  }
): Promise<void> {
  clearMountedSyncTimer(st)
  const decoded = decodeBedrockControllers(target.text)
  const relatedClips = await resolveControllerRelatedClips(pid, st)
  const shortNames = extractControllerAnimRefs(decoded.controllers)
  st.mountedKind.value = 'controller'
  st.targetFilePath.value = target.filePath
  st.targetRelativePath.value = target.relativePath
  st.savedText.value = ''
  st.currentText.value = ''
  st.clips.value = relatedClips
  st.controllers.value = decoded.controllers
  st.shortNameBindings.value = autoMatchControllerShortNames({ shortNames, clips: relatedClips })
  st.undoStack.value = []
  st.redoStack.value = []
  st.localClipUndo.value = []
  st.localClipRedo.value = []
  st.hasPendingUnsavedEdits.value = false
  writePreviewPrefsEntry(st.opts.projectId.value, st.opts.hostRelativePath.value, {
    modelMountedAnim: { fileRelativePath: normalizePrefRelativePath(target.relativePath) }
  })
  if (target.syncToMain === false) {
    st.lastSyncedText = null
    st.lastSyncedSavedText = null
    st.lastSyncedPath = null
  } else {
    await syncMainBufferIfChanged(st)
  }
  st.opts.onSwitchToControllerMode?.()
}

function clearMountedTarget(st: MountedAnimState): void {
  st.mountedKind.value = 'none'
  st.targetFilePath.value = null
  st.targetRelativePath.value = null
  st.savedText.value = ''
  st.currentText.value = ''
  st.clips.value = []
  st.controllers.value = []
  st.shortNameBindings.value = {}
  st.undoStack.value = []
  st.redoStack.value = []
  st.localClipUndo.value = []
  st.localClipRedo.value = []
  st.hasPendingUnsavedEdits.value = false
  void syncMainBufferIfChanged(st)
}

async function saveMountedAnimFile(st: MountedAnimState): Promise<boolean> {
  const pid = st.opts.projectId.value
  const fp = st.targetFilePath.value
  if (!pid || !st.hasTarget.value || !fp) return false
  st.saving.value = true
  try {
    const encodedText = encodeBedrockAnimation(st.clips.value, {
      preserveJsonc: true,
      rawText: st.currentText.value,
      formatVersion: st.formatVersion.value
    }).text
    const res = await st.run(() =>
      studioEditorApi.saveAnimationFile({
        projectId: pid,
        filePath: fp,
        text: encodedText,
        hostTabId: st.opts.tabId.value
      })
    )
    if (!res) return false
    st.savedText.value = encodedText
    st.currentText.value = encodedText
    await syncMainBufferIfChanged(st, true)
    st.savedToast(st.targetRelativePath.value ?? res.relativePath)
    return true
  } finally {
    st.saving.value = false
  }
}

async function restoreDefaultMountedTarget(
  st: MountedAnimState,
  mountProjectAnimation: (fp: string) => Promise<boolean>
): Promise<void> {
  if (st.opts.hostAssetKind.value !== 'model') return clearMountedTarget(st)
  const snap = st.opts.mountedAnimSnapshot?.value
  if (snap) {
    hydrateMountedSnapshot(st, snap, parseAnimationFormatVersion(snap.currentText))
    return
  }
  const prefRel = readPreviewPrefsEntry(st.opts.projectId.value, st.opts.hostRelativePath.value)
    ?.modelMountedAnim?.fileRelativePath
  if (prefRel) {
    const norm = normalizePrefRelativePath(prefRel)
    const matched = st.opts.projectFiles.value.find(
      (f) => normalizePrefRelativePath(f.relativePath) === norm
    )
    if (matched && (await mountProjectAnimation(matched.filePath))) return
  }
  const firstCtx = st.opts.contextAnimations.value[0]
  if (firstCtx) await mountProjectAnimation(firstCtx.filePath)
  else clearMountedTarget(st)
}

function buildMountedActions(st: MountedAnimState) {
  const mountProjectAnimation = async (
    filePath: string,
    mountOpts?: { readonly syncToMain?: boolean }
  ): Promise<boolean> => {
    const pid = st.opts.projectId.value
    if (!pid || !filePath) return false
    const seq = (st.mountSeq ?? 0) + 1
    st.mountSeq = seq
    const res = await st.run(() => studioEditorApi.readProjectText(pid, filePath))
    if (!res || seq !== st.mountSeq) return false
    if (isControllerFile(res.filePath, res.text))
      await applyControllerTarget(st, pid, { ...res, syncToMain: mountOpts?.syncToMain })
    else await applyAnimationTarget(st, res, mountOpts)
    return true
  }
  return {
    mountProjectAnimation,
    createNewAnimationFile: async (input: {
      readonly packRoot: string
      readonly fileName: string
      readonly clipName?: string
    }) => {
      const pid = st.opts.projectId.value
      if (!pid) return null
      const res = await st.run(() =>
        studioEditorApi.createAnimationFile({
          projectId: pid,
          packRoot: input.packRoot,
          fileName: input.fileName,
          ...(input.clipName ? { clipName: input.clipName } : {})
        })
      )
      if (res) await applyAnimationTarget(st, res)
      return res ?? null
    },
    saveMountedAnimation: () => saveMountedAnimFile(st),
    flushSyncToMain: () => syncMainBufferIfChanged(st),
    cancelPendingSync: () => clearMountedSyncTimer(st),
    commitClips: (nextClips: readonly AnimationClip[]) => commitMountedClips(st, nextClips),
    applyExternalClips: (
      nextClips: readonly AnimationClip[],
      applyOpts?: { readonly pushUndo?: boolean }
    ) => applyExternalClipsToMounted(st, nextClips, applyOpts),
    commitControllers: (next: readonly AnimationController[]) => (st.controllers.value = next),
    undo: () => stepMountedHistory(st, 'undo'),
    redo: () => stepMountedHistory(st, 'redo'),
    clearTarget: () => clearMountedTarget(st),
    restoreDefaultForModel: () => restoreDefaultMountedTarget(st, mountProjectAnimation)
  }
}

function createInitialMountedState(opts: UseMountedAnimationOptions): MountedAnimState {
  const { t } = useI18n()
  const message = useMessage()
  const { run } = useRequest()
  const mountedKind = ref<'none' | 'animation' | 'controller'>('none')
  const targetFilePath = ref<string | null>(null)
  const savedText = ref('')
  const currentText = ref('')
  const undoStack = ref<readonly string[]>([])
  const redoStack = ref<readonly string[]>([])
  const localClipUndo = ref<readonly (readonly AnimationClip[])[]>([])
  const localClipRedo = ref<readonly (readonly AnimationClip[])[]>([])
  const hasTarget = computed(
    () => mountedKind.value === 'animation' && Boolean(targetFilePath.value)
  )
  const dirty = computed(() => hasTarget.value && currentText.value !== savedText.value)
  return {
    opts,
    run,
    savedToast: (name) =>
      message.success(t('studioEditor.modelAnim.mountedAnim.savedToast', { name })),
    mountedKind,
    targetFilePath,
    targetRelativePath: ref<string | null>(null),
    savedText,
    currentText,
    formatVersion: ref('1.8.0'),
    clips: shallowRef<readonly AnimationClip[]>([]),
    controllers: shallowRef<readonly AnimationController[]>([]),
    shortNameBindings: shallowRef<Readonly<Record<string, string>>>({}),
    hasPendingUnsavedEdits: ref(false),
    undoStack,
    redoStack,
    localClipUndo,
    localClipRedo,
    saving: ref(false),
    hasTarget,
    dirty,
    lastSyncedText: null,
    lastSyncedSavedText: null,
    lastSyncedPath: null,
    syncTimer: null,
    pendingSyncTabId: null
  }
}

/** 创建模型页签反向挂载动作编辑器，管理目标动作加载、新建、独立撤销重做与安全写盘。 */
export function useMountedAnimation(opts: UseMountedAnimationOptions) {
  const st = createInitialMountedState(opts)
  const actions = buildMountedActions(st)
  watch(
    () =>
      [
        opts.tabId.value,
        opts.hostAssetKind.value,
        opts.hostRelativePath.value,
        opts.mountedAnimSnapshot?.value
      ] as const,
    () => void actions.restoreDefaultForModel(),
    { immediate: true }
  )
  return {
    mountedKind: st.mountedKind,
    targetFilePath: st.targetFilePath,
    targetRelativePath: st.targetRelativePath,
    clips: st.clips,
    controllers: st.controllers,
    shortNameBindings: st.shortNameBindings,
    hasTarget: st.hasTarget,
    dirty: st.dirty,
    saving: st.saving,
    hasPendingUnsavedEdits: st.hasPendingUnsavedEdits,
    canUndo: computed(() =>
      st.hasTarget.value ? st.undoStack.value.length > 0 : st.localClipUndo.value.length > 0
    ),
    canRedo: computed(() =>
      st.hasTarget.value ? st.redoStack.value.length > 0 : st.localClipRedo.value.length > 0
    ),
    undoCount: computed(() =>
      st.hasTarget.value ? st.undoStack.value.length : st.localClipUndo.value.length
    ),
    ...actions
  }
}

export type UseMountedAnimationReturn = ReturnType<typeof useMountedAnimation>
