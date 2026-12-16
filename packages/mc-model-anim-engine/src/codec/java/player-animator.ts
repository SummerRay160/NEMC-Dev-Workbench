/** Java PlayerAnimationLib（PAL）关键帧动画导出器，支持分层烘焙、欧拉序对齐与能力诊断。 */
import { format } from '@workbench/shared/jsonc'
import { evaluateClipPose } from '../../animation'
import type {
  AnimationClip,
  BoneChannel,
  BoneTrack,
  EulerOrder,
  Keyframe,
  MolangVec3,
  SceneDiagnostic,
  SceneDocument,
  StanceBasePoseConfig,
  Vec3
} from '../../ir'
import { DEG_TO_RAD, eulerFromQuat, quatFromEuler } from '../../math'
import { getFormatProfile } from '../../profile'
import type { CodecEncodeResult } from '../types'
import { bakeHierarchicalClipToFlatSixBone } from './flat-rig-bake'

export interface PlayerAnimatorExportOptions {
  readonly tickRate?: number
  readonly easeBeforeKeyframe?: boolean
  readonly mapForearmShinToBend?: boolean
  readonly eulerOrder?: EulerOrder
  readonly sourceDoc?: SceneDocument
  readonly bakeHierarchyToFlat?: boolean
  readonly isolateFirstPersonArms?: boolean
  readonly stanceBasePose?: StanceBasePoseConfig
}

const PAL_BONE_MAP = new Map<string, string>([
  ['body', 'body'],
  ['torso', 'body'],
  ['head', 'head'],
  ['rightarm', 'rightArm'],
  ['right_arm', 'rightArm'],
  ['leftarm', 'leftArm'],
  ['left_arm', 'leftArm'],
  ['rightleg', 'rightLeg'],
  ['right_leg', 'rightLeg'],
  ['leftleg', 'leftLeg'],
  ['left_leg', 'leftLeg']
])

const BEND_BONE_PARENT_MAP = new Map<string, string>([
  ['forearm_l', 'leftArm'],
  ['leftforearm', 'leftArm'],
  ['left_forearm', 'leftArm'],
  ['forearm_r', 'rightArm'],
  ['rightforearm', 'rightArm'],
  ['right_forearm', 'rightArm'],
  ['shin_l', 'leftLeg'],
  ['leftshin', 'leftLeg'],
  ['left_shin', 'leftLeg'],
  ['shin_r', 'rightLeg'],
  ['rightshin', 'rightLeg'],
  ['right_shin', 'rightLeg']
])

const SPLIT_TORSO_NAMES = new Set(['pelvis', 'waist', 'chest', 'spine'])
const PAL_ARM_PARTS = new Set(['rightArm', 'leftArm'])

const mapPalPartName = (boneName: string): string =>
  PAL_BONE_MAP.get(boneName.toLowerCase()) ?? boneName

const resolveKeyframeVec = (kf: Keyframe): MolangVec3 =>
  kf.dataPoints[0]?.pre ?? kf.dataPoints[0]?.post ?? [0, 0, 0]

const toNum = (v: number | string): number => {
  const n = typeof v === 'number' ? v : Number(v)
  return Number.isFinite(n) ? n : 0
}

function toRad(v: number | string): number {
  const n = typeof v === 'number' ? v : Number(v)
  return Number.isFinite(n) ? Number((n * DEG_TO_RAD).toFixed(6)) : 0
}

function toBlocks(v: number | string): number {
  const n = typeof v === 'number' ? v : Number(v)
  return Number.isFinite(n) ? Number((n / 16).toFixed(6)) : 0
}

function resolveZyxEulerVec(vec: MolangVec3, srcOrder: EulerOrder): MolangVec3 {
  if (srcOrder === 'ZYX') return vec
  const deg: Vec3 = [toNum(vec[0]), toNum(vec[1]), toNum(vec[2])]
  return eulerFromQuat(quatFromEuler(deg, srcOrder), 'ZYX')
}

const toScale = (v: number | string): number => {
  const n = typeof v === 'number' ? v : Number(v)
  return Number.isFinite(n) ? n : 1
}

