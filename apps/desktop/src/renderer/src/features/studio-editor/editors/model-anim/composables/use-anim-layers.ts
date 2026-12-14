/** 动作效率工具与叠加层会话状态：按 tabId 隔离战斗帧、增量层、姿态库、区间编辑与 Tween 状态。 */
import {
  applyIntervalEdit,
  applyPoseLibraryEntry,
  applyTweenBias,
  bakeAdditiveLayer,
  captureClipPoseSnapshot,
  type AnimationBlendLayer,
  type AnimationClip,
  type BoneChannel,
  type EulerOrder,
  type InterpolationMode,
  type IntervalDecayMode,
  type ModelFormatProfile,
  type PoseLibraryEntry,
  type RigCombatFrame,
  type SceneDocument,
  type Vec3
} from '@workbench/mc-model-anim-engine'
import { computed, ref, type ComputedRef, type Ref } from 'vue'
import type { MotionTrailOverlayConfig, OnionSkinOverlayConfig } from '../viewport'

export interface AdditiveLayerEntry {
  readonly id: string
  readonly clipId: string
  readonly name: string
  readonly weight: number
  readonly muted: boolean
  readonly solo: boolean
}

export interface IntervalEditState {
  readonly enabled: boolean
  readonly decayMode: IntervalDecayMode
  readonly startTime: number
  readonly endTime: number
  readonly delta: Vec3
  readonly sigma: number
}

interface TabAnimLayerBucket {
  readonly combatFramesByClip: Record<string, readonly RigCombatFrame[]>
  readonly additiveLayers: readonly AdditiveLayerEntry[]
  readonly poseLibrary: readonly PoseLibraryEntry[]
  readonly intervalEdit: IntervalEditState
  readonly tweenBias: number
  readonly trailConfig: MotionTrailOverlayConfig
  readonly onionConfig: OnionSkinOverlayConfig
  readonly unlockTrailPosition: boolean
}

interface BucketAccess {
  readonly bucket: ComputedRef<TabAnimLayerBucket>
  readonly patch: (p: Partial<TabAnimLayerBucket>) => void
}

const POSE_STORAGE_KEY = 'nw.modelAnim.poseLibrary.v1'
let layerSeq = 0

