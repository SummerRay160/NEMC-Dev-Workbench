/** 骨骼物理元数据、Sidecar 持久化、单段弯折扩展、动作帧同步与导出组合式函数。 */
import {
  canExpandSingleSegmentBendRig,
  canSplitTorso as checkCanSplitTorso,
  expandSingleSegmentBendRig,
  inferRigPhysicsMeta,
  normalizeRigMeta,
  type AnimationClip,
  type ClipAudioBinding,
  type RigBoneRole,
  type RigJointLimit,
  type RigPhysicsMeta,
  type SceneDocument,
  type SingleSegmentBendConfig,
  type StanceBasePoseConfig,
  type Vec3
} from '@workbench/mc-model-anim-engine'
import { computed, onBeforeUnmount, ref, shallowRef, watch, type ComputedRef } from 'vue'
import { useI18n } from 'vue-i18n'
import type { RigSidecarSourceKey } from '../../../../../../../shared/dto/studio-editor'
import type { IkRigOverlayConfig } from '../viewport'
import {
  DEFAULT_BEND_CONFIG,
  DEFAULT_STANCE_BASE_POSE,
  lookupClipAudioBinding,
  resolveAudioClipStorageKey,
  resolveRigSidecarSourceKey,
  sanitizeAudioTrackMap,
  sanitizeBendConfig,
  serializeRigSourceKey
} from './rig-physics-helpers'
import {
  buildStanceBasePoseSetter,
  resolveActiveAssetIdentity,
  syncStanceAndSelectionOnDocChange
} from './rig-stance-sync'
import {
  applyExternalSidecarPatch,
  createBendGeoExporter,
  flushPendingRigSave,
  loadRigSidecarForSource,
  reloadRigSidecar,
  scheduleRigSidecarSave,
  type RigPhysicsState,
  type UseRigPhysicsOptions
} from './rig-sidecar-io'

export type { UseRigPhysicsOptions }

