/** 动作效率工具与叠加层会话状态：按 tabId 隔离战斗帧、增量层、姿态库、区间编辑与 Tween 状态。 */
import {
  applyPoseLibraryEntry,
  captureClipPoseSnapshot,
  type AnimationClip,
  type ModelFormatProfile,
  type PoseLibraryEntry,
  type SceneDocument
} from '@workbench/mc-model-anim-engine'
import { computed, ref, type Ref } from 'vue'
import type { MotionTrailOverlayConfig, OnionSkinOverlayConfig } from '../../viewport'
import {
  buildAdditiveLayerOps,
  buildCombatFramesOps,
  buildIntervalTweenOps,
  type AdditiveLayerEntry,
  type BucketAccess,
  type IntervalEditState,
  type TabAnimLayerBucket
} from './anim-layer-ops'

export type { AdditiveLayerEntry, IntervalEditState }

const POSE_STORAGE_KEY = 'nw.modelAnim.poseLibrary.v1'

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
