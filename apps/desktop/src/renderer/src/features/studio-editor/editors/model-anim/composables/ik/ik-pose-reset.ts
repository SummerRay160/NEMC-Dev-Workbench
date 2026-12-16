/** 中轴姿态快速回正：仅重置骨盆、胸腰与头部关键帧，严格保护四肢及挂点骨骼轨道。 */
import {
  inferRigPhysicsMeta,
  unwrapEulerTrack,
  type AnimationClip,
  type BoneChannel,
  type BoneGroupNode,
  type BoneTrack,
  type EulerOrder,
  type Keyframe,
  type ModelFormatProfile,
  type RigBoneRole,
  type RigPhysicsMeta,
  type SceneDocument
} from '@workbench/mc-model-anim-engine'
import type { EditorSubmode } from '../../../../../../../../shared/dto/studio-editor'
import { upsertKeyframeOnClip } from '../../timeline/timeline-ops'

export type CentralPoseResetScope = 'auto' | 'all_central' | 'head' | 'torso' | 'pelvis'
type CentralGroup = 'head' | 'torso' | 'pelvis'

const TIME_EPS = 0.002
const ALL_CENTRAL: readonly CentralGroup[] = ['head', 'torso', 'pelvis']

function mapRoleToCentralGroup(role: RigBoneRole | undefined): CentralGroup | null {
  if (role === 'head') return 'head'
  if (role === 'chest' || role === 'spine') return 'torso'
  if (role === 'pelvis') return 'pelvis'
  return null
}

function buildRoleMapLower(rigMeta: RigPhysicsMeta): Map<string, RigBoneRole> {
  const map = new Map<string, RigBoneRole>()
  for (const [name, role] of Object.entries(rigMeta.boneRoles)) {
    map.set(name.toLowerCase(), role)
  }
  return map
}

function resolveOwningGroup(doc: SceneDocument, nodeId: string): BoneGroupNode | null {
  let cur = doc.nodes[nodeId]
  while (cur) {
    if (cur.kind === 'group') return cur
    cur = cur.parentId ? doc.nodes[cur.parentId] : undefined
  }
  return null
}

function resolveTargetCentralGroups(
  doc: SceneDocument,
  roleMap: ReadonlyMap<string, RigBoneRole>,
  opts?: { readonly scope?: CentralPoseResetScope; readonly selectedNodeIds?: readonly string[] }
): Set<CentralGroup> {
  const scope = opts?.scope ?? 'auto'
  if (scope === 'all_central') return new Set(ALL_CENTRAL)
  if (scope !== 'auto') return new Set([scope])
  const selected = new Set<CentralGroup>()
  for (const id of opts?.selectedNodeIds ?? []) {
    const group = resolveOwningGroup(doc, id)
    const cg = group ? mapRoleToCentralGroup(roleMap.get(group.name.toLowerCase())) : null
    if (cg) selected.add(cg)
  }
  return selected.size > 0 ? selected : new Set(ALL_CENTRAL)
}

/** 解析当前重置范围对应的中轴骨骼列表（严格排除四肢、挂点与自定义骨骼）。 */
export function resolveCentralResetBoneNames(
  doc: SceneDocument,
  rigMeta: RigPhysicsMeta | null,
  opts?: { readonly scope?: CentralPoseResetScope; readonly selectedNodeIds?: readonly string[] }
): { readonly rotationBones: readonly string[]; readonly positionBones: readonly string[] } {
  const meta = rigMeta ?? inferRigPhysicsMeta(doc)
  const roleMap = buildRoleMapLower(meta)
  const groups = resolveTargetCentralGroups(doc, roleMap, opts)
  const rotationBones: string[] = []
  const positionBones: string[] = []
  const seen = new Set<string>()
  for (const node of Object.values(doc.nodes)) {
    if (node.kind !== 'group') continue
    const lower = node.name.toLowerCase()
    if (seen.has(lower)) continue
    const role = roleMap.get(lower)
    const cg = mapRoleToCentralGroup(role)
    if (!cg || !groups.has(cg)) continue
    seen.add(lower)
    rotationBones.push(node.name)
    if (role === 'pelvis') positionBones.push(node.name)
  }
  return { rotationBones, positionBones }
}

function isZeroChannelVec(v: readonly unknown[] | undefined, isRotation: boolean): boolean {
  if (!v) return false
  for (const ax of [0, 1, 2] as const) {
    const num = Number(v[ax])
    if (!Number.isFinite(num)) return false
    const err = isRotation ? Math.abs((((num % 360) + 540) % 360) - 180) : Math.abs(num)
    if (err > 1e-4) return false
  }
  return true
}

function isNeutralAtTime(track: BoneTrack, tRounded: number): boolean {
  const kf = track.keyframes.find((k) => Math.abs(k.time - tRounded) < TIME_EPS)
  const dp = kf?.dataPoints[0]
  if (!dp) return false
  const isRot = track.channel === 'rotation'
  return (
    isZeroChannelVec(dp.pre, isRot) && (dp.post === undefined || isZeroChannelVec(dp.post, isRot))
  )
}

