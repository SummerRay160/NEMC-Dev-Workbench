/** 次级弹簧躯干防穿模约束：将进入角色胸腰包围盒的弹簧末端推回外表面并消除法向穿入速度。 */
import type { CubeNode, SceneDocument, Vec3 } from '../ir'
import type { RigSecondarySpringChain } from '../ir/rig'
import {
  mat4Invert,
  mat4TransformDirection,
  mat4TransformPoint,
  vec3Add,
  vec3Dot,
  vec3Length,
  vec3Normalize,
  vec3Scale,
  vec3Sub,
  type FkBoneTransform
} from '../math'

export interface TorsoColliderBox {
  readonly boneName: string
  readonly minLocal: Vec3
  readonly maxLocal: Vec3
}

const TORSO_BONE_PAT = /^(?:body|chest|torso|waist|pelvis|upper_body|lower_body)$/i
const PENETRATION_EPS = 1e-3

/** 从角色躯干骨骼提取局域防穿模包围盒列表（排除弹簧链自身骨骼）。 */
export function collectTorsoColliderBoxes(
  doc: SceneDocument,
  chain: RigSecondarySpringChain
): TorsoColliderBox[] {
  const chainBones = new Set(chain.boneNames.map((n) => n.toLowerCase()))
  const boxes: TorsoColliderBox[] = []
  for (const node of Object.values(doc.nodes)) {
    if (node.kind !== 'group' || chainBones.has(node.name.toLowerCase())) continue
    if (!TORSO_BONE_PAT.test(node.name)) continue
    for (const cid of node.children) {
      const cube = doc.nodes[cid] as CubeNode | undefined
      if (cube?.kind !== 'cube') continue
      const inf = cube.inflate
      boxes.push({
        boneName: node.name,
        minLocal: [
          Math.min(cube.from[0], cube.to[0]) - inf - node.origin[0],
          Math.min(cube.from[1], cube.to[1]) - inf - node.origin[1],
          Math.min(cube.from[2], cube.to[2]) - inf - node.origin[2]
        ],
        maxLocal: [
          Math.max(cube.from[0], cube.to[0]) + inf - node.origin[0],
          Math.max(cube.from[1], cube.to[1]) + inf - node.origin[1],
          Math.max(cube.from[2], cube.to[2]) + inf - node.origin[2]
        ]
      })
    }
  }
  return boxes
}

function findFkLower(
  fkMap: ReadonlyMap<string, FkBoneTransform>,
  name: string
): FkBoneTransform | undefined {
  const lower = name.toLowerCase()
  for (const entry of fkMap.values()) {
    if (entry.boneName.toLowerCase() === lower) return entry
  }
  return undefined
}

function pushPointOutOfLocalBox(
  localPt: Vec3,
  localPivot: Vec3,
  box: TorsoColliderBox
): { readonly pushedLocal: Vec3; readonly normalLocal: Vec3 } | null {
  const { minLocal: lo, maxLocal: hi } = box
  const dxLo = localPt[0] - lo[0]
  const dxHi = hi[0] - localPt[0]
  const dyLo = localPt[1] - lo[1]
  const dyHi = hi[1] - localPt[1]
  const dzLo = localPt[2] - lo[2]
  const dzHi = hi[2] - localPt[2]
  const minPen = Math.min(dxLo, dxHi, dyLo, dyHi, dzLo, dzHi)
  if (minPen <= PENETRATION_EPS) return null

  const candidates: readonly {
    readonly dist: number
    readonly axis: 0 | 1 | 2
    readonly val: number
    readonly sign: number
  }[] = [
    { dist: dxLo, axis: 0, val: lo[0], sign: -1 },
    { dist: dxHi, axis: 0, val: hi[0], sign: 1 },
    { dist: dyLo, axis: 1, val: lo[1], sign: -1 },
    { dist: dyHi, axis: 1, val: hi[1], sign: 1 },
    { dist: dzLo, axis: 2, val: lo[2], sign: -1 },
    { dist: dzHi, axis: 2, val: hi[2], sign: 1 }
  ]

  // 优先选择与骨骼枢轴位于同侧的最近出口面，防止披风穿过躯干中心逃逸到对侧
  const sameSide = candidates.filter((c) =>
    c.sign < 0 ? localPivot[c.axis] <= lo[c.axis] + 0.5 : localPivot[c.axis] >= hi[c.axis] - 0.5
  )
  const pool = sameSide.length > 0 ? sameSide : candidates
  let best = pool[0]
  for (const c of pool) {
    if (!best || c.dist < best.dist) best = c
  }
  if (!best) return null
  const pushed: [number, number, number] = [localPt[0], localPt[1], localPt[2]]
  pushed[best.axis] = best.val
  const normal: [number, number, number] = [0, 0, 0]
  normal[best.axis] = best.sign
  return { pushedLocal: pushed, normalLocal: normal }
}

/** 将弹簧末端位置投影出躯干防穿模包围盒并保持骨长不变，同时剔除向内穿入速度。 */
export function resolveTorsoAntiClipping(opts: {
  readonly boxes: readonly TorsoColliderBox[]
  readonly fkMap: ReadonlyMap<string, FkBoneTransform>
  readonly pivotWorld: Vec3
  readonly tipPos: Vec3
  readonly tipVel: Vec3
  readonly length: number
}): { readonly tipPos: Vec3; readonly tipVel: Vec3 } {
  if (opts.boxes.length === 0) return { tipPos: opts.tipPos, tipVel: opts.tipVel }
  let tipPos = opts.tipPos
  let tipVel = opts.tipVel
  for (const box of opts.boxes) {
    const fk = findFkLower(opts.fkMap, box.boneName)
    if (!fk) continue
    const invMat = mat4Invert(fk.worldMat)
    if (!invMat) continue
    const localTip = mat4TransformPoint(invMat, tipPos)
    const localPivot = mat4TransformPoint(invMat, opts.pivotWorld)
    const hit = pushPointOutOfLocalBox(localTip, localPivot, box)
    if (!hit) continue
    const pushedWorld = mat4TransformPoint(fk.worldMat, hit.pushedLocal)
    const delta = vec3Sub(pushedWorld, opts.pivotWorld)
    const dir = vec3Length(delta) > 1e-6 ? vec3Normalize(delta) : ([0, -1, 0] as Vec3)
    tipPos = vec3Add(opts.pivotWorld, vec3Scale(dir, opts.length))
    const worldNormal = vec3Normalize(mat4TransformDirection(fk.worldMat, hit.normalLocal))
    const inward = vec3Dot(tipVel, worldNormal)
    if (inward < 0) tipVel = vec3Sub(tipVel, vec3Scale(worldNormal, inward))
  }
  return { tipPos, tipVel }
}
