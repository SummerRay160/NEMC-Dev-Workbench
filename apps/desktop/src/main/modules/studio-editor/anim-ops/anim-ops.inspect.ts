/** 模型与动作检视、局部复位范围匹配、左右姿态镜像、双脚接地及场景视图映射。 */
import {
  composePoseWithStance,
  diagnosePoseKinematics,
  eulerFromQuat,
  evaluateClipPose,
  getFormatProfile,
  quatFromEuler,
  solveSceneForwardKinematics,
  type AnimationClip,
  type BoneChannel,
  type BoneGroupNode,
  type BoneTrack,
  type EulerOrder,
  type EvaluatedBonePose,
  type InterpolationMode,
  type Keyframe,
  type RigBoneRole,
  type RigPhysicsMeta,
  type SceneDocument,
  type StanceBasePoseConfig,
  type Vec3
} from '@workbench/mc-model-anim-engine'
import { isOk, ok, type Result } from '@workbench/shared'
import type {
  AnimInspectInput,
  AnimInspectResult,
  AnimPoseIkInput,
  EditorTabSummary,
  JsonUiSceneView
} from '../../../../shared/dto/studio-editor'
import {
  buildValidationIssues,
  ensureModelAnimRuntime,
  resolveModelAnimContext,
  stripExternalPreviewRawText,
  type ResolvedModelAnimContext
} from '../model-anim'
import type { EditorRuntimeContext, EditorSession } from '../sessions'

const UPPER_ROLES = new Set<RigBoneRole>([
  'spine',
  'chest',
  'head',
  'arm_l',
  'forearm_l',
  'hand_l',
  'arm_r',
  'forearm_r',
  'hand_r'
])
const LOWER_ROLES = new Set<RigBoneRole>([
  'pelvis',
  'thigh_l',
  'shin_l',
  'foot_l',
  'thigh_r',
  'shin_r',
  'foot_r'
])
const LIMB_ROLES = new Set<RigBoneRole>([
  'arm_l',
  'forearm_l',
  'hand_l',
  'arm_r',
  'forearm_r',
  'hand_r',
  'thigh_l',
  'shin_l',
  'foot_l',
  'thigh_r',
  'shin_r',
  'foot_r'
])

const round4 = (n: number): number => (Object.is(n, -0) ? 0 : Number(n.toFixed(4)))
const roundVec3 = (v: Vec3): Vec3 => [round4(v[0]), round4(v[1]), round4(v[2])]

function matchesResetScope(
  boneName: string,
  role: RigBoneRole | undefined,
  scope: NonNullable<AnimPoseIkInput['resetLocal']>
): boolean {
  if (scope === 'all') return true
  if (role) {
    return scope === 'upper_body'
      ? UPPER_ROLES.has(role)
      : scope === 'lower_body'
        ? LOWER_ROLES.has(role)
        : LIMB_ROLES.has(role)
  }
  const lower = boneName.toLowerCase()
  if (scope === 'upper_body') return /head|body|chest|spine|waist|arm|hand/.test(lower)
  return scope === 'lower_body'
    ? /pelvis|leg|thigh|shin|foot/.test(lower)
    : /arm|hand|leg|thigh|shin|foot/.test(lower)
}

export function collectResetBones(
  doc: SceneDocument,
  meta: RigPhysicsMeta,
  scope: NonNullable<AnimPoseIkInput['resetLocal']>
): Set<string> {
  const out = new Set<string>()
  for (const node of Object.values(doc.nodes)) {
    if (node.kind === 'group' && matchesResetScope(node.name, meta.boneRoles[node.name], scope)) {
      out.add(node.name)
    }
  }
  return out
}

