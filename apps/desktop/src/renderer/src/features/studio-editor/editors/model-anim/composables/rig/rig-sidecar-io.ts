/** 骨骼物理 Sidecar 加载、防抖快照保存与 .bend.geo.json 导出 I/O 逻辑。 */
import {
  buildBendGeoDocument,
  encodeBedrockGeo,
  inferRigPhysicsMeta,
  normalizeRigMeta,
  type AnimationClip,
  type ClipAudioBinding,
  type ModelFormatProfile,
  type PoseLibraryEntry,
  type RigCombatFrame,
  type RigPhysicsMeta,
  type RigSidecarDocument,
  type SceneDocument,
  type SingleSegmentBendConfig,
  type StanceBasePoseConfig
} from '@workbench/mc-model-anim-engine'
import { isOk } from '@workbench/shared'
import { useMessage } from 'naive-ui'
import { ref, shallowRef, type ComputedRef, type Ref } from 'vue'
import { useI18n } from 'vue-i18n'
import type {
  EditorSubmode,
  RigSidecarSourceKey
} from '../../../../../../../../shared/dto/studio-editor'
import { useConfirm } from '../../../../../../composables/use-confirm'
import { useRequest } from '../../../../../../composables/use-request'
import { studioEditorApi } from '../../../../studio-editor-api'
import type { IkRigOverlayConfig } from '../../viewport'
import {
  buildSidecarPayload,
  DEFAULT_BEND_CONFIG,
  DEFAULT_STANCE_BASE_POSE,
  resolveDefaultBendGeoTargetPath,
  resolveEffectiveDeformationMode,
  sanitizeAudioTrackMap,
  sanitizeBendConfig,
  sanitizeStanceBasePose,
  serializeRigSourceKey,
  type PreviewRigSourceLike
} from './rig-sidecar-codec'

export interface UseRigPhysicsOptions {
  readonly projectId: Ref<string | null>
  readonly submode: Ref<EditorSubmode>
  readonly sourceDoc: ComputedRef<SceneDocument | null>
  readonly profile: ComputedRef<ModelFormatProfile | null>
  readonly clips: ComputedRef<readonly AnimationClip[]>
  readonly canEditModel: ComputedRef<boolean>
  readonly activeRelativePath: ComputedRef<string | null>
  readonly resolvedModelRelativePath: ComputedRef<string | null>
  readonly rigSource: ComputedRef<PreviewRigSourceLike>
  readonly externalModelText: ComputedRef<string | null>
  readonly getSelectedNodeIds: () => readonly string[]
  readonly onSelectNodes: (ids: readonly string[]) => void
  readonly combatFramesByClip: ComputedRef<Readonly<Record<string, readonly RigCombatFrame[]>>>
  readonly hydrateCombatFrames: (
    map: Readonly<Record<string, readonly RigCombatFrame[]>>,
    clips?: readonly AnimationClip[]
  ) => void
  readonly exportCombatFramesMap: (
    clips?: readonly AnimationClip[]
  ) => Readonly<Record<string, readonly RigCombatFrame[]>>
}

interface PendingRigSaveSnapshot {
  readonly projectId: string | null
  readonly sourceKey: RigSidecarSourceKey
  readonly sidecar: RigSidecarDocument
}

export interface RigPhysicsState {
  readonly opts: UseRigPhysicsOptions
  readonly baseRigMeta: Ref<RigPhysicsMeta | null>
  readonly bendConfig: Ref<SingleSegmentBendConfig>
  readonly stanceBasePose: Ref<StanceBasePoseConfig>
  readonly ikConfig: Ref<IkRigOverlayConfig>
  readonly pinnedChainIds: Ref<Set<string>>
  readonly fbikMode: Ref<boolean>
  readonly clampedBones: Ref<Set<string>>
  readonly activeIkHandleKey: Ref<string | null>
  readonly storageMode: Ref<'project_sidecar' | 'memory_only'>
  readonly loadingSidecar: Ref<boolean>
  readonly exportingBendGeo: Ref<boolean>
  readonly audioTrackByClip: Ref<Readonly<Record<string, ClipAudioBinding>>>
  poseLibrary?: readonly PoseLibraryEntry[] | undefined
  loadSeq: number
  hydrating: boolean
  loadedCompositeKey: string
  saveTimer: ReturnType<typeof setTimeout> | null
  pendingSave: PendingRigSaveSnapshot | null
}