function applyChannelToPart(
  partObj: Record<string, number>,
  channel: BoneChannel,
  vec: MolangVec3
): void {
  if (channel === 'position') {
    partObj['x'] = toBlocks(vec[0])
    partObj['y'] = toBlocks(vec[1])
    partObj['z'] = toBlocks(vec[2])
  } else if (channel === 'rotation') {
    partObj['pitch'] = toRad(vec[0])
    partObj['yaw'] = toRad(vec[1])
    partObj['roll'] = toRad(vec[2])
  } else {
    partObj['scaleX'] = toScale(vec[0])
    partObj['scaleY'] = toScale(vec[1])
    partObj['scaleZ'] = toScale(vec[2])
  }
}

type FramePartMap = Map<string, Record<string, number>>

function getOrCreatePart(
  frameTicks: Map<number, FramePartMap>,
  tick: number,
  partName: string
): Record<string, number> {
  let frame = frameTicks.get(tick)
  if (!frame) {
    frame = new Map()
    frameTicks.set(tick, frame)
  }
  let partObj = frame.get(partName)
  if (!partObj) {
    partObj = {}
    frame.set(partName, partObj)
  }
  return partObj
}

function hasHierarchicalTorso(doc: SceneDocument): boolean {
  if (doc.virtualTorsoMeta) return true
  const roles = doc.rigMeta?.boneRoles
  if (roles && Object.values(roles).some((r) => r === 'pelvis' || r === 'spine')) return true
  for (const node of Object.values(doc.nodes)) {
    if (node.kind !== 'group') continue
    const lower = node.name.toLowerCase()
    if (SPLIT_TORSO_NAMES.has(lower)) return true
    if (PAL_BONE_MAP.has(lower) && node.parentId !== null) return true
  }
  return false
}

function normalizeGlobalTracksForPal(
  clip: AnimationClip,
  options: PlayerAnimatorExportOptions,
  srcOrder: EulerOrder
): { readonly clip: AnimationClip; readonly zyxTracks: ReadonlySet<BoneTrack> } {
  const zyxTracks = new Set<BoneTrack>()
  const hasGlobal = clip.tracks.some((t) => t.rotationGlobal && t.channel === 'rotation')
  if (!hasGlobal) return { clip, zyxTracks }
  const tracks: BoneTrack[] = clip.tracks.map((tr) => {
    if (!tr.rotationGlobal || tr.channel !== 'rotation') return tr
    const keyframes = tr.keyframes.map((kf) => {
      const poses = evaluateClipPose(clip, kf.time, {
        doc: options.sourceDoc,
        eulerOrder: srcOrder
      })
      const pose = poses.get(tr.boneName)
      const q =
        pose?.rotationQuat ?? (pose?.rotationDeg ? quatFromEuler(pose.rotationDeg, srcOrder) : null)
      if (!q) return kf
      return { ...kf, dataPoints: [{ pre: eulerFromQuat(q, 'ZYX') }] }
    })
    const nextTrack: BoneTrack = { ...tr, rotationGlobal: false, keyframes }
    zyxTracks.add(nextTrack)
    return nextTrack
  })
  return { clip: { ...clip, tracks }, zyxTracks }
}