function upsertClipKeyframe(
  clip: AnimationClip,
  entry: {
    readonly boneName: string
    readonly channel: BoneChannel
    readonly timeSec: number
    readonly value: Vec3
    readonly interpolation: InterpolationMode
  }
): AnimationClip {
  const lower = entry.boneName.toLowerCase()
  const idx = clip.tracks.findIndex(
    (t) => t.boneName.toLowerCase() === lower && t.channel === entry.channel
  )
  const existing = idx >= 0 ? clip.tracks[idx] : undefined
  const kfs = [...(existing?.keyframes ?? [])]
  const kf: Keyframe = {
    id: `kf_ik_${entry.boneName}_${entry.channel}_${Math.round(entry.timeSec * 1000)}`,
    time: round4(entry.timeSec),
    interpolation: entry.interpolation,
    uniform: false,
    dataPoints: [{ pre: roundVec3(entry.value) }]
  }
  const atIdx = kfs.findIndex((item) => Math.abs(item.time - entry.timeSec) <= 1e-4)
  if (atIdx >= 0) kfs[atIdx] = kf
  else kfs.push(kf)
  kfs.sort((a, b) => a.time - b.time)
  const nextTrack: BoneTrack = existing
    ? { ...existing, keyframes: kfs }
    : { boneName: entry.boneName, channel: entry.channel, keyframes: kfs }
  const nextTracks = [...clip.tracks]
  if (idx >= 0) nextTracks[idx] = nextTrack
  else nextTracks.push(nextTrack)
  return { ...clip, tracks: nextTracks }
}

function flipPoseForMirror(
  p: EvaluatedBonePose | undefined,
  order: EulerOrder
): EvaluatedBonePose | undefined {
  if (!p) return undefined
  const pos: Vec3 | undefined = p.position
    ? [-p.position[0], p.position[1], p.position[2]]
    : undefined
  const rotDeg: Vec3 | undefined = p.rotationDeg
    ? [p.rotationDeg[0], -p.rotationDeg[1], -p.rotationDeg[2]]
    : undefined
  return {
    ...(pos ? { position: pos } : {}),
    ...(rotDeg ? { rotationDeg: rotDeg, rotationQuat: quatFromEuler(rotDeg, order) } : {}),
    ...(p.scale ? { scale: p.scale } : {})
  }
}

function setOrDeleteMirroredPose(opts: {
  readonly poses: Map<string, EvaluatedBonePose>
  readonly targetKey: string
  readonly srcPose: EvaluatedBonePose | undefined
  readonly order: EulerOrder
}): void {
  const flipped = opts.srcPose ? flipPoseForMirror(opts.srcPose, opts.order) : undefined
  if (flipped) opts.poses.set(opts.targetKey, flipped)
  else opts.poses.delete(opts.targetKey)
}

export function mirrorSolvedPoses(
  poses: Map<string, EvaluatedBonePose>,
  mode: NonNullable<AnimPoseIkInput['mirror']>,
  order: EulerOrder
): void {
  const pairs: readonly (readonly [string, string])[] = [
    ['arm_l', 'arm_r'],
    ['forearm_l', 'forearm_r'],
    ['hand_l', 'hand_r'],
    ['thigh_l', 'thigh_r'],
    ['shin_l', 'shin_r'],
    ['foot_l', 'foot_r'],
    ['leftArm', 'rightArm'],
    ['leftLeg', 'rightLeg']
  ]
  for (const [lName, rName] of pairs) {
    const lKey = [...poses.keys()].find((k) => k.toLowerCase() === lName.toLowerCase()) ?? lName
    const rKey = [...poses.keys()].find((k) => k.toLowerCase() === rName.toLowerCase()) ?? rName
    const [lp, rp] = [poses.get(lKey), poses.get(rKey)]
    if (mode === 'left_to_right') {
      if (lp) setOrDeleteMirroredPose({ poses, targetKey: rKey, srcPose: lp, order })
    } else if (mode === 'right_to_left') {
      if (rp) setOrDeleteMirroredPose({ poses, targetKey: lKey, srcPose: rp, order })
    } else if (mode === 'swap') {
      setOrDeleteMirroredPose({ poses, targetKey: lKey, srcPose: rp, order })
      setOrDeleteMirroredPose({ poses, targetKey: rKey, srcPose: lp, order })
    }
  }
}