function loadPersistedPoses(): readonly PoseLibraryEntry[] {
  try {
    const raw = globalThis.localStorage?.getItem(POSE_STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? (parsed as PoseLibraryEntry[]) : []
  } catch {
    return []
  }
}

function persistPoses(entries: readonly PoseLibraryEntry[]): void {
  try {
    globalThis.localStorage?.setItem(POSE_STORAGE_KEY, JSON.stringify(entries.slice(0, 64)))
  } catch {
    // 忽略存储配额或无宿主环境异常
  }
}

function createDefaultBucket(poses: readonly PoseLibraryEntry[]): TabAnimLayerBucket {
  return {
    combatFramesByClip: {},
    additiveLayers: [],
    poseLibrary: poses,
    intervalEdit: {
      enabled: false,
      decayMode: 'cosine',
      startTime: 0,
      endTime: 1,
      delta: [0, 0, 0],
      sigma: 0.25
    },
    tweenBias: 0,
    trailConfig: { enabled: false, showDots: true, showTangents: true },
    onionConfig: {
      enabled: false,
      preCount: 2,
      postCount: 2,
      frameStep: 1,
      wireframe: false,
      fps: 30
    },
    unlockTrailPosition: false
  }
}

function buildIntervalTweenOps(acc: BucketAccess) {
  const setIntervalEdit = (patch: Partial<IntervalEditState>): void =>
    acc.patch({ intervalEdit: { ...acc.bucket.value.intervalEdit, ...patch } })

  const runIntervalEdit = (
    clip: AnimationClip,
    opts?: {
      readonly boneNames?: readonly string[]
      readonly channel?: BoneChannel
      readonly centerTime?: number
    }
  ): AnimationClip => {
    const st = acc.bucket.value.intervalEdit
    const startTime = Math.min(st.startTime, st.endTime)
    const endTime = Math.max(st.startTime, st.endTime)
    return applyIntervalEdit(clip, {
      boneNames: opts?.boneNames,
      channel: opts?.channel,
      centerTime: opts?.centerTime ?? (startTime + endTime) * 0.5,
      startTime,
      endTime,
      delta: st.delta,
      decayMode: st.decayMode,
      sigma: st.sigma
    })
  }

  const setTweenBias = (bias: number): void =>
    acc.patch({ tweenBias: Math.max(-1, Math.min(1, bias)) })

  const previewTween = (
    clip: AnimationClip,
    opts: {
      readonly boneName: string
      readonly channel: BoneChannel
      readonly time: number
      readonly interpolation?: InterpolationMode
    }
  ): AnimationClip => applyTweenBias(clip, { ...opts, bias: acc.bucket.value.tweenBias })

  const commitTween = (
    clip: AnimationClip,
    opts: {
      readonly boneName: string
      readonly channel: BoneChannel
      readonly time: number
      readonly interpolation?: InterpolationMode
    }
  ): AnimationClip => {
    const next = previewTween(clip, opts)
    acc.patch({ tweenBias: 0 })
    return next
  }

  return { setIntervalEdit, runIntervalEdit, setTweenBias, previewTween, commitTween }
}

function buildActiveBlendLayers(
  baseClip: AnimationClip,
  entries: readonly AdditiveLayerEntry[],
  ctx: { readonly allClips: readonly AnimationClip[]; readonly timeSec: number }
): readonly AnimationBlendLayer[] {
  if (entries.length === 0) return []
  const hasSolo = entries.some((e) => e.solo && !e.muted)
  const active = entries.filter((e) => !e.muted && (!hasSolo || e.solo) && e.weight > 0)
  if (active.length === 0) return []
  const layers: AnimationBlendLayer[] = [{ clip: baseClip, timeSec: ctx.timeSec, weight: 1 }]
  for (const entry of active) {
    const target = ctx.allClips.find((c) => c.id === entry.clipId)
    if (target)
      layers.push({ clip: target, timeSec: ctx.timeSec, weight: entry.weight, additive: true })
  }
  return layers.length > 1 ? layers : []
}

function buildAdditiveLayerOps(acc: BucketAccess) {
  const addAdditiveLayer = (clipId: string, name?: string): AdditiveLayerEntry => {
    layerSeq += 1
    const entry: AdditiveLayerEntry = {
      id: `add_layer_${layerSeq}`,
      clipId,
      name: name ?? clipId,
      weight: 1,
      muted: false,
      solo: false
    }
    acc.patch({ additiveLayers: [...acc.bucket.value.additiveLayers, entry] })
    return entry
  }

  const updateAdditiveLayer = (layerId: string, patch: Partial<AdditiveLayerEntry>): void => {
    acc.patch({
      additiveLayers: acc.bucket.value.additiveLayers.map((l) =>
        l.id === layerId ? { ...l, ...patch } : l
      )
    })
  }

  const removeAdditiveLayer = (layerId: string): void => {
    acc.patch({ additiveLayers: acc.bucket.value.additiveLayers.filter((l) => l.id !== layerId) })
  }

  const resolveBlendLayers = (
    baseClip: AnimationClip,
    allClips: readonly AnimationClip[],
    timeSec: number
  ): readonly AnimationBlendLayer[] =>
    buildActiveBlendLayers(baseClip, acc.bucket.value.additiveLayers, { allClips, timeSec })

  const bakeLayer = (
    baseClip: AnimationClip,
    opts: {
      readonly layerId: string
      readonly allClips: readonly AnimationClip[]
      readonly sampleFps?: number
      readonly eulerOrder?: EulerOrder
    }
  ): AnimationClip | null => {
    const entry = acc.bucket.value.additiveLayers.find((l) => l.id === opts.layerId)
    const addClip = entry ? opts.allClips.find((c) => c.id === entry.clipId) : undefined
    if (!entry || !addClip) return null
    const baked = bakeAdditiveLayer(baseClip, addClip, {
      weight: entry.weight,
      sampleFps: opts.sampleFps,
      eulerOrder: opts.eulerOrder
    })
    removeAdditiveLayer(opts.layerId)
    return baked
  }

  return {
    addAdditiveLayer,
    updateAdditiveLayer,
    removeAdditiveLayer,
    resolveBlendLayers,
    bakeLayer
  }
}

function buildPoseLibraryOps(acc: BucketAccess) {
  const capturePose = (
    clip: AnimationClip,
    timeSec: number,
    opts?: {
      readonly name?: string
      readonly boneNames?: readonly string[]
      readonly doc?: SceneDocument
      readonly profile?: ModelFormatProfile
      readonly vars?: Readonly<Record<string, number>>
    }
  ): PoseLibraryEntry => {
    const entry = captureClipPoseSnapshot(clip, timeSec, {
      id: `pose_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: opts?.name,
      boneNames: opts?.boneNames,
      doc: opts?.doc,
      profile: opts?.profile,
      variables: opts?.vars
    })
    const nextList = [...acc.bucket.value.poseLibrary, entry]
    acc.patch({ poseLibrary: nextList })
    persistPoses(nextList)
    return entry
  }

  const applyPose = (
    clip: AnimationClip,
    poseId: string,
    opts: { readonly timeSec: number; readonly mirror?: boolean; readonly blend?: number }
  ): AnimationClip => {
    const entry = acc.bucket.value.poseLibrary.find((p) => p.id === poseId)
    return entry ? applyPoseLibraryEntry(clip, entry, opts) : clip
  }

  const removePose = (poseId: string): void => {
    const nextList = acc.bucket.value.poseLibrary.filter((p) => p.id !== poseId)
    acc.patch({ poseLibrary: nextList })
    persistPoses(nextList)
  }

  return { capturePose, applyPose, removePose }
}

function resolveClipStorageKey(key: string, clips?: readonly AnimationClip[]): string {
  if (!clips?.length) return key
  const matched = clips.find((c) => c.name === key || c.id === key)
  return matched ? matched.name || matched.id : key
}

function createSafeRecord<T>(source?: Readonly<Record<string, T>>): Record<string, T> {
  const out = Object.create(null) as Record<string, T>
  if (source) {
    for (const key of Object.keys(source)) {
      Object.defineProperty(out, key, {
        value: source[key],
        enumerable: true,
        writable: true,
        configurable: true
      })
    }
  }
  return out
}

function buildCombatFramesOps(acc: BucketAccess) {
  return {
    combatFramesByClip: computed(() => acc.bucket.value.combatFramesByClip),
    getCombatFrames: (clipKey: string): readonly RigCombatFrame[] =>
      Object.hasOwn(acc.bucket.value.combatFramesByClip, clipKey)
        ? acc.bucket.value.combatFramesByClip[clipKey]!
        : [],
    setCombatFrames: (clipKey: string, frames: readonly RigCombatFrame[]): void => {
      const next = createSafeRecord(acc.bucket.value.combatFramesByClip)
      Object.defineProperty(next, clipKey, {
        value: frames,
        enumerable: true,
        writable: true,
        configurable: true
      })
      acc.patch({ combatFramesByClip: next })
    },
    hydrateCombatFrames: (
      map: Readonly<Record<string, readonly RigCombatFrame[]>>,
      clips?: readonly AnimationClip[]
    ): void => {
      const next = createSafeRecord<readonly RigCombatFrame[]>()
      for (const [k, frames] of Object.entries(map)) {
        Object.defineProperty(next, resolveClipStorageKey(k, clips), {
          value: [...frames],
          enumerable: true,
          writable: true,
          configurable: true
        })
      }
      acc.patch({ combatFramesByClip: next })
    },
    exportCombatFramesMap: (
      clips?: readonly AnimationClip[]
    ): Readonly<Record<string, readonly RigCombatFrame[]>> => {
      const out: Record<string, readonly RigCombatFrame[]> = {}
      for (const [k, frames] of Object.entries(acc.bucket.value.combatFramesByClip)) {
        if (frames.length === 0) continue
        Object.defineProperty(out, resolveClipStorageKey(k, clips), {
          value: frames.map((f) => ({
            id: f.id,
            kind: f.kind,
            startTime: f.startTime,
            endTime: f.endTime,
            label: f.label
          })),
          enumerable: true,
          writable: true,
          configurable: true
        })
      }
      return out
    }
  }
}

/** 创建按标签页隔离的动作效率工具与视口叠加层状态管理器。 */
export function useAnimLayers(tabId: Ref<string>) {
  const buckets = ref<Map<string, TabAnimLayerBucket>>(new Map())

  const ensureBucket = (id: string): TabAnimLayerBucket => {
    const existing = buckets.value.get(id)
    if (existing) return existing
    const created = createDefaultBucket(loadPersistedPoses())
    const next = new Map(buckets.value)
    next.set(id, created)
    buckets.value = next
    return created
  }

  const patch = (p: Partial<TabAnimLayerBucket>): void => {
    const id = tabId.value
    const next = new Map(buckets.value)
    next.set(id, { ...ensureBucket(id), ...p })
    buckets.value = next
  }

  const bucket = computed<TabAnimLayerBucket>(() => ensureBucket(tabId.value))
  const acc: BucketAccess = { bucket, patch }

  return {
    additiveLayers: computed(() => bucket.value.additiveLayers),
    poseLibrary: computed(() => bucket.value.poseLibrary),
    intervalEdit: computed(() => bucket.value.intervalEdit),
    tweenBias: computed(() => bucket.value.tweenBias),
    trailConfig: computed(() => bucket.value.trailConfig),
    onionConfig: computed(() => bucket.value.onionConfig),
    unlockTrailPosition: computed(() => bucket.value.unlockTrailPosition),
    ...buildCombatFramesOps(acc),
    ...buildIntervalTweenOps(acc),
    ...buildAdditiveLayerOps(acc),
    ...buildPoseLibraryOps(acc),
    setTrailConfig: (p: Partial<MotionTrailOverlayConfig>): void =>
      patch({ trailConfig: { ...bucket.value.trailConfig, ...p } }),
    setOnionConfig: (p: Partial<OnionSkinOverlayConfig>): void =>
      patch({ onionConfig: { ...bucket.value.onionConfig, ...p } }),
    setUnlockTrailPosition: (unlocked: boolean): void => patch({ unlockTrailPosition: unlocked }),
    releaseTab: (id: string): void => {
      if (!buckets.value.has(id)) return
      const next = new Map(buckets.value)
      next.delete(id)
      buckets.value = next
    },
    clearAll: (): void => {
      buckets.value = new Map()
    }
  }
}