export function createRigState(opts: UseRigPhysicsOptions): RigPhysicsState {
  return {
    opts,
    baseRigMeta: shallowRef<RigPhysicsMeta | null>(null),
    bendConfig: ref<SingleSegmentBendConfig>({ ...DEFAULT_BEND_CONFIG }),
    stanceBasePose: ref<StanceBasePoseConfig>({ ...DEFAULT_STANCE_BASE_POSE, boneOffsets: {} }),
    ikConfig: ref<IkRigOverlayConfig>({
      ikEnabled: false,
      showPoleVectors: true,
      showJointLimits: true
    }),
    pinnedChainIds: ref<Set<string>>(new Set()),
    fbikMode: ref(false),
    clampedBones: ref<Set<string>>(new Set()),
    activeIkHandleKey: ref<string | null>(null),
    storageMode: ref<'project_sidecar' | 'memory_only'>('memory_only'),
    loadingSidecar: ref(false),
    exportingBendGeo: ref(false),
    audioTrackByClip: ref<Readonly<Record<string, ClipAudioBinding>>>({}),
    poseLibrary: undefined,
    loadSeq: 0,
    hydrating: false,
    loadedCompositeKey: '',
    saveTimer: null,
    pendingSave: null
  }
}

const SAVE_DEBOUNCE_MS = 280

function cancelPendingRigSave(st: RigPhysicsState): void {
  if (st.saveTimer !== null) {
    clearTimeout(st.saveTimer)
    st.saveTimer = null
  }
  st.pendingSave = null
}

export async function flushPendingRigSave(st: RigPhysicsState): Promise<void> {
  if (st.saveTimer !== null) {
    clearTimeout(st.saveTimer)
    st.saveTimer = null
  }
  const pending = st.pendingSave
  if (!pending) return
  st.pendingSave = null
  await flushSidecarSave(st, pending)
}

async function flushSidecarSave(st: RigPhysicsState, ctx: PendingRigSaveSnapshot): Promise<void> {
  const res = await studioEditorApi.saveRigMeta({
    projectId: ctx.projectId,
    sourceKey: ctx.sourceKey,
    sidecar: ctx.sidecar
  })
  const expectedKey = `${ctx.projectId ?? ''}::${serializeRigSourceKey(ctx.sourceKey)}`
  if (isOk(res) && st.loadedCompositeKey === expectedKey) {
    st.storageMode.value = res.value.storageMode
  }
}

export function scheduleRigSidecarSave(
  st: RigPhysicsState,
  getKey: () => RigSidecarSourceKey | null
): void {
  cancelPendingRigSave(st)
  if (st.hydrating || !st.baseRigMeta.value) return
  const key = getKey()
  const pid = st.opts.projectId.value
  if (!key) return
  const basePayload = buildSidecarPayload({
    sourceKey: key,
    rigMeta: st.baseRigMeta.value,
    bendConfig: st.bendConfig.value,
    stanceBasePose: st.stanceBasePose.value,
    combatFramesByClip: st.opts.exportCombatFramesMap(st.opts.clips.value),
    audioTrackByClip: sanitizeAudioTrackMap(st.audioTrackByClip.value, st.opts.clips.value)
  })
  const sidecar =
    st.poseLibrary && st.poseLibrary.length > 0
      ? { ...basePayload, poseLibrary: st.poseLibrary }
      : basePayload
  st.pendingSave = { projectId: pid, sourceKey: key, sidecar }
  const capturedState = st
  st.saveTimer = setTimeout(() => {
    capturedState.saveTimer = null
    const pending = capturedState.pendingSave
    capturedState.pendingSave = null
    if (pending) void flushSidecarSave(capturedState, pending)
  }, SAVE_DEBOUNCE_MS)
}

