/** Mesh 与 Armature / ArmatureBone 控制器：多边形网格、八面体骨骼可视化与 LBS 蒙皮。 */
import { buildMeshSkinningData, type MeshFaceGroup } from '@workbench/mc-model-anim-engine'
import * as THREE from 'three'
import type {
  ArmatureBoneNode,
  ArmatureNode,
  MeshNode,
  SceneDocumentLike,
  Vec3
} from './node-types'

const DEG_TO_RAD = Math.PI / 180

export interface MeshBuildResult {
  readonly mesh: THREE.Mesh
  readonly basePositions: Float32Array
  readonly baseNormals: Float32Array
  readonly vertexBoneBindings: readonly (readonly {
    readonly boneId: string
    readonly weight: number
  }[])[]
}

export interface ArmatureBuildResult {
  readonly root: THREE.Group
  readonly bonesById: ReadonlyMap<string, THREE.Bone>
  readonly bindInverses: ReadonlyMap<string, THREE.Matrix4>
}

export interface MeshControllerOptions {
  readonly texSize: readonly [number, number]
  readonly parentOrigin?: Vec3
  readonly eulerOrder?: 'ZYX' | 'XYZ'
}

type MeshMaterialInput = THREE.Material | ((textureId: string | null) => THREE.Material)

function posKey(x: number, y: number, z: number): string {
  return `${x.toFixed(4)},${y.toFixed(4)},${z.toFixed(4)}`
}

function buildVertexBoneBindings(
  node: MeshNode,
  positions: Float32Array
): (readonly { readonly boneId: string; readonly weight: number }[])[] {
  const byPos = new Map<string, readonly { readonly boneId: string; readonly weight: number }[]>()
  for (const [vid, pos] of Object.entries(node.vertices)) {
    const weights = node.skinWeights?.[vid]
    if (weights && weights.length > 0) {
      byPos.set(posKey(pos[0], pos[1], pos[2]), weights)
    }
  }
  const vertCount = positions.length / 3
  const out: (readonly { readonly boneId: string; readonly weight: number }[])[] = []
  for (let i = 0; i < vertCount; i++) {
    const k = posKey(positions[i * 3] ?? 0, positions[i * 3 + 1] ?? 0, positions[i * 3 + 2] ?? 0)
    out.push(byPos.get(k) ?? [])
  }
  return out
}

function resolveMeshMaterialArray(
  groups: readonly MeshFaceGroup[],
  materialInput: MeshMaterialInput
): THREE.Material | THREE.Material[] {
  if (typeof materialInput !== 'function') return materialInput
  const byIndex: THREE.Material[] = []
  for (const g of groups) {
    if (!byIndex[g.materialIndex]) {
      byIndex[g.materialIndex] = materialInput(g.textureId)
    }
  }
  if (byIndex.length === 0) return materialInput(null)
  return byIndex.length === 1 && byIndex[0] ? byIndex[0] : byIndex
}

/** 委托核心引擎 buildMeshSkinningData 构建 MeshNode 缓冲、多材质分组与蒙皮权重表。 */
export function buildMeshController(
  node: MeshNode,
  materialInput: MeshMaterialInput,
  opts: MeshControllerOptions | readonly [number, number]
): MeshBuildResult {
  const resolvedOpts: MeshControllerOptions = 'texSize' in opts ? opts : { texSize: opts }
  const data = buildMeshSkinningData(
    {
      ...node,
      parentId: node.parentId ?? null,
      colorIndex: node.colorIndex ?? 0,
      visible: node.visible ?? true,
      locked: node.locked ?? false,
      export: node.export ?? true
    },
    {},
    resolvedOpts.texSize
  )
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(data.positions), 3))
  geometry.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(data.normals), 3))
  geometry.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(data.uvs), 2))
  const vertCount = data.positions.length / 3
  geometry.setAttribute('highlight', new THREE.BufferAttribute(new Uint8Array(vertCount), 1, false))
  geometry.setIndex(new THREE.BufferAttribute(new Uint32Array(data.indices), 1))
  for (const g of data.groups) {
    geometry.addGroup(g.start, g.count, g.materialIndex)
  }
  geometry.userData.faceKeys = data.faceKeys
  geometry.computeBoundingBox()
  geometry.computeBoundingSphere()

  const parentOrigin = resolvedOpts.parentOrigin ?? [0, 0, 0]
  const eulerOrder = resolvedOpts.eulerOrder ?? 'ZYX'
  const mesh = new THREE.Mesh(geometry, resolveMeshMaterialArray(data.groups, materialInput))
  mesh.name = node.name
  mesh.position.set(
    node.origin[0] - parentOrigin[0],
    node.origin[1] - parentOrigin[1],
    node.origin[2] - parentOrigin[2]
  )
  mesh.rotation.set(
    node.rotation[0] * DEG_TO_RAD,
    node.rotation[1] * DEG_TO_RAD,
    node.rotation[2] * DEG_TO_RAD,
    eulerOrder
  )
  mesh.visible = node.visible ?? true
  mesh.userData = { nodeId: node.id, nodeKind: 'mesh', locked: node.locked ?? false }

  return {
    mesh,
    basePositions: new Float32Array(data.positions),
    baseNormals: new Float32Array(data.normals),
    vertexBoneBindings: buildVertexBoneBindings(node, data.positions)
  }
}

