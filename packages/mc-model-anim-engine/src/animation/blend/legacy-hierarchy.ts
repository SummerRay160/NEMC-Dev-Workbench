/** 原版 6 骨平级旧动画在虚拟双段躯干层级下的局部原点与旋转逆补偿。 */
import {
  findBoneNode,
  type AnimationClip,
  type BoneGroupNode,
  type BoneTrack,
  type EulerOrder,
  type SceneDocument,
  type Vec3,
  type Vec4,
  type VirtualTorsoExpansionMeta
} from '../../ir'
import {
  eulerFromQuat,
  quatFromEuler,
  quatMultiply,
  quatNormalize,
  quatRotateVec3,
  vec3Add,
  vec3Sub
} from '../../math'
import { getFormatProfile, type ModelFormatProfile } from '../../profile'
import type { CompiledAnimationClip } from './clip-compile'

export interface LegacyPoseEntry {
  readonly position?: Vec3
  readonly rotationDeg?: Vec3
  readonly rotationQuat?: Vec4
  readonly scale?: Vec3
}

export interface LegacyBlendLayerRef {
  readonly clip: AnimationClip | CompiledAnimationClip
  readonly weight?: number
}

const IDENTITY_QUAT: Vec4 = [0, 0, 0, 1]
const ZERO_VEC3: Vec3 = [0, 0, 0]
const quatConj = (q: Vec4): Vec4 => [-q[0], -q[1], -q[2], q[3]]
const isZeroVec3 = (v: Vec3): boolean => Math.hypot(v[0], v[1], v[2]) <= 1e-6
const isIdentityQuat = (q: Vec4): boolean =>
  Math.hypot(q[0], q[1], q[2]) <= 1e-6 && Math.abs(Math.abs(q[3]) - 1) <= 1e-6

function extractTracks(
  clipOrLayers: AnimationClip | CompiledAnimationClip | readonly LegacyBlendLayerRef[]
): readonly BoneTrack[] {
  if (Array.isArray(clipOrLayers)) {
    const out: BoneTrack[] = []
    for (const layer of clipOrLayers) {
      if (layer.weight !== undefined && layer.weight <= 1e-6) continue
      const clip = 'clip' in layer.clip ? layer.clip.clip : layer.clip
      for (const tr of clip.tracks) out.push(tr)
    }
    return out
  }
  const single = clipOrLayers as AnimationClip | CompiledAnimationClip
  return 'clip' in single ? single.clip.tracks : single.tracks
}

function isLegacyFlatEvaluation(tracks: readonly BoneTrack[], doc: SceneDocument): boolean {
  const meta = doc.virtualTorsoMeta
  if (!meta) return false
  const virtualLower = new Set([
    meta.pelvisName.toLowerCase(),
    meta.waistName.toLowerCase(),
    meta.chestName.toLowerCase()
  ])
  const legacyLower = new Set([
    meta.legacyBodyName.toLowerCase(),
    ...meta.reparentedFromRoot.map((n) => n.toLowerCase())
  ])
  let hasLegacy = false
  for (const tr of tracks) {
    const lower = tr.boneName.toLowerCase()
    if (virtualLower.has(lower)) return false
    if (legacyLower.has(lower)) hasLegacy = true
  }
  return hasLegacy
}

function findGroupByName(doc: SceneDocument, name: string): BoneGroupNode | null {
  const node = findBoneNode(doc, name)
  return node?.kind === 'group' ? node : null
}

function takePoseCaseInsensitive(
  poses: Map<string, LegacyPoseEntry>,
  name: string,
  remove: boolean
): LegacyPoseEntry | undefined {
  const exact = poses.get(name)
  if (exact) {
    if (remove) poses.delete(name)
    return exact
  }
  const lower = name.toLowerCase()
  for (const [k, v] of poses.entries()) {
    if (k.toLowerCase() === lower) {
      if (remove) poses.delete(k)
      return v
    }
  }
  return undefined
}

function resolvePoseQuat(pose: LegacyPoseEntry | undefined, order: EulerOrder): Vec4 {
  if (pose?.rotationQuat) return pose.rotationQuat
  if (pose?.rotationDeg) return quatFromEuler(pose.rotationDeg, order)
  return IDENTITY_QUAT
}

