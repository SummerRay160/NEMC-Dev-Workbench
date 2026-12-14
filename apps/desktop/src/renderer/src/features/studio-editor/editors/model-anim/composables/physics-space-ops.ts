/** 物理模拟默认配置、变换空间单帧切换与区间锁定烘焙辅助。 */
import {
  bakeBoneTransformSpaceRange,
  decodeBedrockAnimation,
  DEFAULT_MC_GRAVITY_PX_S2,
  DEFAULT_PX_PER_METER,
  eulerFromQuat,
  getFormatProfile,
  solveParabolicArcFromTarget,
  switchBoneTransformSpace,
  type AnimationClip,
  type BoneChannel,
  type BoneTrack,
  type BoneTransformSpace,
  type Keyframe,
  type RigMassOverride,
  type RigPhysicsColliderConfig,
  type RigSidecarDocument,
  type SceneDocument,
  type StanceBasePoseConfig,
  type Vec3
} from '@workbench/mc-model-anim-engine'
import type {
  SimulatePhysicsRpcParams,
  SimulatePhysicsRpcResult,
  SimulatePhysicsSample
} from '../../../../../../../shared/dto/studio-editor'
import { buildPhysicsObbSpecFromBone } from '../physics/physics-bake-ops'
import { createRapierWorldAdapter } from '../physics/rapier-world-adapter'

export type PhysicsSpaceKind = 'local' | 'world' | 'parent_override'
export type PhysicsLaunchMode = 'target_aim' | 'velocity'

const Z3: Vec3 = [0, 0, 0]
export const round4 = (n: number): number => (Object.is(n, -0) ? 0 : Number(n.toFixed(4)))

export const DEFAULT_PHYSICS_SIM_CFG = {
  selectedBoneName: '',
  activeSpace: 'local' as PhysicsSpaceKind,
  targetSpace: 'local' as PhysicsSpaceKind,
  activeParentOverrideBone: '',
  parentOverrideBone: '',
  rangeStart: 0,
  rangeEnd: 1,
  launchTimeSec: 0,
  ghostEnabled: false,
  aimPickMode: false,
  launchMode: 'target_aim' as PhysicsLaunchMode,
  targetPos: [24, 0, 0] as Vec3,
  arcHeightOffset: 16,
  manualLinearVel: [16, 20, 0] as Vec3,
  initialAngularVel: Z3,
  gravityY: DEFAULT_MC_GRAVITY_PX_S2,
  groundY: 0,
  halfExtents: [4, 4, 4] as Vec3,
  centerOffset: Z3,
  customCollider: false,
  restitution: 0.45,
  friction: 0.65,
  linearDamping: 0.05,
  angularDamping: 0.08,
  maxDurationSec: 2.5,
  posTolerance: 0.25,
  rotToleranceDeg: 1.5,
  springGhostEnabled: false,
  selectedChainId: '',
  stiffness: 0.45,
  damping: 0.35,
  gravityScale: 1,
  windVec: Z3,
  maxAngleDeg: 45,
  springToleranceDeg: 0.5
}
export type PhysicsSimConfig = Readonly<typeof DEFAULT_PHYSICS_SIM_CFG>

/** 在刚体虚影或拾取模式从未开启切换为开启时捕获当前播放头时刻作为固定发射起点。 */
export function withCapturedLaunchTime(
  prev: PhysicsSimConfig,
  patch: Partial<PhysicsSimConfig>,
  currentTime: number
): PhysicsSimConfig {
  const activatingGhost = patch.ghostEnabled === true && !prev.ghostEnabled
  const activatingAim = patch.aimPickMode === true && !prev.aimPickMode
  const shouldCapture = (activatingGhost || activatingAim) && patch.launchTimeSec === undefined
  return {
    ...prev,
    ...patch,
    ...(shouldCapture ? { launchTimeSec: round4(currentTime) } : {})
  }
}

/** 延迟显示防抖计时器：仅当状态持续超过 delayMs 时才置位 true，避免毫秒级闪现抖动。 */
export function createDelayedFlag(delayMs: number, onChange: (visible: boolean) => void) {
  let timer: ReturnType<typeof setTimeout> | null = null
  const clear = () => {
    if (timer !== null) {
      clearTimeout(timer)
      timer = null
    }
  }
  return {
    sync(active: boolean): void {
      clear()
      if (!active) {
        onChange(false)
        return
      }
      timer = setTimeout(() => {
        timer = null
        onChange(true)
      }, delayMs)
    },
    dispose: clear
  }
}

