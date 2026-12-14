/** 分层骨架世界空间平级烘焙器：支持 Java PAL 与原版 6 骨 Bedrock 导出及第一人称手臂位移隔离。 */
import { unwrapEulerTrack, evaluateClipPose, type EvaluatedBonePose } from '../animation'
import type {
  AnimationClip,
  BoneGroupNode,
  BoneTrack,
  EulerOrder,
  Keyframe,
  RigBoneRole,
  SceneDiagnostic,
  SceneDocument,
  StanceBasePoseConfig,
  Vec3
} from '../ir'
import {
  eulerFromQuat,
  quatFromEuler,
  quatRotateVec3,
  solveSceneForwardKinematics,
  vec3Add,
  vec3Sub,
  type FkBoneTransform
} from '../math'
import { getFormatProfile } from '../profile'
import { composePoseWithStance } from '../rig'

export type FlatBakeTarget = 'pal' | 'bedrock_6'

export interface FlatSixBoneBakeOptions {
  readonly target?: FlatBakeTarget
  readonly eulerOrder?: EulerOrder
  readonly sampleFps?: number
  readonly isolateFirstPersonArms?: boolean
  readonly stanceBasePose?: StanceBasePoseConfig
}

type CanonicalSixBone = 'head' | 'body' | 'rightArm' | 'leftArm' | 'rightLeg' | 'leftLeg'

type CanonicalBoneTuple = readonly [CanonicalSixBone, RigBoneRole, Vec3, readonly string[]]

const CANONICAL_SPECS: readonly CanonicalBoneTuple[] = [
  ['head', 'head', [0, 24, 0], ['head', 'skull']],
  ['body', 'chest', [0, 24, 0], ['chest', 'body', 'torso']],
  ['rightArm', 'arm_r', [5, 22, 0], ['rightarm', 'right_arm', 'arm_r']],
  ['leftArm', 'arm_l', [-5, 22, 0], ['leftarm', 'left_arm', 'arm_l']],
  ['rightLeg', 'thigh_r', [2, 12, 0], ['rightleg', 'right_leg', 'rightthigh', 'thigh_r']],
  ['leftLeg', 'thigh_l', [-2, 12, 0], ['leftleg', 'left_leg', 'leftthigh', 'thigh_l']]
]

const VIRTUAL_LIMB_SPECS: readonly (readonly [string, RigBoneRole, readonly string[]])[] = [
  ['rightForearm', 'forearm_r', ['rightforearm', 'right_forearm', 'forearm_r']],
  ['leftForearm', 'forearm_l', ['leftforearm', 'left_forearm', 'forearm_l']],
  ['rightShin', 'shin_r', ['rightshin', 'right_shin', 'shin_r']],
  ['leftShin', 'shin_l', ['leftshin', 'left_shin', 'shin_l']]
]

interface ResolvedBoneMapping {
  readonly canonical: CanonicalSixBone
  readonly sourceName: string | null
  readonly restOrigin: Vec3
  readonly targetOrigin: Vec3
}

interface SampledFrameData {
  readonly times: number[]
  readonly posByBone: Map<string, Vec3[]>
  readonly rotByBone: Map<string, Vec3[]>
  readonly scaleByBone: Map<string, Vec3[]>
  readonly hasNonZeroPos: Set<string>
  readonly hasNonZeroRot: Set<string>
  readonly hasNonUnitScale: Set<string>
  readonly hadVirtualBend: boolean
  readonly hadTorsoBend: boolean
}

const round4 = (v: number): number => (Object.is(v, -0) ? 0 : Number(v.toFixed(4)))
const roundVec3 = (v: Vec3): Vec3 => [round4(v[0]), round4(v[1]), round4(v[2])]
const isVecChanged = (v: Vec3, rest = 0): boolean =>
  Math.max(Math.abs(v[0] - rest), Math.abs(v[1] - rest), Math.abs(v[2] - rest)) > 1e-4

function indexGroupBones(doc: SceneDocument) {
  const byLower = new Map<string, BoneGroupNode>()
  const byRole = new Map<RigBoneRole, BoneGroupNode>()
  const roles = doc.rigMeta?.boneRoles
  for (const node of Object.values(doc.nodes)) {
    if (node.kind !== 'group') continue
    const lower = node.name.toLowerCase()
    if (!byLower.has(lower)) byLower.set(lower, node)
    const role = roles?.[node.name]
    if (role && !byRole.has(role)) byRole.set(role, node)
  }
  return { byLower, byRole }
}

