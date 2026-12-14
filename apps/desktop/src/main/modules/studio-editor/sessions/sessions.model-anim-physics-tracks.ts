/** 程序化物理轨道合并、次级弹簧链与局部/空间切换烘焙辅助。 */
import {
  bakeBoneTransformSpaceRange,
  bakeSecondaryChainToClip,
  getFormatProfile,
  switchBoneTransformSpace,
  type AnimationClip,
  type BoneGroupNode,
  type BoneTrack,
  type RigSecondarySpringChain,
  type RigSidecarDocument,
  type SceneDocument,
  type Vec3
} from '@workbench/mc-model-anim-engine'
import type { AnimSimulatePhysicsInput } from '../../../../shared/dto/studio-editor'
import type { ResolvedModelAnimContext } from './sessions.model-anim-ops'

export interface SimModeResult {
  readonly nextClip: AnimationClip
  readonly apexTimeSec: number | null
  readonly apexPos: Vec3 | null
  readonly bounceTimestampsSec: readonly number[]
  readonly keyframeCount: number
  readonly endTimeSec: number
}

function resolveTrackQuatFlag(
  channel: BoneTrack['channel'],
  forceEulerRot: boolean | undefined,
  existing: BoneTrack | undefined
): { readonly quaternionInterpolation?: boolean } {
  if (channel === 'rotation' && forceEulerRot === true) {
    return { quaternionInterpolation: false }
  }
  return existing?.quaternionInterpolation !== undefined
    ? { quaternionInterpolation: existing.quaternionInterpolation }
    : {}
}

function mergeTrackChannelRange(
  clip: AnimationClip,
  opts: {
    readonly track: BoneTrack
    readonly startTimeSec: number
    readonly endTimeSec: number
    readonly forceEulerRot?: boolean
  }
): BoneTrack[] {
  const lower = opts.track.boneName.toLowerCase()
  const idx = clip.tracks.findIndex(
    (t) => t.boneName.toLowerCase() === lower && t.channel === opts.track.channel
  )
  const existing = idx >= 0 ? clip.tracks[idx] : undefined
  const kept = (existing?.keyframes ?? []).filter(
    (k) => k.time < opts.startTimeSec - 1e-4 || k.time > opts.endTimeSec + 1e-4
  )
  const merged = [...kept, ...opts.track.keyframes].sort((a, b) => a.time - b.time)
  const tracks = [...clip.tracks]
  if (merged.length === 0) {
    return idx >= 0 ? tracks.filter((_, i) => i !== idx) : tracks
  }
  const quatFlag = resolveTrackQuatFlag(opts.track.channel, opts.forceEulerRot, existing)
  const nextTrack: BoneTrack = {
    boneName: existing?.boneName ?? opts.track.boneName,
    channel: opts.track.channel,
    ...quatFlag,
    keyframes: merged
  }
  if (idx >= 0) tracks[idx] = nextTrack
  else tracks.push(nextTrack)
  return tracks
}

export function mergePhysicsTracks(
  clip: AnimationClip,
  tracks: readonly [BoneTrack, BoneTrack],
  range: {
    readonly startTimeSec: number
    readonly endTimeSec: number
    readonly forceEulerRot?: boolean
  }
): AnimationClip {
  const [posTrack, rotTrack] = tracks
  const withPos = {
    ...clip,
    tracks: mergeTrackChannelRange(clip, { track: posTrack, ...range })
  }
  return {
    ...withPos,
    length: Math.max(clip.length, range.endTimeSec),
    tracks: mergeTrackChannelRange(withPos, { track: rotTrack, ...range })
  }
}

function collectDescendantBoneNames(doc: SceneDocument, root: BoneGroupNode): string[] {
  const out: string[] = [root.name]
  const visited = new Set<string>([root.id])
  const queue: BoneGroupNode[] = [root]
  while (queue.length > 0) {
    const cur = queue.shift()
    if (!cur) continue
    for (const cid of cur.children) {
      if (visited.has(cid)) continue
      visited.add(cid)
      const child = doc.nodes[cid]
      if (child?.kind === 'group') {
        out.push(child.name)
        queue.push(child)
      }
    }
  }
  return out
}