function detectApexAndBounces(samples: readonly SimulatePhysicsSample[], groundY: number) {
  let apexIdx = -1
  let maxY = -Infinity
  const bounces: number[] = []
  let prevDy = 0
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i]
    if (!s) continue
    if (s.position[1] > maxY) [maxY, apexIdx] = [s.position[1], i]
    const prev = i > 0 ? samples[i - 1] : undefined
    if (prev) {
      const dy = s.position[1] - prev.position[1]
      if (prevDy < -0.02 && dy >= 0 && s.position[1] <= groundY + 6) bounces.push(s.timeSec)
      prevDy = dy
    }
  }
  const apex = apexIdx >= 0 ? samples[apexIdx] : undefined
  return {
    apexTimeSec: apex ? round4(apex.timeSec) : null,
    apexPos: apex ? apex.position : null,
    bounceTimestampsSec: bounces.map(round4)
  }
}

function degVecToRad(deg: readonly [number, number, number] | undefined): Vec3 {
  if (!deg) return [0, 0, 0]
  return [(deg[0] * Math.PI) / 180, (deg[1] * Math.PI) / 180, (deg[2] * Math.PI) / 180]
}

interface ParsedSidecarPhysics {
  readonly collider?: Partial<RigPhysicsColliderConfig>
  readonly mass?: number
  readonly stanceBasePose?: StanceBasePoseConfig
}

function findMassOverride(
  map: Readonly<Record<string, RigMassOverride>> | undefined,
  boneName: string
): number | undefined {
  if (!map) return undefined
  const lower = boneName.toLowerCase()
  for (const [k, v] of Object.entries(map)) {
    if (k.toLowerCase() === lower && typeof v.mass === 'number') return v.mass
  }
  return undefined
}

function parseSidecarPhysics(sidecarJson: string | null, boneName: string): ParsedSidecarPhysics {
  if (!sidecarJson || !sidecarJson.trim()) return {}
  try {
    const raw = JSON.parse(sidecarJson) as Partial<RigSidecarDocument> | null
    if (!raw || typeof raw !== 'object') return {}
    return {
      collider: raw.rigMeta?.physicsCollider,
      mass: findMassOverride(raw.rigMeta?.massOverrides, boneName),
      stanceBasePose: raw.stanceBasePose
    }
  } catch {
    return {}
  }
}

function pickRpcClip(animText: string | null, clipName?: string): AnimationClip | null {
  if (!animText || !animText.trim()) return null
  const clips = decodeBedrockAnimation(animText).animations
  if (clips.length === 0) return null
  if (!clipName) return clips[0] ?? null
  const lower = clipName.toLowerCase()
  return clips.find((c) => c.name.toLowerCase() === lower || c.id === clipName) ?? clips[0] ?? null
}

function resolveRpcInitialVelocity(
  params: SimulatePhysicsRpcParams,
  startPos: Vec3,
  gravityY: number
): Vec3 {
  if (params.initialVelocity) return [...params.initialVelocity]
  if (!params.targetPos) return [0, 0, 0]
  return solveParabolicArcFromTarget({
    startPos,
    targetPos: [...params.targetPos],
    arcHeightOffset: params.arcHeightOffset ?? 16,
    gravityY
  }).launchVelocity
}

function buildRpcBodySpec(doc: SceneDocument, params: SimulatePhysicsRpcParams) {
  const clip = pickRpcClip(params.animText, params.clipName)
  const sidecar = parseSidecarPhysics(params.sidecarJson, params.boneName)
  const gravityY = params.gravityY ?? DEFAULT_MC_GRAVITY_PX_S2
  const base = buildPhysicsObbSpecFromBone({
    doc,
    clip,
    boneName: params.boneName,
    timeSec: params.startTimeSec,
    stanceBasePose: sidecar.stanceBasePose,
    mass: sidecar.mass,
    initialAngularVel: degVecToRad(params.initialAngularVelDeg),
    collider: {
      ...sidecar.collider,
      restitution: params.restitution ?? sidecar.collider?.restitution ?? 0.45,
      friction: params.friction ?? sidecar.collider?.friction ?? 0.65
    }
  })
  const startPos: Vec3 = params.startPos ? [...params.startPos] : base.initialPos
  const initialLinearVel = resolveRpcInitialVelocity(params, startPos, gravityY)
  return { body: { ...base, initialPos: startPos, initialLinearVel }, gravityY }
}

/** 执行主进程 RPC 请求的 Rapier3D 物理模拟并检测弧顶与反弹时间戳。 */
export async function runSimulatePhysicsRpc(
  doc: SceneDocument,
  params: SimulatePhysicsRpcParams
): Promise<SimulatePhysicsRpcResult> {
  const { body, gravityY } = buildRpcBodySpec(doc, params)
  const groundY = params.groundY ?? 0
  const dur = Math.max(0.1, params.endTimeSec - params.startTimeSec)
  const eulerOrder = getFormatProfile(doc.formatId).eulerOrder
  const rawSamples = await createRapierWorldAdapter().simulateObbBody({
    world: {
      gravity: [0, gravityY, 0],
      pxPerMeter: DEFAULT_PX_PER_METER,
      groundY,
      groundFriction: 0.8,
      groundRestitution: params.restitution ?? 0,
      substeps: 2
    },
    body,
    maxDurationSec: dur,
    dt: 1 / 60
  })
  const samples: SimulatePhysicsSample[] = rawSamples.map((s) => ({
    timeSec: round4(params.startTimeSec + s.time),
    position: s.position,
    rotationDeg: eulerFromQuat(s.quaternion, eulerOrder)
  }))
  return { samples, ...detectApexAndBounces(samples, groundY) }
}