function lookupOriginRecord(
  origins: Readonly<Record<string, Vec3>> | undefined,
  candidates: readonly string[]
): Vec3 | undefined {
  if (!origins) return undefined
  const entries = Object.entries(origins)
  for (const name of candidates) {
    const hit = origins[name] ?? entries.find(([k]) => k.toLowerCase() === name.toLowerCase())?.[1]
    if (hit) return hit
  }
  return undefined
}

function findSourceForSpec(
  spec: CanonicalBoneTuple,
  idx: ReturnType<typeof indexGroupBones>,
  vMeta: SceneDocument['virtualTorsoMeta']
): BoneGroupNode | null {
  const [name, role, , aliases] = spec
  const chest =
    name === 'body' && vMeta ? idx.byLower.get(vMeta.chestName.toLowerCase()) : undefined
  if (chest) return chest
  const byRole = idx.byRole.get(role)
  if (byRole) return byRole
  return aliases.map((a) => idx.byLower.get(a)).find(Boolean) ?? null
}

function resolveVBodyOrigin(
  spec: CanonicalBoneTuple,
  idx: ReturnType<typeof indexGroupBones>,
  vMeta: NonNullable<SceneDocument['virtualTorsoMeta']>
): Vec3 {
  const [name, , defaultOrigin] = spec
  const source = findSourceForSpec(spec, idx, vMeta)
  const keys =
    name === 'body'
      ? [vMeta.legacyBodyName, 'body', 'chest']
      : source
        ? [name, source.name]
        : [name]
  const fb = name === 'body' ? idx.byLower.get('body') : source
  return lookupOriginRecord(vMeta.originalOrigins, keys) ?? fb?.origin ?? defaultOrigin
}

function resolveSpecMapping(
  spec: CanonicalBoneTuple,
  idx: ReturnType<typeof indexGroupBones>,
  vMeta: SceneDocument['virtualTorsoMeta']
): ResolvedBoneMapping {
  const [name, , defaultOrigin] = spec,
    source = findSourceForSpec(spec, idx, vMeta)
  const targetOrigin = vMeta
    ? resolveVBodyOrigin(spec, idx, vMeta)
    : (source?.origin ?? defaultOrigin)
  return {
    canonical: name,
    sourceName: source?.name ?? null,
    restOrigin: source?.origin ?? targetOrigin,
    targetOrigin
  }
}

function resolveVirtualLimbNames(
  idx: ReturnType<typeof indexGroupBones>
): readonly (readonly [string, string])[] {
  const pairs: (readonly [string, string])[] = []
  for (const [canonical, role, aliases] of VIRTUAL_LIMB_SPECS) {
    const node = idx.byRole.get(role) ?? aliases.map((a) => idx.byLower.get(a)).find(Boolean)
    if (node) pairs.push([canonical, node.name])
  }
  return pairs
}

function dedupeSortedTimes(raw: number[]): number[] {
  raw.sort((a, b) => a - b)
  const out: number[] = []
  for (const t of raw)
    if (!out.length || t - (out[out.length - 1] ?? 0) > 1e-4) out.push(Number(t.toFixed(4)))
  return out
}

function collectSampleTimestamps(clip: AnimationClip, options: FlatSixBoneBakeOptions): number[] {
  const raw: number[] = []
  for (const tr of clip.tracks)
    for (const kf of tr.keyframes) if (Number.isFinite(kf.time)) raw.push(Math.max(0, kf.time))
  const fps = options.sampleFps
  if (fps && fps > 0 && clip.length > 0)
    for (let t = 0; t <= clip.length + 1e-6; t += 1 / fps) raw.push(Math.min(clip.length, t))
  if (options.stanceBasePose?.enabled || raw.length === 0) raw.push(0)
  return dedupeSortedTimes(raw)
}

function findPoseByName(poses: ReadonlyMap<string, EvaluatedBonePose>, name: string) {
  const lower = name.toLowerCase()
  return poses.get(name) ?? [...poses.entries()].find(([k]) => k.toLowerCase() === lower)?.[1]
}

function findFkByBoneName(fk: ReadonlyMap<string, FkBoneTransform>, name: string) {
  const lower = name.toLowerCase()
  for (const entry of fk.values()) if (entry.boneName.toLowerCase() === lower) return entry
  return undefined
}

function pushBoneSample(
  data: SampledFrameData,
  boneName: string,
  sample: { readonly pos?: Vec3; readonly rot?: Vec3; readonly scale?: Vec3 }
): void {
  const rec = (pair: readonly [Map<string, Vec3[]>, Set<string>, number], vec?: Vec3): void => {
    if (!vec) return
    const list = pair[0].get(boneName) ?? []
    list.push(roundVec3(vec))
    pair[0].set(boneName, list)
    if (isVecChanged(vec, pair[2])) pair[1].add(boneName)
  }
  rec([data.posByBone, data.hasNonZeroPos, 0], sample.pos)
  rec([data.rotByBone, data.hasNonZeroRot, 0], sample.rot)
  rec([data.scaleByBone, data.hasNonUnitScale, 1], sample.scale)
}