function resolveSpringChain(
  sidecar: RigSidecarDocument,
  doc: SceneDocument,
  input: AnimSimulatePhysicsInput
): RigSecondarySpringChain {
  const existing = sidecar.rigMeta.secondaryChains?.find(
    (c) => c.id === input.springChainId || c.rootBoneName === input.boneName
  )
  if (existing) return existing
  const root = Object.values(doc.nodes).find(
    (n): n is BoneGroupNode =>
      n.kind === 'group' && n.name.toLowerCase() === input.boneName.toLowerCase()
  )
  return {
    id: input.springChainId ?? `spr_${input.boneName}`,
    rootBoneName: input.boneName,
    boneNames: root ? collectDescendantBoneNames(doc, root) : [input.boneName],
    stiffness: 0.45,
    damping: 0.35,
    gravityScale: 1,
    windVec: [0, 0, 0],
    dragFactor: 0.2,
    maxAngleDeg: 45
  }
}

function runSecondarySpringMode(opts: {
  readonly v: ResolvedModelAnimContext
  readonly clip: AnimationClip
  readonly input: AnimSimulatePhysicsInput
  readonly endTime: number
}): SimModeResult {
  const { v, clip, input, endTime } = opts
  const nextClip = bakeSecondaryChainToClip({
    doc: v.doc,
    clip,
    chain: resolveSpringChain(v.sidecar, v.doc, input),
    fps: 30,
    rotToleranceDeg: input.rotToleranceDeg
  })
  return {
    nextClip,
    apexTimeSec: null,
    apexPos: null,
    bounceTimestampsSec: [],
    keyframeCount: nextClip.tracks.reduce((s, t) => s + t.keyframes.length, 0),
    endTimeSec: endTime
  }
}

export function runSecondaryOrSpaceSwitch(
  v: ResolvedModelAnimContext,
  clip: AnimationClip,
  input: AnimSimulatePhysicsInput
): SimModeResult {
  const startTime = input.startTimeSec ?? 0
  const endTime = input.endTimeSec ?? Math.max(startTime + 1, clip.length)
  if (input.mode === 'secondary_spring') {
    return runSecondarySpringMode({ v, clip, input, endTime })
  }
  const order = getFormatProfile(v.doc.formatId).eulerOrder
  const refBone = input.spaceTarget === 'bone' ? input.spaceReferenceBone : undefined
  const ovSpace = refBone ? { kind: 'parent_override' as const, parentBoneName: refBone } : null
  const rel = ovSpace
    ? switchBoneTransformSpace({
        doc: v.doc,
        clip,
        boneName: input.boneName,
        time: startTime,
        fromSpace: 'local',
        toSpace: ovSpace,
        eulerOrder: order
      })
    : null
  const bakedClip = bakeBoneTransformSpaceRange({
    doc: v.doc,
    clip,
    boneName: input.boneName,
    startTime,
    endTime,
    fromSpace: ovSpace ?? 'local',
    toSpace: 'local',
    ...(rel
      ? {
          basePoses: new Map([
            [input.boneName, { position: rel.position, rotationDeg: rel.rotationDeg }]
          ])
        }
      : {}),
    referenceTime: !refBone && input.spaceTarget === 'world' ? startTime : undefined,
    eulerOrder: order
  })
  const nextClip = { ...bakedClip, length: Math.max(bakedClip.length, endTime) }
  return {
    nextClip,
    apexTimeSec: null,
    apexPos: null,
    bounceTimestampsSec: [],
    keyframeCount: nextClip.tracks.reduce((s, t) => s + t.keyframes.length, 0),
    endTimeSec: endTime
  }
}