function createRigState(opts: UseRigPhysicsOptions): RigPhysicsState {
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

function updateChainPoleVector(
  meta: RigPhysicsMeta,
  chainId: string,
  poleVector: Vec3
): RigPhysicsMeta {
  return {
    ...meta,
    ikChains: meta.ikChains.map((ch) => (ch.id === chainId ? { ...ch, poleVector } : ch))
  }
}

function createIkFollowControls() {
  const torsoFollow = ref(false)
  const torsoFollowStiffness = ref(0.5)
  const headLookAt = ref(false)
  return {
    torsoFollow,
    torsoFollowStiffness,
    headLookAt,
    setTorsoFollow: (enabled: boolean): void => {
      torsoFollow.value = Boolean(enabled)
    },
    setTorsoFollowStiffness: (v: number): void => {
      if (Number.isFinite(v)) torsoFollowStiffness.value = Math.max(0, Math.min(1, v))
    },
    setHeadLookAt: (enabled: boolean): void => {
      headLookAt.value = Boolean(enabled)
    }
  }
}

function buildRigMetaMutations(
  st: RigPhysicsState,
  triggerSave: () => void,
  onResetFollow: () => void
) {
  return {
    autoDetectRig: (): void => {
      const doc = st.opts.sourceDoc.value
      if (!doc) return
      st.baseRigMeta.value = inferRigPhysicsMeta(doc, st.opts.profile.value ?? undefined)
      triggerSave()
    },
    resetRigMeta: (): void => {
      const doc = st.opts.sourceDoc.value
      st.bendConfig.value = { ...DEFAULT_BEND_CONFIG }
      st.stanceBasePose.value = { ...DEFAULT_STANCE_BASE_POSE, boneOffsets: {} }
      st.pinnedChainIds.value = new Set()
      st.fbikMode.value = false
      onResetFollow()
      st.baseRigMeta.value = doc
        ? inferRigPhysicsMeta(doc, st.opts.profile.value ?? undefined)
        : null
      triggerSave()
    },
    setBoneRole: (boneName: string, role: RigBoneRole): void => {
      const [meta, doc] = [st.baseRigMeta.value, st.opts.sourceDoc.value]
      if (!meta || !doc || !boneName) return
      const exists = Object.values(doc.nodes).some(
        (n) => n.kind === 'group' && n.name.toLowerCase() === boneName.toLowerCase()
      )
      if (!exists) return
      st.baseRigMeta.value = { ...meta, boneRoles: { ...meta.boneRoles, [boneName]: role } }
      triggerSave()
    },
    setJointLimit: (boneName: string, limit: RigJointLimit): void => {
      const meta = st.baseRigMeta.value
      if (!meta || !boneName) return
      st.baseRigMeta.value = { ...meta, jointLimits: { ...meta.jointLimits, [boneName]: limit } }
      triggerSave()
    },
    resetJointLimit: (boneName: string): void => {
      const [meta, doc] = [st.baseRigMeta.value, st.opts.sourceDoc.value]
      if (!meta || !doc || !boneName) return
      const inferred = inferRigPhysicsMeta(doc, st.opts.profile.value ?? undefined)
      const nextLimits = { ...meta.jointLimits }
      if (inferred.jointLimits[boneName]) nextLimits[boneName] = inferred.jointLimits[boneName]
      else delete nextLimits[boneName]
      st.baseRigMeta.value = { ...meta, jointLimits: nextLimits }
      triggerSave()
    }
  }
}

function buildBendAndIkMutations(st: RigPhysicsState, triggerSave: () => void) {
  return {
    setBendConfig: (patch: Partial<SingleSegmentBendConfig>): void => {
      st.bendConfig.value = sanitizeBendConfig({ ...st.bendConfig.value, ...patch })
      triggerSave()
    },
    setIkConfig: (patch: Partial<IkRigOverlayConfig>): void => {
      st.ikConfig.value = { ...st.ikConfig.value, ...patch }
    },
    setFbikMode: (enabled: boolean): void => {
      st.fbikMode.value = enabled
    },
    toggleChainPin: (chainId: string): void => {
      const next = new Set(st.pinnedChainIds.value)
      if (next.has(chainId)) next.delete(chainId)
      else next.add(chainId)
      st.pinnedChainIds.value = next
    },
    previewPoleVector: (chainId: string, poleVector: Vec3): void => {
      if (st.baseRigMeta.value) {
        st.baseRigMeta.value = updateChainPoleVector(st.baseRigMeta.value, chainId, poleVector)
      }
    },
    commitPoleVector: (chainId: string, poleVector: Vec3): void => {
      if (st.baseRigMeta.value) {
        st.baseRigMeta.value = updateChainPoleVector(st.baseRigMeta.value, chainId, poleVector)
        triggerSave()
      }
    }
  }
}

function bindSourceDocWatches(
  st: RigPhysicsState,
  ctx: {
    readonly sourceKey: ComputedRef<RigSidecarSourceKey | null>
    readonly sourceSig: ComputedRef<string>
  }
): void {
  watch(
    () => [st.opts.projectId.value, ctx.sourceSig.value] as const,
    ([pid]) => {
      void flushPendingRigSave(st)
      void loadRigSidecarForSource(st, {
        pid,
        sourceKey: ctx.sourceKey.value,
        doc: st.opts.sourceDoc.value
      })
    },
    { immediate: true }
  )
  watch(
    () => st.opts.sourceDoc.value,
    (doc) => {
      if (!doc) {
        st.baseRigMeta.value = null
        return
      }
      const curKey = `${st.opts.projectId.value ?? ''}::${ctx.sourceSig.value}`
      if (st.loadedCompositeKey !== curKey && ctx.sourceKey.value) {
        void flushPendingRigSave(st)
        void loadRigSidecarForSource(st, {
          pid: st.opts.projectId.value,
          sourceKey: ctx.sourceKey.value,
          doc
        })
        return
      }
      st.baseRigMeta.value = st.baseRigMeta.value
        ? normalizeRigMeta(doc, st.baseRigMeta.value).meta
        : inferRigPhysicsMeta(doc, st.opts.profile.value ?? undefined)
    }
  )
}

function bindRigWatches(
  st: RigPhysicsState,
  ctx: {
    readonly sourceKey: ComputedRef<RigSidecarSourceKey | null>
    readonly sourceSig: ComputedRef<string>
    readonly activeAssetIdentity: ComputedRef<string>
    readonly effectiveRenderDoc: ComputedRef<SceneDocument | null>
    readonly effectiveRenderMeta: ComputedRef<RigPhysicsMeta | null>
  }
): void {
  const lastAssetIdentity = { value: ctx.activeAssetIdentity.value }
  bindSourceDocWatches(st, ctx)
  watch(
    () => st.opts.combatFramesByClip.value,
    () => {
      const curKey = `${st.opts.projectId.value ?? ''}::${ctx.sourceSig.value}`
      if (!st.hydrating && st.loadedCompositeKey === curKey) {
        scheduleRigSidecarSave(st, () => ctx.sourceKey.value)
      }
    }
  )
  watch(ctx.effectiveRenderDoc, (nextDoc, prevDoc) => {
    syncStanceAndSelectionOnDocChange(
      st,
      {
        effectiveRenderMeta: ctx.effectiveRenderMeta,
        activeAssetIdentity: ctx.activeAssetIdentity,
        lastAssetIdentity
      },
      { nextDoc, prevDoc }
    )
  })
}

function createRigComputedCaps(st: RigPhysicsState, opts: UseRigPhysicsOptions) {
  const { t } = useI18n()
  const canExpandBend = computed(() =>
    Boolean(
      opts.sourceDoc.value &&
      st.baseRigMeta.value &&
      canExpandSingleSegmentBendRig(opts.sourceDoc.value, st.baseRigMeta.value, st.bendConfig.value)
    )
  )
  const canBend = computed(() => opts.submode.value === 'animation' && canExpandBend.value)
  const bendRequiresAnimMode = computed(
    () => opts.submode.value !== 'animation' && canExpandBend.value
  )
  const bendAvailableReason = computed(() => {
    if (canBend.value) return ''
    const key = bendRequiresAnimMode.value ? 'rigBendAnimModeOnly' : 'rigBendUnavailable'
    return t(`studioEditor.modelAnim.tools.${key}`)
  })
  const canSplitTorso = computed(() =>
    Boolean(
      opts.sourceDoc.value &&
      st.baseRigMeta.value &&
      checkCanSplitTorso(opts.sourceDoc.value, st.baseRigMeta.value)
    )
  )
  const bendExpansion = computed(() => {
    const doc = opts.sourceDoc.value
    const meta = st.baseRigMeta.value
    if (!doc || !meta || !st.bendConfig.value.enabled || opts.submode.value !== 'animation') {
      return { doc, rigMeta: meta, applied: false, addedBones: [] as readonly string[] }
    }
    return expandSingleSegmentBendRig(doc, meta, st.bendConfig.value)
  })
  return {
    canBend,
    bendRequiresAnimMode,
    bendAvailableReason,
    canSplitTorso,
    bendApplied: computed(() => bendExpansion.value.applied),
    effectiveRenderDoc: computed(() => bendExpansion.value.doc),
    effectiveRenderMeta: computed(() => bendExpansion.value.rigMeta)
  }
}

function createRigSources(opts: UseRigPhysicsOptions) {
  const sourceKey = computed(() =>
    resolveRigSidecarSourceKey({
      canEditModel: opts.canEditModel.value,
      activeRelativePath: opts.activeRelativePath.value,
      resolvedModelRelativePath: opts.resolvedModelRelativePath.value,
      rigSource: opts.rigSource.value,
      externalModelText: opts.externalModelText.value
    })
  )
  const sourceSig = computed(() => serializeRigSourceKey(sourceKey.value))
  const activeAssetIdentity = computed(() =>
    resolveActiveAssetIdentity({
      projectId: opts.projectId.value,
      sourceSig: sourceSig.value,
      sourceDoc: opts.sourceDoc.value
    })
  )
  return { sourceKey, sourceSig, activeAssetIdentity }
}

function createClipAudioTrackSetter(
  st: RigPhysicsState,
  opts: UseRigPhysicsOptions,
  triggerSave: () => void
) {
  return (clip: AnimationClip | null, binding: ClipAudioBinding | null): void => {
    const key = clip ? resolveAudioClipStorageKey(clip.name || clip.id, opts.clips.value) : ''
    if (!key) return
    const entries = Object.entries(st.audioTrackByClip.value).filter(
      ([k]) => k !== key && k !== clip?.id
    )
    const next = Object.fromEntries(entries) as Record<string, ClipAudioBinding>
    if (binding) Object.assign(next, sanitizeAudioTrackMap({ [key]: binding }, opts.clips.value))
    st.audioTrackByClip.value = next
    triggerSave()
  }
}

/** 创建模型装配物理、IK 叠层控制、Sidecar 读写与单段弯折状态控制器。 */
export function useRigPhysics(opts: UseRigPhysicsOptions) {
  const st = createRigState(opts)
  const follow = createIkFollowControls()
  const { sourceKey, sourceSig, activeAssetIdentity } = createRigSources(opts)
  const caps = createRigComputedCaps(st, opts)
  const triggerSave = () => scheduleRigSidecarSave(st, () => sourceKey.value)

  bindRigWatches(st, {
    sourceKey,
    sourceSig,
    activeAssetIdentity,
    effectiveRenderDoc: caps.effectiveRenderDoc,
    effectiveRenderMeta: caps.effectiveRenderMeta
  })
  onBeforeUnmount(() => void flushPendingRigSave(st))

  return {
    sourceKey,
    activeAssetIdentity,
    baseRigMeta: st.baseRigMeta,
    ...caps,
    bendConfig: st.bendConfig,
    stanceBasePose: st.stanceBasePose,
    setStanceBasePose: buildStanceBasePoseSetter(st, caps, triggerSave),
    ikConfig: st.ikConfig,
    pinnedChainIds: st.pinnedChainIds,
    fbikMode: st.fbikMode,
    ...follow,
    clampedBones: st.clampedBones,
    activeIkHandleKey: st.activeIkHandleKey,
    storageMode: st.storageMode,
    loadingSidecar: st.loadingSidecar,
    exportingBendGeo: st.exportingBendGeo,
    audioTrackByClip: st.audioTrackByClip,
    getClipAudioTrack: (clip: AnimationClip | null): ClipAudioBinding | null =>
      lookupClipAudioBinding(st.audioTrackByClip.value, clip),
    setClipAudioTrack: createClipAudioTrackSetter(st, opts, triggerSave),
    switchToAnimationMode: (): void => {
      opts.submode.value = 'animation'
    },
    ...buildRigMetaMutations(st, triggerSave, () => {
      follow.torsoFollow.value = false
      follow.torsoFollowStiffness.value = 0.5
      follow.headLookAt.value = false
    }),
    ...buildBendAndIkMutations(st, triggerSave),
    reloadSidecar: () =>
      reloadRigSidecar(st, {
        pid: opts.projectId.value,
        sourceKey: sourceKey.value,
        doc: opts.sourceDoc.value
      }),
    flushPendingSave: () => flushPendingRigSave(st),
    applyExternalSidecar: (patch: {
      readonly bendConfig?: SingleSegmentBendConfig | null
      readonly stanceBasePose?: StanceBasePoseConfig | null
    }) => applyExternalSidecarPatch(st, patch),
    exportBendGeo: createBendGeoExporter(st, sourceKey)
  }
}

export type UseRigPhysicsReturn = ReturnType<typeof useRigPhysics>