const hasPoseRotation = (rp: LegacyPoseEntry | undefined): boolean =>
  rp !== undefined && (rp.rotationDeg !== undefined || rp.rotationQuat !== undefined)

function buildCompensatedPoseEntry(
  compPos: Vec3,
  compQuat: Vec4,
  opts: { readonly repPose?: LegacyPoseEntry; readonly order: EulerOrder }
): LegacyPoseEntry | null {
  const rp = opts.repPose
  const keepPos = !isZeroVec3(compPos) || rp?.position !== undefined
  const keepRot = !isIdentityQuat(compQuat) || hasPoseRotation(rp)
  if (!rp && !keepPos && !keepRot) return null
  const out: { position?: Vec3; rotationDeg?: Vec3; rotationQuat?: Vec4; scale?: Vec3 } = {}
  if (keepPos) out.position = compPos
  if (keepRot) {
    out.rotationDeg = eulerFromQuat(compQuat, opts.order)
    out.rotationQuat = compQuat
  }
  if (rp?.scale !== undefined) out.scale = rp.scale
  return out
}

function compensateSingleReparentedBone(
  outPoses: Map<string, LegacyPoseEntry>,
  doc: SceneDocument,
  opts: {
    readonly repName: string
    readonly pelvisId: string
    readonly pelvisOrigin: Vec3
    readonly chestOrigin: Vec3
    readonly wChestPos: Vec3
    readonly wChestQuat: Vec4
    readonly order: EulerOrder
  }
): void {
  const meta = doc.virtualTorsoMeta
  const repNode = findGroupByName(doc, opts.repName)
  if (!meta || !repNode) return
  const underPelvis = repNode.parentId === opts.pelvisId
  const parentOrigin = underPelvis ? opts.pelvisOrigin : opts.chestOrigin
  const wParentPos = underPelvis ? opts.pelvisOrigin : opts.wChestPos
  const wParentQuat = underPelvis ? IDENTITY_QUAT : opts.wChestQuat
  const repPose = takePoseCaseInsensitive(outPoses, opts.repName, false)
  const repOrig = meta.originalOrigins[opts.repName] ?? repNode.origin
  const qBind = quatFromEuler(repNode.rotation, opts.order)
  const wLegPos = vec3Add(repOrig, repPose?.position ?? ZERO_VEC3)
  const wLegQuat = quatNormalize(quatMultiply(qBind, resolvePoseQuat(repPose, opts.order)))
  const compPos = vec3Sub(
    quatRotateVec3(quatConj(wParentQuat), vec3Sub(wLegPos, wParentPos)),
    vec3Sub(repOrig, parentOrigin)
  )
  const compQuat = quatNormalize(
    quatMultiply(quatConj(qBind), quatMultiply(quatConj(wParentQuat), wLegQuat))
  )
  const entry = buildCompensatedPoseEntry(compPos, compQuat, { repPose, order: opts.order })
  if (entry) outPoses.set(repNode.name, entry)
}

interface VirtualTorsoPoseWriteInput {
  readonly pelvisNode: BoneGroupNode
  readonly waistNode?: BoneGroupNode | null
  readonly chestNode: BoneGroupNode
  readonly order: EulerOrder
}

function composeVirtualPoseEntry(
  base: LegacyPoseEntry | undefined,
  overlay: LegacyPoseEntry,
  order: EulerOrder
): LegacyPoseEntry {
  if (!base) return overlay
  const pos = vec3Add(base.position ?? ZERO_VEC3, overlay.position ?? ZERO_VEC3)
  const quat = quatNormalize(
    quatMultiply(resolvePoseQuat(base, order), resolvePoseQuat(overlay, order))
  )
  const scale: Vec3 | undefined =
    base.scale && overlay.scale
      ? [
          base.scale[0] * overlay.scale[0],
          base.scale[1] * overlay.scale[1],
          base.scale[2] * overlay.scale[2]
        ]
      : (overlay.scale ?? base.scale)
  return {
    position: pos,
    rotationDeg: eulerFromQuat(quat, order),
    rotationQuat: quat,
    ...(scale ? { scale } : {})
  }
}