function applyLoadedSidecar(
  st: RigPhysicsState,
  doc: SceneDocument,
  ctx: {
    readonly pid: string | null
    readonly compositeKey: string
    readonly sidecar: RigSidecarDocument | null
  }
): void {
  if (ctx.sidecar) {
    st.baseRigMeta.value = normalizeRigMeta(doc, ctx.sidecar.rigMeta).meta
    st.bendConfig.value = sanitizeBendConfig(ctx.sidecar.bendConfig)
    st.stanceBasePose.value = sanitizeStanceBasePose(ctx.sidecar.stanceBasePose)
    st.opts.hydrateCombatFrames(ctx.sidecar.combatFramesByClip ?? {}, st.opts.clips.value)
    st.audioTrackByClip.value = sanitizeAudioTrackMap(
      ctx.sidecar.audioTrackByClip,
      st.opts.clips.value
    )
    st.poseLibrary = ctx.sidecar.poseLibrary
    st.storageMode.value = ctx.pid ? 'project_sidecar' : 'memory_only'
  } else {
    st.baseRigMeta.value = inferRigPhysicsMeta(doc, st.opts.profile.value ?? undefined)
    st.bendConfig.value = { ...DEFAULT_BEND_CONFIG }
    st.stanceBasePose.value = { ...DEFAULT_STANCE_BASE_POSE, boneOffsets: {} }
    st.opts.hydrateCombatFrames({}, st.opts.clips.value)
    st.audioTrackByClip.value = {}
    st.poseLibrary = undefined
    st.storageMode.value = 'memory_only'
  }
  st.loadedCompositeKey = ctx.compositeKey
}

export async function loadRigSidecarForSource(
  st: RigPhysicsState,
  ctx: {
    readonly pid: string | null
    readonly sourceKey: RigSidecarSourceKey | null
    readonly doc: SceneDocument | null
  },
  expectedSeq?: number
): Promise<void> {
  const seq = expectedSeq ?? ++st.loadSeq
  const compositeKey = `${ctx.pid ?? ''}::${serializeRigSourceKey(ctx.sourceKey)}`
  st.pinnedChainIds.value = new Set()
  st.clampedBones.value = new Set()
  st.activeIkHandleKey.value = null
  if (!ctx.doc) {
    st.baseRigMeta.value = null
    st.bendConfig.value = { ...DEFAULT_BEND_CONFIG }
    st.stanceBasePose.value = { ...DEFAULT_STANCE_BASE_POSE, boneOffsets: {} }
    st.audioTrackByClip.value = {}
    st.poseLibrary = undefined
    st.loadedCompositeKey = ''
    return
  }
  if (!ctx.sourceKey) {
    st.baseRigMeta.value = inferRigPhysicsMeta(ctx.doc, st.opts.profile.value ?? undefined)
    st.bendConfig.value = { ...DEFAULT_BEND_CONFIG }
    st.stanceBasePose.value = { ...DEFAULT_STANCE_BASE_POSE, boneOffsets: {} }
    st.audioTrackByClip.value = {}
    st.poseLibrary = undefined
    st.loadedCompositeKey = ''
    return
  }
  st.loadingSidecar.value = true
  try {
    const res = await studioEditorApi.loadRigMeta({ projectId: ctx.pid, sourceKey: ctx.sourceKey })
    if (seq !== st.loadSeq) return
    st.hydrating = true
    const sidecar = isOk(res) && res.value.found ? res.value.sidecar : null
    applyLoadedSidecar(st, ctx.doc, { pid: ctx.pid, compositeKey, sidecar })
  } finally {
    if (seq === st.loadSeq) {
      st.hydrating = false
      st.loadingSidecar.value = false
    }
  }
}

export async function reloadRigSidecar(
  st: RigPhysicsState,
  ctx: {
    readonly pid: string | null
    readonly sourceKey: RigSidecarSourceKey | null
    readonly doc: SceneDocument | null
  }
): Promise<void> {
  cancelPendingRigSave(st)
  await loadRigSidecarForSource(st, ctx)
}