function buildNeutralKeyframe(track: BoneTrack, tRounded: number): Keyframe {
  const old = track.keyframes.find((k) => Math.abs(k.time - tRounded) < TIME_EPS)
  if (old) {
    return {
      id: old.id,
      time: old.time,
      interpolation: old.interpolation === 'bezier' ? 'linear' : old.interpolation,
      uniform: old.uniform,
      dataPoints: [{ pre: [0, 0, 0] }]
    }
  }
  return {
    id: `kf_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    time: tRounded,
    interpolation: 'linear',
    uniform: false,
    dataPoints: [{ pre: [0, 0, 0] }]
  }
}

function resetSingleChannelTrack(
  clip: AnimationClip,
  req: {
    readonly boneName: string
    readonly channel: BoneChannel
    readonly tRounded: number
    readonly order: EulerOrder
  }
): { readonly nextClip: AnimationClip; readonly touchedBone: string | null } {
  const lower = req.boneName.toLowerCase()
  const idx = clip.tracks.findIndex(
    (tr) => tr.boneName.toLowerCase() === lower && tr.channel === req.channel
  )
  const track = idx >= 0 ? clip.tracks[idx] : undefined
  if (!track) return { nextClip: clip, touchedBone: null }
  if (track.keyframes.every((kf) => Math.abs(kf.time - req.tRounded) < TIME_EPS)) {
    const tracks = clip.tracks.filter((_, i) => i !== idx)
    return { nextClip: { ...clip, tracks }, touchedBone: track.boneName }
  }
  if (isNeutralAtTime(track, req.tRounded)) return { nextClip: clip, touchedBone: null }
  let nextClip = upsertKeyframeOnClip(clip, {
    boneName: track.boneName,
    channel: req.channel,
    keyframe: buildNeutralKeyframe(track, req.tRounded)
  })
  if (req.channel === 'rotation') {
    const tracks = nextClip.tracks.map((tr) =>
      tr.boneName === track.boneName && tr.channel === 'rotation' && tr.keyframes.length >= 2
        ? unwrapEulerTrack(tr, { order: req.order })
        : tr
    )
    nextClip = { ...nextClip, tracks }
  }
  return { nextClip, touchedBone: track.boneName }
}

/** 在指定时间点回正目标中轴骨骼关键帧：仅当前帧有关键帧则移除轨道，多帧轨则写入零值并解缠。 */
export function resetCentralPoseKeyframes(opts: {
  readonly doc: SceneDocument
  readonly rigMeta: RigPhysicsMeta | null
  readonly clip: AnimationClip
  readonly timeSec: number
  readonly scope?: CentralPoseResetScope
  readonly selectedNodeIds?: readonly string[]
  readonly eulerOrder?: EulerOrder
}): { readonly nextClip: AnimationClip; readonly resetBones: readonly string[] } {
  const tRounded = Number(opts.timeSec.toFixed(3))
  const order = opts.eulerOrder ?? 'ZYX'
  const { rotationBones, positionBones } = resolveCentralResetBoneNames(opts.doc, opts.rigMeta, {
    scope: opts.scope,
    selectedNodeIds: opts.selectedNodeIds
  })
  let nextClip = opts.clip
  const resetBones = new Set<string>()
  const targets: readonly (readonly [string, BoneChannel])[] = [
    ...rotationBones.map((b) => [b, 'rotation'] as const),
    ...positionBones.map((b) => [b, 'position'] as const)
  ]
  for (const [boneName, channel] of targets) {
    const res = resetSingleChannelTrack(nextClip, { boneName, channel, tRounded, order })
    nextClip = res.nextClip
    if (res.touchedBone) resetBones.add(res.touchedBone)
  }
  return { nextClip, resetBones: [...resetBones] }
}

/** 创建编辑器级中轴姿态回正回调：先取消活跃拖拽，再单步提交撤销栈。 */
export function createCentralPoseResetAction(opts: {
  readonly submode: () => EditorSubmode
  readonly getDoc: () => SceneDocument | null
  readonly getRigMeta: () => RigPhysicsMeta | null
  readonly getProfile: () => ModelFormatProfile | null
  readonly getClips: () => readonly AnimationClip[]
  readonly getClipId: () => string | null
  readonly getCurrentTime: () => number
  readonly getSelectedNodeIds: () => readonly string[]
  readonly cancelDrag: () => boolean
  readonly commitClips: (next: readonly AnimationClip[]) => Promise<void> | void
}): (scope?: CentralPoseResetScope) => boolean {
  return (scope = 'auto'): boolean => {
    if (opts.submode() !== 'animation') return false
    opts.cancelDrag()
    const doc = opts.getDoc()
    const clips = opts.getClips()
    const activeClip = clips.find((c) => c.id === opts.getClipId()) ?? clips[0] ?? null
    if (!doc || !activeClip) return false
    const { nextClip } = resetCentralPoseKeyframes({
      doc,
      rigMeta: opts.getRigMeta(),
      clip: activeClip,
      timeSec: opts.getCurrentTime(),
      scope,
      selectedNodeIds: opts.getSelectedNodeIds(),
      eulerOrder: opts.getProfile()?.eulerOrder
    })
    if (nextClip === activeClip) return false
    void opts.commitClips(clips.map((c) => (c.id === nextClip.id ? nextClip : c)))
    return true
  }
}