export function applyGroundFeetShift(opts: {
  readonly doc: SceneDocument
  readonly rigMeta: RigPhysicsMeta
  readonly stanceBasePose?: StanceBasePoseConfig
  readonly pelvisName: string | null
  readonly poses: Map<string, EvaluatedBonePose>
  readonly order: EulerOrder
}): number {
  if (!opts.pelvisName) return 0
  const diag = diagnosePoseKinematics({
    doc: opts.doc,
    poses: opts.poses,
    rigMeta: opts.rigMeta,
    stanceBasePose: opts.stanceBasePose,
    eulerOrder: opts.order,
    groundY: 0
  })
  const footMinY = diag.footMinY ?? diag.lowestVertexY
  if (Math.abs(footMinY) <= 1e-4) return 0
  const deltaY = round4(-footMinY)
  const prev = opts.poses.get(opts.pelvisName)
  const pos = prev?.position ?? [0, 0, 0]
  opts.poses.set(opts.pelvisName, { ...prev, position: [pos[0], pos[1] + deltaY, pos[2]] })
  return deltaY
}

export function commitSolvedPoses(
  clip: AnimationClip,
  poses: ReadonlyMap<string, EvaluatedBonePose>,
  opts: {
    readonly commitAll: boolean
    readonly solvedBones: ReadonlySet<string>
    readonly changedChannels?: ReadonlyMap<
      string,
      { readonly position?: boolean; readonly rotation?: boolean }
    >
    readonly timeSec: number
    readonly interpolation: InterpolationMode
  }
): AnimationClip {
  let nextClip = clip
  for (const [boneName, p] of poses.entries()) {
    if (!opts.commitAll && !opts.solvedBones.has(boneName)) continue
    const ch = opts.changedChannels?.get(boneName)
    if (p.position && (!ch || ch.position)) {
      nextClip = upsertClipKeyframe(nextClip, {
        boneName,
        channel: 'position',
        timeSec: opts.timeSec,
        value: p.position,
        interpolation: opts.interpolation
      })
    }
    if (p.rotationDeg && (!ch || ch.rotation)) {
      nextClip = upsertClipKeyframe(nextClip, {
        boneName,
        channel: 'rotation',
        timeSec: opts.timeSec,
        value: p.rotationDeg,
        interpolation: opts.interpolation
      })
    }
  }
  return { ...nextClip, length: Math.max(nextClip.length, opts.timeSec) }
}

function summarizeInspectBones(opts: {
  readonly doc: SceneDocument
  readonly rigMeta: RigPhysicsMeta
  readonly stanceBasePose?: StanceBasePoseConfig
  readonly activeClip: AnimationClip | null
  readonly timeSec: number
}) {
  const order = getFormatProfile(opts.doc.formatId).eulerOrder
  const poses = opts.activeClip
    ? new Map(evaluateClipPose(opts.activeClip, opts.timeSec, { doc: opts.doc, eulerOrder: order }))
    : new Map<string, EvaluatedBonePose>()
  composePoseWithStance(poses, opts.stanceBasePose, { doc: opts.doc, eulerOrder: order })
  const fk = solveSceneForwardKinematics(opts.doc, { poses, eulerOrder: order })
  return Object.values(opts.doc.nodes)
    .filter((n): n is BoneGroupNode => n.kind === 'group')
    .map((b) => {
      const fkEntry = fk.get(b.id)
      const pose = poses.get(b.name)
      const parent = b.parentId ? (opts.doc.nodes[b.parentId]?.name ?? null) : null
      const limit = opts.rigMeta.jointLimits[b.name]
      return {
        name: b.name,
        role: opts.rigMeta.boneRoles[b.name] ?? 'custom',
        parent,
        origin: roundVec3(b.origin),
        worldPos: fkEntry ? roundVec3(fkEntry.worldPos) : roundVec3(b.origin),
        worldQuatDeg: fkEntry ? roundVec3(eulerFromQuat(fkEntry.worldQuat, order)) : [0, 0, 0],
        localPos: pose?.position ? roundVec3(pose.position) : [0, 0, 0],
        localRotDeg: pose?.rotationDeg ? roundVec3(pose.rotationDeg) : [0, 0, 0],
        ...(limit ? { jointLimit: limit } : {})
      }
    })
}