/** 将原版单骨 body 旋转与平移按 waist 真实枢轴无漂移回写至虚拟脊柱层级。 */
function writeVirtualTorsoPoses(
  outPoses: Map<string, LegacyPoseEntry>,
  meta: VirtualTorsoExpansionMeta,
  opts: VirtualTorsoPoseWriteInput
): { readonly wChestPos: Vec3; readonly wChestQuat: Vec4 } {
  const bodyPose = takePoseCaseInsensitive(outPoses, meta.legacyBodyName, true)
  const bodyPos = bodyPose?.position ?? ZERO_VEC3
  const bodyQuat = resolvePoseQuat(bodyPose, opts.order)
  const bodyEulerDeg = bodyPose?.rotationDeg ?? eulerFromQuat(bodyQuat, opts.order)
  const waistOrigin = opts.waistNode?.origin ?? opts.pelvisNode.origin
  const chestOrigin = opts.chestNode.origin
  const legacyBodyOrigin = meta.originalOrigins[meta.legacyBodyName] ?? chestOrigin
  const deltaPivot = vec3Sub(legacyBodyOrigin, waistOrigin)
  const waistLocalPos = vec3Add(bodyPos, vec3Sub(deltaPivot, quatRotateVec3(bodyQuat, deltaPivot)))
  const identityPose: LegacyPoseEntry = {
    position: ZERO_VEC3,
    rotationDeg: ZERO_VEC3,
    rotationQuat: IDENTITY_QUAT
  }
  const existingPelvis = takePoseCaseInsensitive(outPoses, meta.pelvisName, false)
  const existingWaist = takePoseCaseInsensitive(outPoses, meta.waistName, false)
  const existingChest = takePoseCaseInsensitive(outPoses, meta.chestName, false)
  const waistOverlay: LegacyPoseEntry = {
    position: waistLocalPos,
    rotationDeg: bodyEulerDeg,
    rotationQuat: bodyQuat,
    ...(bodyPose?.scale ? { scale: bodyPose.scale } : {})
  }
  outPoses.set(meta.pelvisName, existingPelvis ?? identityPose)
  outPoses.set(meta.waistName, composeVirtualPoseEntry(existingWaist, waistOverlay, opts.order))
  outPoses.set(meta.chestName, existingChest ?? identityPose)
  const wChestPos = vec3Add(
    vec3Add(waistOrigin, waistLocalPos),
    quatRotateVec3(bodyQuat, vec3Sub(chestOrigin, waistOrigin))
  )
  return { wChestPos, wChestQuat: bodyQuat }
}

/** 对展开虚拟双段躯干后的场景，将原版 6 骨平级动画补偿映射至 waist / chest / pelvis 子树。 */
export function applyLegacySixBoneCompensation(
  outPoses: Map<string, LegacyPoseEntry>,
  doc: SceneDocument,
  opts: {
    readonly clipOrLayers: AnimationClip | CompiledAnimationClip | readonly LegacyBlendLayerRef[]
    readonly profile?: ModelFormatProfile
    readonly eulerOrder?: EulerOrder
  }
): void {
  const meta = doc.virtualTorsoMeta
  if (!meta) return
  const tracks = extractTracks(opts.clipOrLayers)
  if (!isLegacyFlatEvaluation(tracks, doc)) return
  const pelvisNode = findGroupByName(doc, meta.pelvisName)
  const waistNode = findGroupByName(doc, meta.waistName)
  const chestNode = findGroupByName(doc, meta.chestName)
  if (!pelvisNode || !chestNode) return
  const order =
    opts.eulerOrder ?? opts.profile?.eulerOrder ?? getFormatProfile(doc.formatId).eulerOrder
  const { wChestPos, wChestQuat } = writeVirtualTorsoPoses(outPoses, meta, {
    pelvisNode,
    waistNode,
    chestNode,
    order
  })
  for (const repName of meta.reparentedFromRoot) {
    compensateSingleReparentedBone(outPoses, doc, {
      repName,
      pelvisId: pelvisNode.id,
      pelvisOrigin: pelvisNode.origin,
      chestOrigin: chestNode.origin,
      wChestPos,
      wChestQuat,
      order
    })
  }
}