const resolveSpaceVal = (kind: PhysicsSpaceKind, parentBone: string): BoneTransformSpace =>
  kind === 'parent_override' && parentBone
    ? { kind: 'parent_override', parentBoneName: parentBone }
    : kind === 'world'
      ? 'world'
      : 'local'

function upsertBoneChannelKeyframe(
  clip: AnimationClip,
  opts: {
    readonly boneName: string
    readonly channel: BoneChannel
    readonly time: number
    readonly value: Vec3
  }
): AnimationClip {
  const lower = opts.boneName.toLowerCase()
  const idx = clip.tracks.findIndex(
    (tr) => tr.boneName.toLowerCase() === lower && tr.channel === opts.channel
  )
  const existing = idx >= 0 ? clip.tracks[idx] : undefined
  const t = round4(opts.time)
  const kf: Keyframe = {
    id: `kf_sp_${opts.channel}_${Math.round(t * 1000)}`,
    time: t,
    interpolation: 'linear',
    uniform: false,
    dataPoints: [{ pre: [round4(opts.value[0]), round4(opts.value[1]), round4(opts.value[2])] }]
  }
  const rest = (existing?.keyframes ?? []).filter((k) => Math.abs(k.time - t) > 1e-4)
  const nextTrack: BoneTrack = {
    boneName: existing?.boneName ?? opts.boneName,
    channel: opts.channel,
    keyframes: [...rest, kf].sort((a, b) => a.time - b.time)
  }
  const tracks =
    idx >= 0
      ? clip.tracks.map((tr, i) => (i === idx ? nextTrack : tr))
      : [...clip.tracks, nextTrack]
  return { ...clip, tracks }
}

export function executeSpaceSwitch(ctx: {
  readonly doc: SceneDocument
  readonly clip: AnimationClip
  readonly cfg: PhysicsSimConfig
  readonly target: PhysicsSpaceKind
  readonly time: number
}) {
  const { doc, clip, cfg, target, time } = ctx
  const toSpace = resolveSpaceVal(target, cfg.parentOverrideBone)
  const displayResult = switchBoneTransformSpace({
    doc,
    clip,
    boneName: cfg.selectedBoneName,
    time,
    fromSpace: 'local',
    toSpace
  })
  const localResult =
    toSpace === 'local'
      ? displayResult
      : switchBoneTransformSpace({
          doc,
          clip,
          boneName: cfg.selectedBoneName,
          time,
          fromSpace: 'local',
          toSpace: 'local'
        })
  const withPos = upsertBoneChannelKeyframe(clip, {
    boneName: cfg.selectedBoneName,
    channel: 'position',
    time,
    value: localResult.position
  })
  const updatedClip = upsertBoneChannelKeyframe(withPos, {
    boneName: cfg.selectedBoneName,
    channel: 'rotation',
    time,
    value: localResult.rotationDeg
  })
  return { updatedClip, result: displayResult }
}

export function executeSpaceRangeBake(ctx: {
  readonly doc: SceneDocument
  readonly clip: AnimationClip
  readonly cfg: PhysicsSimConfig
  readonly refTime: number
  readonly fps: number
}): AnimationClip {
  const { doc, clip, cfg, refTime, fps } = ctx
  const follow = cfg.targetSpace === 'parent_override' && Boolean(cfg.parentOverrideBone)
  const ov: BoneTransformSpace = {
    kind: 'parent_override',
    parentBoneName: cfg.parentOverrideBone
  }
  const rel = follow
    ? switchBoneTransformSpace({
        doc,
        clip,
        boneName: cfg.selectedBoneName,
        time: refTime,
        fromSpace: 'local',
        toSpace: ov
      })
    : null
  return bakeBoneTransformSpaceRange({
    doc,
    clip,
    boneName: cfg.selectedBoneName,
    startTime: cfg.rangeStart,
    endTime: cfg.rangeEnd,
    fromSpace: follow ? ov : 'local',
    toSpace: 'local',
    basePoses: rel
      ? new Map([[cfg.selectedBoneName, { position: rel.position, rotationDeg: rel.rotationDeg }]])
      : undefined,
    referenceTime: !follow && cfg.targetSpace === 'world' ? refTime : undefined,
    fps
  })
}