export function applyExternalSidecarPatch(
  st: RigPhysicsState,
  patch: {
    readonly bendConfig?: SingleSegmentBendConfig | null
    readonly stanceBasePose?: StanceBasePoseConfig | null
  }
): void {
  const prevHydrating = st.hydrating
  st.hydrating = true
  try {
    if (patch.bendConfig) st.bendConfig.value = sanitizeBendConfig(patch.bendConfig)
    if (patch.stanceBasePose) st.stanceBasePose.value = sanitizeStanceBasePose(patch.stanceBasePose)
  } finally {
    st.hydrating = prevHydrating
  }
}

async function confirmAndSwitchFromDqs(opts: {
  readonly st: RigPhysicsState
  readonly sourceKey: ComputedRef<RigSidecarSourceKey | null>
  readonly confirm: ReturnType<typeof useConfirm>
  readonly t: (key: string) => string
}): Promise<boolean> {
  const { st, sourceKey, confirm, t } = opts
  if (resolveEffectiveDeformationMode(st.bendConfig.value) !== 'flexible_dqs') return true
  const okSwitch = await confirm({
    tone: 'warning',
    title: t('studioEditor.modelAnim.tools.bendExportDqsSwitchTitle'),
    content: t('studioEditor.modelAnim.tools.bendExportDqsSwitchDesc'),
    positiveText: t('studioEditor.modelAnim.tools.bendExportDqsSwitchConfirm')
  })
  if (!okSwitch) return false
  st.bendConfig.value = sanitizeBendConfig({
    ...st.bendConfig.value,
    deformationMode: 'rigid_approx'
  })
  scheduleRigSidecarSave(st, () => sourceKey.value)
  return true
}

async function writeBendGeoWithOverwrite(ctx: {
  readonly projectId: string
  readonly targetRelativePath: string
  readonly content: string
  readonly confirm: ReturnType<typeof useConfirm>
  readonly t: (key: string, params?: Record<string, unknown>) => string
}) {
  let res = await studioEditorApi.exportBendGeo({
    projectId: ctx.projectId,
    targetRelativePath: ctx.targetRelativePath,
    content: ctx.content
  })
  if (!isOk(res) && res.code === 'editor_file_already_exists') {
    const okOverwrite = await ctx.confirm({
      title: ctx.t('studioEditor.modelAnim.tools.bendExportOverwriteTitle'),
      content: ctx.t('studioEditor.modelAnim.tools.bendExportOverwriteDesc', {
        path: ctx.targetRelativePath
      }),
      positiveText: ctx.t('studioEditor.modelAnim.tools.bendExportOverwriteBtn')
    })
    if (!okOverwrite) return null
    res = await studioEditorApi.exportBendGeo({
      projectId: ctx.projectId,
      targetRelativePath: ctx.targetRelativePath,
      content: ctx.content,
      overwrite: true
    })
  }
  return res
}

export function createBendGeoExporter(
  st: RigPhysicsState,
  sourceKey: ComputedRef<RigSidecarSourceKey | null>
) {
  const { t } = useI18n()
  const message = useMessage()
  const confirm = useConfirm()
  const { failureText } = useRequest()
  return async (explicitPath?: string): Promise<string | null> => {
    const pid = st.opts.projectId.value
    const doc = st.opts.sourceDoc.value
    const meta = st.baseRigMeta.value
    if (!pid || !doc || !meta || st.exportingBendGeo.value) return null
    st.exportingBendGeo.value = true
    try {
      const canExport = await confirmAndSwitchFromDqs({ st, sourceKey, confirm, t })
      if (!canExport) return null
      const targetRelativePath =
        explicitPath || resolveDefaultBendGeoTargetPath(sourceKey.value, doc)
      const content = encodeBedrockGeo(buildBendGeoDocument(doc, meta, st.bendConfig.value)).text
      const res = await writeBendGeoWithOverwrite({
        projectId: pid,
        targetRelativePath,
        content,
        confirm,
        t
      })
      if (!res) return null
      if (isOk(res)) {
        message.success(
          t('studioEditor.modelAnim.tools.bendExportSuccess', { path: res.value.relativePath })
        )
        return res.value.relativePath
      }
      const err = failureText(res)
      if (err) message.error(err)
      return null
    } finally {
      st.exportingBendGeo.value = false
    }
  }
}
