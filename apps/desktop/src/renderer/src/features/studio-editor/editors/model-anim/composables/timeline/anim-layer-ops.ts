/** 动作效率工具纯状态操作：区间编辑、中间帧偏置、叠加层混合与战斗帧存储辅助。 */
import {
  applyIntervalEdit,
  applyTweenBias,
  bakeAdditiveLayer,
  type AnimationBlendLayer,
  type AnimationClip,
  type BoneChannel,
  type EulerOrder,
  type InterpolationMode,
  type IntervalDecayMode,
  type PoseLibraryEntry,
  type RigCombatFrame,
  type Vec3
} from '@workbench/mc-model-anim-engine'
import { computed, type ComputedRef } from 'vue'
import type { MotionTrailOverlayConfig, OnionSkinOverlayConfig } from '../../viewport'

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

export interface TabAnimLayerBucket {
  readonly combatFramesByClip: Record<string, readonly RigCombatFrame[]>
  readonly additiveLayers: readonly AdditiveLayerEntry[]
  readonly poseLibrary: readonly PoseLibraryEntry[]
  readonly intervalEdit: IntervalEditState
  readonly tweenBias: number
  readonly trailConfig: MotionTrailOverlayConfig
  readonly onionConfig: OnionSkinOverlayConfig
  readonly unlockTrailPosition: boolean
}

export interface BucketAccess {
  readonly bucket: ComputedRef<TabAnimLayerBucket>
  readonly patch: (p: Partial<TabAnimLayerBucket>) => void
}

let layerSeq = 0

export function buildIntervalTweenOps(acc: BucketAccess) {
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

export function buildAdditiveLayerOps(acc: BucketAccess) {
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

export function buildCombatFramesOps(acc: BucketAccess) {
  return {
    combatFramesByClip: computed(() => acc.bucket.value.combatFramesByClip),
    getCombatFrames: (clipKey: string): readonly RigCombatFrame[] =>
      Object.hasOwn(acc.bucket.value.combatFramesByClip, clipKey)
        ? (acc.bucket.value.combatFramesByClip[clipKey] ?? [])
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