function applyBendTrackToTicks(
  track: BoneTrack,
  bendParent: string,
  ctx: {
    readonly tickRate: number
    readonly srcOrder: EulerOrder
    readonly zyxTracks: ReadonlySet<BoneTrack>
    readonly frameTicks: Map<number, FramePartMap>
    readonly lossyWarned: Set<string>
    readonly diagnostics: SceneDiagnostic[]
  }
): void {
  if (track.channel !== 'rotation') {
    if (track.keyframes.length > 0 && !ctx.lossyWarned.has(track.boneName)) {
      ctx.lossyWarned.add(track.boneName)
      ctx.diagnostics.push({
        severity: 'warning',
        code: 'pal_bend_lossy_axes',
        message: `PAL 一维 bend 折合会忽略 ${track.boneName} 的 ${track.channel} 轨道。`,
        path: track.boneName
      })
    }
    return
  }
  const order = track.rotationGlobal || ctx.zyxTracks.has(track) ? 'ZYX' : ctx.srcOrder
  for (const kf of track.keyframes) {
    const vec = resolveZyxEulerVec(resolveKeyframeVec(kf), order)
    if (
      !ctx.lossyWarned.has(track.boneName) &&
      (Math.abs(toNum(vec[1])) > 1 || Math.abs(toNum(vec[2])) > 1)
    ) {
      ctx.lossyWarned.add(track.boneName)
      ctx.diagnostics.push({
        severity: 'warning',
        code: 'pal_bend_lossy_axes',
        message: `PAL 一维 bend 仅保留 X 轴弯曲，${track.boneName} 的 Y/Z 旋转分量将被丢弃。`,
        path: track.boneName
      })
    }
    const tick = Math.round(kf.time * ctx.tickRate)
    const partObj = getOrCreatePart(ctx.frameTicks, tick, bendParent)
    partObj['bend'] = toRad(vec[0])
  }
}

function trackHasNonZeroVec(track: BoneTrack): boolean {
  return track.keyframes.some((kf) => {
    const v = resolveKeyframeVec(kf)
    return Math.max(Math.abs(toNum(v[0])), Math.abs(toNum(v[1])), Math.abs(toNum(v[2]))) > 1e-4
  })
}

function applyNormalTrackToTicks(
  track: BoneTrack,
  ctx: {
    readonly tickRate: number
    readonly srcOrder: EulerOrder
    readonly zyxTracks: ReadonlySet<BoneTrack>
    readonly frameTicks: Map<number, FramePartMap>
  }
): void {
  const part = mapPalPartName(track.boneName)
  const order = track.rotationGlobal || ctx.zyxTracks.has(track) ? 'ZYX' : ctx.srcOrder
  for (const kf of track.keyframes) {
    const raw = resolveKeyframeVec(kf)
    const vec = track.channel === 'rotation' ? resolveZyxEulerVec(raw, order) : raw
    const tick = Math.round(kf.time * ctx.tickRate)
    const partObj = getOrCreatePart(ctx.frameTicks, tick, part)
    applyChannelToPart(partObj, track.channel, vec)
  }
}

function serializeMoveEntry(tick: number, parts: FramePartMap): Record<string, unknown> {
  const entry: Record<string, unknown> = { tick, easing: 'LINEAR' }
  for (const [partName, partObj] of parts.entries()) {
    Object.defineProperty(entry, partName, {
      value: partObj,
      enumerable: true,
      configurable: true,
      writable: true
    })
  }
  return entry
}

function shouldBakeClipForPal(options: PlayerAnimatorExportOptions): boolean {
  if (!options.sourceDoc) return false
  if (options.bakeHierarchyToFlat === true) return true
  if (options.bakeHierarchyToFlat === false) return false
  return hasHierarchicalTorso(options.sourceDoc) || Boolean(options.stanceBasePose?.enabled)
}

function resolveClipForPal(
  clip: AnimationClip,
  options: PlayerAnimatorExportOptions
): {
  readonly clip: AnimationClip
  readonly baked: boolean
  readonly srcOrder: EulerOrder
  readonly zyxTracks: ReadonlySet<BoneTrack>
  readonly diagnostics: SceneDiagnostic[]
} {
  const srcOrder: EulerOrder =
    options.eulerOrder ??
    (options.sourceDoc ? getFormatProfile(options.sourceDoc.formatId).eulerOrder : 'ZYX')
  if (shouldBakeClipForPal(options) && options.sourceDoc) {
    const res = bakeHierarchicalClipToFlatSixBone(clip, options.sourceDoc, {
      target: 'pal',
      eulerOrder: srcOrder,
      isolateFirstPersonArms: options.isolateFirstPersonArms ?? true,
      stanceBasePose: options.stanceBasePose
    })
    return {
      clip: res.clip,
      baked: true,
      srcOrder: 'ZYX',
      zyxTracks: new Set(),
      diagnostics: [...res.diagnostics]
    }
  }
  const { clip: normalized, zyxTracks } = normalizeGlobalTracksForPal(clip, options, srcOrder)
  const diagnostics: SceneDiagnostic[] = []
  const splitBone = normalized.tracks.find((t) => SPLIT_TORSO_NAMES.has(t.boneName.toLowerCase()))
  if (splitBone) {
    diagnostics.push({
      severity: 'warning',
      code: 'pal_unbaked_split_torso',
      message: '片段包含分段躯干骨骼，但未提供源骨架烘焙为平级 body，Java PAL 可能无法直接识别。',
      path: splitBone.boneName
    })
  }
  return { clip: normalized, baked: false, srcOrder, zyxTracks, diagnostics }
}