function createOctahedralBoneGeometry(length: number, width: number): THREE.BufferGeometry {
  const h = Math.max(0.5, length)
  const w = Math.max(0.25, width * 0.5)
  const mid = Math.min(h * 0.2, w * 1.2)
  const ring: readonly [number, number][] = [
    [-w, -w],
    [w, -w],
    [w, w],
    [-w, w]
  ]
  const pts: number[] = []
  for (let i = 0; i < 4; i++) {
    const a = ring[i] ?? [0, 0]
    const b = ring[(i + 1) % 4] ?? [0, 0]
    pts.push(0, 0, 0, a[0], mid, a[1], b[0], mid, b[1])
    pts.push(0, h, 0, b[0], mid, b[1], a[0], mid, a[1])
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3))
  geo.computeVertexNormals()
  return geo
}

interface BoneAttachContext {
  readonly doc: SceneDocumentLike
  readonly parentOrigin: Vec3
  readonly parentObj: THREE.Object3D
  readonly bonesById: Map<string, THREE.Bone>
  readonly eulerOrder: 'ZYX' | 'XYZ'
}

function attachArmatureBoneRecursive(boneNode: ArmatureBoneNode, ctx: BoneAttachContext): void {
  const bone = new THREE.Bone()
  bone.name = boneNode.name
  bone.position.set(
    boneNode.origin[0] - ctx.parentOrigin[0],
    boneNode.origin[1] - ctx.parentOrigin[1],
    boneNode.origin[2] - ctx.parentOrigin[2]
  )
  bone.rotation.set(
    boneNode.rotation[0] * DEG_TO_RAD,
    boneNode.rotation[1] * DEG_TO_RAD,
    boneNode.rotation[2] * DEG_TO_RAD,
    ctx.eulerOrder
  )
  bone.visible = boneNode.visible ?? true
  bone.userData = {
    nodeId: boneNode.id,
    nodeKind: 'armature_bone',
    fixPosition: bone.position.clone()
  }
  const visual = new THREE.Mesh(
    createOctahedralBoneGeometry(boneNode.length, boneNode.width),
    new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      wireframe: true,
      transparent: true,
      opacity: 0.75,
      depthTest: false
    })
  )
  visual.renderOrder = 900
  visual.userData = { nodeId: boneNode.id, nodeKind: 'armature_bone' }
  bone.add(visual)
  ctx.parentObj.add(bone)
  ctx.bonesById.set(boneNode.id, bone)
  for (const childId of boneNode.children) {
    const child = ctx.doc.nodes[childId]
    if (child?.kind === 'armature_bone') {
      attachArmatureBoneRecursive(child, {
        doc: ctx.doc,
        parentOrigin: boneNode.origin,
        parentObj: bone,
        bonesById: ctx.bonesById,
        eulerOrder: ctx.eulerOrder
      })
    }
  }
}