function summarizeInspectClips(v: ResolvedModelAnimContext, includeTracks: boolean | undefined) {
  return v.clips.map((c) => ({
    name: c.name,
    length: c.length,
    loop: c.loop,
    trackCount: c.tracks.length,
    ...(includeTracks ? { tracks: c.tracks } : {}),
    combatFrames: v.sidecar.combatFramesByClip?.[c.name] ?? [],
    effectEvents: c.effects,
    audioTrack: v.sidecar.audioTrackByClip?.[c.name] ?? null
  }))
}

function buildInspectExtras(v: ResolvedModelAnimContext, input: AnimInspectInput) {
  return {
    ...(input.includeAllCubes
      ? {
          cubes: Object.values(v.doc.nodes)
            .filter((n) => n.kind === 'cube')
            .map((c) => ({
              name: c.name,
              from: roundVec3(c.from),
              to: roundVec3(c.to),
              origin: roundVec3(c.origin)
            }))
        }
      : {}),
    ...(input.includeValidation
      ? {
          validation: buildValidationIssues({
            doc: v.doc,
            animText: v.effectiveAnimText,
            sidecar: v.sidecar,
            targetPlatform: 'all'
          })
        }
      : {})
  }
}

/** 检视当前模型骨架、关节限位、挂载片段关键帧与运动学诊断状态。 */
export async function animInspectOp(
  ctx: EditorRuntimeContext,
  session: EditorSession,
  input: AnimInspectInput
): Promise<Result<AnimInspectResult>> {
  const resolved = await resolveModelAnimContext(ctx, session, {
    target: input.target ?? 'auto',
    clipName: input.clipName,
    requireClip: false
  })
  if (!isOk(resolved)) return resolved
  const v = resolved.value
  const timeSec = input.timeSec ?? 0
  const rt = ensureModelAnimRuntime(session)
  return ok({
    tabId: session.tabId,
    target: input.target === 'live' || !v.hasDraft ? 'live' : 'draft',
    targetSource: v.targetSource,
    filePath: session.filePath,
    mountedAnimPath: v.mountedFilePath,
    timeSec,
    bones: summarizeInspectBones({
      doc: v.doc,
      rigMeta: v.sidecar.rigMeta,
      stanceBasePose: v.sidecar.stanceBasePose,
      activeClip: v.activeClip,
      timeSec
    }),
    bendConfig: (v.sidecar.bendConfig ?? null) as Record<string, unknown> | null,
    stanceBasePose: (v.sidecar.stanceBasePose ?? null) as Record<string, unknown> | null,
    clips: summarizeInspectClips(v, input.includeTracks),
    activeClipName: v.activeClip ? v.activeClip.name : null,
    attachments: rt.attachments,
    previewModel: stripExternalPreviewRawText(rt.previewModel),
    draftStatus: {
      hasDraft: v.hasDraft,
      baseChanged: v.baseChanged,
      draftId: rt.draft ? rt.draft.draftId : null,
      draftLabel: rt.draft ? rt.draft.label : null
    },
    ...buildInspectExtras(v, input)
  })
}

export function buildModelAnimSceneView(
  summary: EditorTabSummary,
  selectedPath: string | null
): JsonUiSceneView {
  return {
    ...summary,
    rgba: new Uint8Array(0),
    width: 0,
    height: 0,
    scale: 1,
    namespace: '',
    ref: '',
    refs: [],
    scenarios: [],
    tree: [],
    nodes: [],
    labels: [],
    diagnostics: [],
    renderMs: 0,
    selectedPath,
    target: 'live'
  }
}