function sampleVirtualLimbsAtTime(
  poses: ReadonlyMap<string, EvaluatedBonePose>,
  limbs: readonly (readonly [string, string])[],
  ctx: {
    readonly evalOrder: EulerOrder
    readonly outOrder: EulerOrder
    readonly target: FlatBakeTarget
    readonly data: SampledFrameData
  }
): boolean {
  let anyBend = false
  for (const [canonical, sourceName] of limbs) {
    const pose = findPoseByName(poses, sourceName)
    if (!pose) continue
    const q =
      pose.rotationQuat ??
      (pose.rotationDeg ? quatFromEuler(pose.rotationDeg, ctx.evalOrder) : null)
    const rot = q ? eulerFromQuat(q, ctx.outOrder) : undefined
    if (rot && isVecChanged(rot)) anyBend = true
    if (ctx.target === 'pal')
      pushBoneSample(ctx.data, canonical, { pos: pose.position, rot, scale: pose.scale })
  }
  return anyBend
}

function hasPoseRotation(pose: EvaluatedBonePose | undefined): boolean {
  if (!pose) return false
  if (pose.rotationDeg && isVecChanged(pose.rotationDeg)) return true
  return Boolean(
    pose.rotationQuat &&
    Math.hypot(pose.rotationQuat[0], pose.rotationQuat[1], pose.rotationQuat[2]) > 1e-4
  )
}

function resolveTorsoBoneNames(
  doc: SceneDocument,
  idx: ReturnType<typeof indexGroupBones>
): readonly string[] {
  if (doc.virtualTorsoMeta) return [doc.virtualTorsoMeta.waistName, doc.virtualTorsoMeta.chestName]
  const spine = idx.byRole.get('spine'),
    chest = idx.byRole.get('chest')
  return spine && chest ? [spine.name, chest.name] : []
}

interface BakeSampleOpts {
  readonly target: FlatBakeTarget
  readonly evalOrder: EulerOrder
  readonly outOrder: EulerOrder
  readonly options: FlatSixBoneBakeOptions
}

function sampleClipFrames(
  clip: AnimationClip,
  doc: SceneDocument,
  opts: BakeSampleOpts
): SampledFrameData {
  const idx = indexGroupBones(doc)
  const mappings = CANONICAL_SPECS.map((spec) =>
    resolveSpecMapping(spec, idx, doc.virtualTorsoMeta)
  )
  const limbs = resolveVirtualLimbNames(idx),
    torsoBones = resolveTorsoBoneNames(doc, idx),
    times = collectSampleTimestamps(clip, opts.options)
  const data: SampledFrameData = {
    times,
    posByBone: new Map(),
    rotByBone: new Map(),
    scaleByBone: new Map(),
    hasNonZeroPos: new Set(),
    hasNonZeroRot: new Set(),
    hasNonUnitScale: new Set(),
    hadVirtualBend: false,
    hadTorsoBend: false
  }
  const poses = new Map<string, EvaluatedBonePose>()
  let hadBend = false,
    hadTorsoBend = false
  for (const t of times) {
    evaluateClipPose(clip, t, { doc, eulerOrder: opts.evalOrder, outPoses: poses })
    if (opts.options.stanceBasePose?.enabled)
      composePoseWithStance(poses, opts.options.stanceBasePose, { doc, eulerOrder: opts.evalOrder })
    if (!hadTorsoBend && torsoBones.some((bn) => hasPoseRotation(findPoseByName(poses, bn))))
      hadTorsoBend = true
    const fk = solveSceneForwardKinematics(doc, { poses, eulerOrder: opts.evalOrder })
    for (const m of mappings) {
      const tr = m.sourceName ? findFkByBoneName(fk, m.sourceName) : undefined
      if (!tr || !m.sourceName) continue
      const pivotShift = quatRotateVec3(tr.worldQuat, vec3Sub(m.targetOrigin, m.restOrigin))
      pushBoneSample(data, m.canonical, {
        pos: vec3Sub(vec3Add(tr.worldPos, pivotShift), m.targetOrigin),
        rot: eulerFromQuat(tr.worldQuat, opts.outOrder),
        scale: findPoseByName(poses, m.sourceName)?.scale
      })
    }
    if (sampleVirtualLimbsAtTime(poses, limbs, { ...opts, data })) hadBend = true
  }
  return { ...data, hadVirtualBend: hadBend, hadTorsoBend }
}