/** 构建 Armature 与 ArmatureBone 骨骼层次及初始逆绑定矩阵。 */
export function buildArmatureController(
  armature: ArmatureNode,
  doc: SceneDocumentLike,
  eulerOrder: 'ZYX' | 'XYZ' = 'ZYX'
): ArmatureBuildResult {
  const root = new THREE.Group()
  root.name = armature.name
  root.position.set(armature.origin[0], armature.origin[1], armature.origin[2])
  root.rotation.set(
    armature.rotation[0] * DEG_TO_RAD,
    armature.rotation[1] * DEG_TO_RAD,
    armature.rotation[2] * DEG_TO_RAD,
    eulerOrder
  )
  root.visible = armature.visible ?? true
  root.userData = { nodeId: armature.id, nodeKind: 'armature' }

  const bonesById = new Map<string, THREE.Bone>()
  for (const childId of armature.children) {
    const child = doc.nodes[childId]
    if (child?.kind === 'armature_bone') {
      attachArmatureBoneRecursive(child, {
        doc,
        parentOrigin: armature.origin,
        parentObj: root,
        bonesById,
        eulerOrder
      })
    }
  }
  root.updateMatrixWorld(true)
  const bindInverses = new Map<string, THREE.Matrix4>()
  for (const [id, bone] of bonesById.entries()) {
    bindInverses.set(id, bone.matrixWorld.clone().invert())
  }
  return { root, bonesById, bindInverses }
}

const LBS_SCRATCH_BASE_P = new THREE.Vector3()
const LBS_SCRATCH_ACC = new THREE.Vector3()
const LBS_SCRATCH_TMP = new THREE.Vector3()
const LBS_SKIN_MATS = new Map<string, THREE.Matrix4>()
const LBS_MAT_POOL: THREE.Matrix4[] = []

function skinVertexAt(
  basePos: THREE.Vector3,
  weights: readonly { readonly boneId: string; readonly weight: number }[] | undefined,
  skinMats: ReadonlyMap<string, THREE.Matrix4>
): THREE.Vector3 {
  if (!weights || weights.length === 0) return basePos
  LBS_SCRATCH_ACC.set(0, 0, 0)
  let weightSum = 0
  for (const bw of weights) {
    const mat = skinMats.get(bw.boneId)
    if (!mat) continue
    LBS_SCRATCH_TMP.copy(basePos).applyMatrix4(mat).multiplyScalar(bw.weight)
    LBS_SCRATCH_ACC.add(LBS_SCRATCH_TMP)
    weightSum += bw.weight
  }
  if (weightSum <= 1e-5) return basePos
  return Math.abs(weightSum - 1) > 1e-4 ? LBS_SCRATCH_ACC.divideScalar(weightSum) : LBS_SCRATCH_ACC
}

/** 执行线性混合蒙皮（LBS）更新 Mesh 顶点位置。 */
export function applyLinearBlendSkinning(
  meshBuild: MeshBuildResult,
  armature: ArmatureBuildResult
): void {
  armature.root.updateMatrixWorld(true)
  LBS_SKIN_MATS.clear()
  let matIdx = 0
  for (const [id, bone] of armature.bonesById.entries()) {
    const inv = armature.bindInverses.get(id)
    if (!inv) continue
    const m = (LBS_MAT_POOL[matIdx] ??= new THREE.Matrix4())
    matIdx += 1
    m.copy(bone.matrixWorld).multiply(inv)
    LBS_SKIN_MATS.set(id, m)
  }
  const posAttr = meshBuild.mesh.geometry.getAttribute('position') as THREE.BufferAttribute
  const arr = posAttr.array as Float32Array
  const base = meshBuild.basePositions

  for (let i = 0; i < meshBuild.vertexBoneBindings.length; i++) {
    LBS_SCRATCH_BASE_P.set(base[i * 3] ?? 0, base[i * 3 + 1] ?? 0, base[i * 3 + 2] ?? 0)
    const out = skinVertexAt(LBS_SCRATCH_BASE_P, meshBuild.vertexBoneBindings[i], LBS_SKIN_MATS)
    arr[i * 3] = out.x
    arr[i * 3 + 1] = out.y
    arr[i * 3 + 2] = out.z
  }
  LBS_SKIN_MATS.clear()
  posAttr.needsUpdate = true
  meshBuild.mesh.geometry.computeVertexNormals()
}