function handleUnbakedArmPositionGuard(
  track: BoneTrack,
  opts: {
    readonly baked: boolean
    readonly isolateArms: boolean
    readonly armWarned: { done: boolean }
    readonly diagnostics: SceneDiagnostic[]
  }
): boolean {
  const part = mapPalPartName(track.boneName)
  if (opts.baked || track.channel !== 'position' || !PAL_ARM_PARTS.has(part)) return false
  if (!trackHasNonZeroVec(track)) return false
  if (!opts.armWarned.done) {
    opts.armWarned.done = true
    opts.diagnostics.push(
      opts.isolateArms
        ? {
            severity: 'warning',
            code: 'pal_first_person_arm_translation_isolated',
            message: '已隔离左右手臂位移轨道，防止站姿或下蹲偏移影响第一人称手臂视角。'
          }
        : {
            severity: 'warning',
            code: 'pal_first_person_arm_offset_risk',
            message: '手臂轨道包含非零位置偏移，可能影响 Java PAL 第一人称手臂渲染位置。'
          }
    )
  }
  return opts.isolateArms
}

/** 将版本中立 AnimationClip 导出为 PlayerAnimationLib JSON 格式。 */
export function encodePlayerAnimator(
  clip: AnimationClip,
  options: PlayerAnimatorExportOptions = {}
): CodecEncodeResult {
  const tickRate = options.tickRate ?? 20
  const mapBend = options.mapForearmShinToBend ?? true
  const resolved = resolveClipForPal(clip, options)
  const endTick = Math.max(1, Math.round(resolved.clip.length * tickRate))
  const frameTicks = new Map<number, FramePartMap>()
  const lossyWarned = new Set<string>()
  const armWarned = { done: false }
  const isolateArms = options.isolateFirstPersonArms ?? true

  for (const track of resolved.clip.tracks) {
    const bendParent = mapBend ? BEND_BONE_PARENT_MAP.get(track.boneName.toLowerCase()) : undefined
    if (bendParent) {
      applyBendTrackToTicks(track, bendParent, {
        tickRate,
        srcOrder: resolved.srcOrder,
        zyxTracks: resolved.zyxTracks,
        frameTicks,
        lossyWarned,
        diagnostics: resolved.diagnostics
      })
      continue
    }
    if (
      handleUnbakedArmPositionGuard(track, {
        baked: resolved.baked,
        isolateArms,
        armWarned,
        diagnostics: resolved.diagnostics
      })
    ) {
      continue
    }
    applyNormalTrackToTicks(track, {
      tickRate,
      srcOrder: resolved.srcOrder,
      zyxTracks: resolved.zyxTracks,
      frameTicks
    })
  }

  const moves = [...frameTicks.entries()]
    .sort(([a], [b]) => a - b)
    .map(([tick, parts]) => serializeMoveEntry(tick, parts))
  const payload = {
    version: 4,
    uuid: resolved.clip.id,
    name: resolved.clip.name,
    isLoop: resolved.clip.loop === 'loop',
    returnTick: endTick,
    beginTick: 0,
    endTick,
    stopTick: endTick,
    easeBeforeKeyframe: options.easeBeforeKeyframe ?? true,
    moves
  }
  return { text: `${format(payload, '')}\n`, diagnostics: resolved.diagnostics }
}