function buildLinearTrack(
  boneName: string,
  channel: BoneTrack['channel'],
  series: { readonly times: readonly number[]; readonly values: readonly Vec3[] }
): BoneTrack {
  const keyframes: Keyframe[] = series.times.map((time, idx) => ({
    id: `bake_${boneName}_${channel}_${idx}`,
    time,
    interpolation: 'linear',
    uniform: false,
    dataPoints: [{ pre: series.values[idx] ?? [0, 0, 0] }]
  }))
  return { boneName, channel, keyframes }
}

const warnDiag = (code: string, message: string): SceneDiagnostic => ({
  severity: 'warning',
  code,
  message
})

function collectBakeDiagnostics(
  data: SampledFrameData,
  target: FlatBakeTarget,
  isolateArms: boolean
): SceneDiagnostic[] {
  const out: SceneDiagnostic[] = []
  if (data.hadTorsoBend) {
    out.push(
      warnDiag(
        'flat_bake_torso_step_diff',
        '当前片段含多段躯干弯折，平级 6 骨烘焙合并腰胸为单骨 body 时约存在 3.1 像素腰胯阶梯近似差异。'
      )
    )
  }
  if (
    target === 'pal' &&
    (data.hasNonZeroPos.has('rightArm') || data.hasNonZeroPos.has('leftArm'))
  ) {
    out.push(
      isolateArms
        ? warnDiag(
            'pal_first_person_arm_translation_isolated',
            '已隔离左右手臂位移轨道，防止站姿或下蹲偏移影响第一人称手臂视角。'
          )
        : warnDiag(
            'pal_first_person_arm_offset_risk',
            '手臂轨道包含非零位置偏移，可能影响 Java PAL 第一人称手臂渲染位置。'
          )
    )
  }
  if (target === 'bedrock_6' && data.hadVirtualBend) {
    out.push(
      warnDiag(
        'bedrock_6_bend_flattened',
        '原版 6 骨 Bedrock 导出不支持前臂与小腿二次弯折，已扁平化并忽略虚拟子段旋转。'
      )
    )
  }
  return out
}

interface AppendTrackCtx {
  readonly outOrder: EulerOrder
  readonly isolateArms: boolean
  readonly inputNames: ReadonlySet<string>
  readonly tracks: BoneTrack[]
}

function appendBoneTracks(boneName: string, data: SampledFrameData, opts: AppendTrackCtx): void {
  const skipPos = opts.isolateArms && (boneName === 'rightArm' || boneName === 'leftArm')
  const pos = data.posByBone.get(boneName)
  if (pos && data.hasNonZeroPos.has(boneName) && !skipPos)
    opts.tracks.push(buildLinearTrack(boneName, 'position', { times: data.times, values: pos }))
  const rot = data.rotByBone.get(boneName)
  if (rot && (data.hasNonZeroRot.has(boneName) || opts.inputNames.has(boneName.toLowerCase()))) {
    opts.tracks.push(
      unwrapEulerTrack(buildLinearTrack(boneName, 'rotation', { times: data.times, values: rot }), {
        order: opts.outOrder
      })
    )
  }
  const scale = data.scaleByBone.get(boneName)
  if (scale && data.hasNonUnitScale.has(boneName))
    opts.tracks.push(buildLinearTrack(boneName, 'scale', { times: data.times, values: scale }))
}

/** 将分层骨架（含分段躯干/站姿基准偏移）烘焙为平级 6 骨（或 PAL 含 bend 四肢）动作片段。 */
export function bakeHierarchicalClipToFlatSixBone(
  clip: AnimationClip,
  doc: SceneDocument,
  options: FlatSixBoneBakeOptions = {}
): { readonly clip: AnimationClip; readonly diagnostics: readonly SceneDiagnostic[] } {
  const target: FlatBakeTarget = options.target ?? 'pal'
  const evalOrder: EulerOrder = options.eulerOrder ?? getFormatProfile(doc.formatId).eulerOrder
  const outOrder: EulerOrder = 'ZYX'
  const isolateArms = options.isolateFirstPersonArms ?? target === 'pal'
  const data = sampleClipFrames(clip, doc, { target, evalOrder, outOrder, options })
  const diagnostics = collectBakeDiagnostics(data, target, isolateArms)
  const inputNames = new Set(clip.tracks.map((tr) => tr.boneName.toLowerCase()))
  const baseNames = CANONICAL_SPECS.map((s) => s[0])
  const names =
    target === 'bedrock_6' ? baseNames : [...baseNames, ...VIRTUAL_LIMB_SPECS.map(([n]) => n)]
  const tracks: BoneTrack[] = []
  for (const name of names)
    appendBoneTracks(name, data, { outOrder, isolateArms, inputNames, tracks })
  return { clip: { ...clip, tracks }, diagnostics }
}
