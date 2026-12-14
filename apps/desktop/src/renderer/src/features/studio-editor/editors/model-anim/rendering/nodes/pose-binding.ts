/** 骨骼姿态复位与基岩版挂接目标解析辅助。 */
import {
  buildRelativeBoneDualQuats,
  CUBE_FACE_DIRS,
  evaluateMolang,
  mat4FromQuat,
  mat4Multiply,
  mat4TransformPoint,
  quatFromEuler,
  vec3Sub,
  type CubeFaceDir,
  type EulerOrder,
  type Mat4Tuple,
  type SkinnedCubeInput,
  type SkinnedVoxelMeshData,
  type Vec4
} from '@workbench/mc-model-anim-engine'
import * as THREE from 'three'
import {
  writeDualQuatsToUniformBlock,
  type DqsPoseUniformBlock,
  type ViewportMaterialFactory
} from '../shaders'
import type {
  BoneGroupNode,
  CubeNode,
  RenderProfileHints,
  SceneDocumentLike,
  SceneNode,
  Vec3
} from './node-types'

const DEG_TO_RAD = Math.PI / 180

/** 复位 Group 骨骼至静态基准姿态并叠加动画增量。 */
export function resetAndApplyGroupPose(
  groupObj: THREE.Group,
  delta?: {
    readonly position?: Vec3
    readonly rotationDeg?: Vec3
    readonly rotationQuat?: Vec4
    readonly scale?: Vec3
  },
  scratchQuat?: THREE.Quaternion
): void {
  const fixPos = groupObj.userData.fixPosition as THREE.Vector3 | undefined
  const fixRot = groupObj.userData.fixRotation as THREE.Euler | undefined
  if (fixPos) groupObj.position.copy(fixPos)
  if (fixRot) groupObj.rotation.copy(fixRot)
  groupObj.scale.set(1, 1, 1)
  if (!delta) return
  if (delta.position) {
    groupObj.position.x += delta.position[0]
    groupObj.position.y += delta.position[1]
    groupObj.position.z += delta.position[2]
  }
  if (delta.rotationQuat) {
    const qAnim = (scratchQuat ?? new THREE.Quaternion()).set(
      delta.rotationQuat[0],
      delta.rotationQuat[1],
      delta.rotationQuat[2],
      delta.rotationQuat[3]
    )
    if (fixRot) groupObj.quaternion.setFromEuler(fixRot).multiply(qAnim)
    else groupObj.quaternion.copy(qAnim)
  } else if (delta.rotationDeg) {
    groupObj.rotation.x += delta.rotationDeg[0] * DEG_TO_RAD
    groupObj.rotation.y += delta.rotationDeg[1] * DEG_TO_RAD
    groupObj.rotation.z += delta.rotationDeg[2] * DEG_TO_RAD
  }
  if (delta.scale) {
    groupObj.scale.set(delta.scale[0], delta.scale[1], delta.scale[2])
  }
}

/** 解析 Bedrock bedrockBinding 骨骼名或简单绑定表达式。 */
export function resolveBedrockBindingTarget(
  binding: string | undefined,
  evalMolang?: (expr: string) => string | number
): string | null {
  if (!binding) return null
  const trimmed = binding.trim()
  if (!trimmed) return null
  if (trimmed.startsWith('q.') || trimmed.startsWith('query.') || trimmed.includes('(')) {
    if (evalMolang) {
      const result = String(evalMolang(trimmed)).trim()
      return result || null
    }
    const evaluated = evaluateMolang(trimmed, {
      query: (name, args) => {
        if (name === 'q.item_slot_to_bone_name') {
          const slot = String(args[0] ?? '').toLowerCase()
          if (slot.includes('right')) return 'rightitem'
          if (slot.includes('left')) return 'leftitem'
          if (slot.includes('head')) return 'head'
        }
        return ''
      }
    })
    const result = String(evaluated).trim()
    return result || null
  }
  return trimmed
}

/** 按目标骨骼矩阵对齐附着模型根骨骼，并在玩家骨骼体系下补偿 y -= 24。 */
export function alignAttachedBoneToTarget(
  attachedRoot: THREE.Object3D,
  targetBone: THREE.Object3D,
  applyPlayerRootOffset = true
): void {
  targetBone.updateMatrixWorld(true)
  const worldPos = new THREE.Vector3()
  const worldQuat = new THREE.Quaternion()
  const worldScale = new THREE.Vector3()
  targetBone.matrixWorld.decompose(worldPos, worldQuat, worldScale)
  attachedRoot.position.copy(worldPos)
  if (applyPlayerRootOffset) attachedRoot.position.y -= 24
  attachedRoot.quaternion.copy(worldQuat)
  attachedRoot.scale.copy(worldScale)
}

function getRescalingFactor(angleDeg: number): number {
  let angle = Math.abs(angleDeg)
  if (angle > 45) angle = 90 - angle
  return 1 / Math.cos(angle * DEG_TO_RAD)
}

/** 计算 Cube 在 rotateCubes 模式下的倾斜补偿缩放向量。 */
export function computeCubeRescaleVec(node: CubeNode, rotateCubes?: boolean): Vec3 {
  if (!rotateCubes || node.rescale !== true) return [1, 1, 1]
  const rx = getRescalingFactor(node.rotation[0])
  const ry = getRescalingFactor(node.rotation[1])
  const rz = getRescalingFactor(node.rotation[2])
  return [ry * rz, rx * rz, rx * ry]
}

/** 将相对父节点的坐标与欧拉角写入 Three.js 对象。 */
export function applyOriginRotation(
  obj: THREE.Object3D,
  origins: { readonly origin: Vec3; readonly parentOrigin: Vec3 },
  rotOrder: { readonly rotation: Vec3; readonly order: 'ZYX' | 'XYZ' }
): void {
  const { origin, parentOrigin } = origins
  obj.position.set(
    origin[0] - parentOrigin[0],
    origin[1] - parentOrigin[1],
    origin[2] - parentOrigin[2]
  )
  const r = rotOrder.rotation
  obj.rotation.set(r[0] * DEG_TO_RAD, r[1] * DEG_TO_RAD, r[2] * DEG_TO_RAD, rotOrder.order)
}

/** 构建带基准姿态缓存的 BoneGroupNode Three.js Group 容器。 */
export function buildGroupObject(
  node: BoneGroupNode,
  parentOrigin: Vec3,
  profile: RenderProfileHints
): THREE.Group {
  const group = new THREE.Group()
  group.name = node.name
  applyOriginRotation(
    group,
    { origin: node.origin, parentOrigin },
    { rotation: node.rotation, order: profile.eulerOrder }
  )
  group.visible = node.visible
  group.userData = {
    nodeId: node.id,
    nodeKind: 'group',
    bedrockBinding: node.bedrockBinding ?? null,
    locked: node.locked,
    fixPosition: group.position.clone(),
    fixRotation: group.rotation.clone()
  }
  return group
}

/** 展开选中节点及其全部后代节点 ID。 */
export function expandSelectedNodeIds(
  selectedIds: readonly string[],
  doc: SceneDocumentLike
): Set<string> {
  const expanded = new Set<string>()
  const queue = [...selectedIds]
  while (queue.length > 0) {
    const id = queue.pop()
    if (!id || expanded.has(id)) continue
    expanded.add(id)
    const node = doc.nodes[id]
    if (node?.kind !== 'group') continue
    for (const childId of node.children) {
      if (!expanded.has(childId)) queue.push(childId)
    }
  }
  return expanded
}

/** 释放子树几何与非材质工厂托管材质资源。 */
export function disposeObjectSubtree(root: THREE.Object3D, factory: ViewportMaterialFactory): void {
  const disposeMat = (m: THREE.Material): void => {
    if (!factory.ownsMaterial(m)) m.dispose()
  }
  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh || obj instanceof THREE.LineSegments) {
      obj.geometry.dispose()
      if (Array.isArray(obj.material)) {
        for (const m of obj.material) disposeMat(m)
      } else {
        disposeMat(obj.material)
      }
    } else if (obj instanceof THREE.Sprite) {
      const ownedTex = obj.userData.ownedTexture as THREE.Texture | undefined
      ownedTex?.dispose()
      disposeMat(obj.material)
    }
  })
}

const IDENTITY_MAT4: Mat4Tuple = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]

/** 计算源场景骨骼节点在绑定姿态下的模型空间 4x4 世界矩阵。 */
export function computeSourceBoneBindWorldMatrix(
  doc: SceneDocumentLike,
  bone: BoneGroupNode,
  order: EulerOrder
): Mat4Tuple {
  const chain: BoneGroupNode[] = []
  let cur: BoneGroupNode | null = bone
  while (cur) {
    chain.push(cur)
    const pNode: SceneNode | undefined = cur.parentId ? doc.nodes[cur.parentId] : undefined
    cur = pNode?.kind === 'group' ? pNode : null
  }
  let acc: Mat4Tuple = IDENTITY_MAT4
  for (let i = chain.length - 1; i >= 0; i--) {
    const g = chain[i]
    if (!g) continue
    const pNode = g.parentId ? doc.nodes[g.parentId] : undefined
    const pOrigin: Vec3 = pNode?.kind === 'group' ? pNode.origin : [0, 0, 0]
    acc = mat4Multiply(
      acc,
      mat4FromQuat(quatFromEuler(g.rotation, order), vec3Sub(g.origin, pOrigin), [1, 1, 1])
    )
  }
  return acc
}

/** 根据独立根容器与各骨对象列表刷新一组 DQS 姿态 Uniform 块（供主图/第一人称/洋葱皮共享）。 */
export function syncDqsUniformBlocksForRoot(
  root: THREE.Object3D,
  items: readonly {
    readonly skinnedData: SkinnedVoxelMeshData
    readonly boneObjs: readonly (THREE.Object3D | null)[]
    readonly boneMatricesScratch: ArrayLike<number>[]
    readonly uniformBlock: DqsPoseUniformBlock
  }[],
  invMatScratch = new THREE.Matrix4()
): void {
  if (items.length === 0) return
  root.updateMatrixWorld(true)
  invMatScratch.copy(root.matrixWorld).invert()
  const parentInv = invMatScratch.elements
  for (const item of items) {
    for (let i = 0; i < item.boneObjs.length; i++) {
      item.boneMatricesScratch[i] = item.boneObjs[i]?.matrixWorld.elements ?? IDENTITY_MAT4
    }
    const dqs = buildRelativeBoneDualQuats(item.skinnedData, {
      boneWorldMatrices: item.boneMatricesScratch,
      meshParentWorldMatrixInv: parentInv
    })
    writeDualQuatsToUniformBlock(dqs, item.uniformBlock)
  }
}

/** 根据 SkinnedVoxelMeshData 构建含 skinIndex/skinWeight 的 Three.js 缓冲几何。 */
export function buildDqsBufferGeometry(skinned: SkinnedVoxelMeshData): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(skinned.positions.slice(), 3))
  geo.setAttribute('normal', new THREE.BufferAttribute(skinned.normals.slice(), 3))
  geo.setAttribute('uv', new THREE.BufferAttribute(skinned.uvs, 2))
  geo.setAttribute('highlight', new THREE.BufferAttribute(skinned.highlight, 1, false))
  geo.setAttribute('skinIndex', new THREE.BufferAttribute(skinned.skinIndices, 4, false))
  geo.setAttribute('skinWeight', new THREE.BufferAttribute(skinned.skinWeights, 4, false))
  geo.setIndex(new THREE.BufferAttribute(skinned.indices, 1))
  for (const g of skinned.groups) geo.addGroup(g.start, g.count, g.materialIndex)
  geo.userData.triToFaceDir = skinned.triToFaceDir
  geo.computeBoundingBox()
  geo.computeBoundingSphere()
  return geo
}

/** 隐藏刚性切分盒并把主源方块映射到连续 DQS 替身网格。 */
export function hideRigidSplitMeshes(
  nodeObjects: ReadonlyMap<string, THREE.Object3D>,
  sourceCubeId: string,
  dqsMesh: THREE.Mesh
): void {
  const primary = nodeObjects.get(sourceCubeId)
  if (primary instanceof THREE.Mesh) {
    primary.visible = false
    primary.userData.dqsHiddenRigid = true
    primary.userData.dqsReplacementMesh = dqsMesh
  }
  for (const suffix of ['__bend_lower', '__bend_mid']) {
    const extra = nodeObjects.get(`${sourceCubeId}${suffix}`)
    if (extra instanceof THREE.Mesh) {
      extra.visible = false
      extra.userData.dqsHiddenRigid = true
    }
  }
}

function applyDqsTriFaceHighlight(
  arr: Uint8Array,
  idxArr: ArrayLike<number>,
  opts: {
    readonly triToFaceDir: readonly CubeFaceDir[]
    readonly selectedFaceDir: CubeFaceDir | null
  }
): void {
  if (!opts.selectedFaceDir) return
  const triCount = Math.min(opts.triToFaceDir.length, Math.floor(idxArr.length / 3))
  for (let tri = 0; tri < triCount; tri++) {
    if (opts.triToFaceDir[tri] !== opts.selectedFaceDir) continue
    const base = tri * 3
    for (let k = 0; k < 3; k++) {
      const vIdx = idxArr[base + k]
      if (vIdx !== undefined) arr[vIdx] = 2
    }
  }
}

/** 按三角面朝向表刷新 DQS 细分网格的顶点高光属性（兼容单组多面合并几何）。 */
export function updateDqsGeometryHighlight(
  geo: THREE.BufferGeometry,
  skinnedData: SkinnedVoxelMeshData,
  opts: { readonly isSel: boolean; readonly selectedFaceDir: CubeFaceDir | null }
): void {
  const attr = geo.getAttribute('highlight')
  const indexAttr = geo.getIndex()
  if (!(attr instanceof THREE.BufferAttribute) || !indexAttr) return
  const arr = attr.array as Uint8Array
  const idxArr = indexAttr.array
  if (skinnedData.triToFaceDir.length > 0 && idxArr.length >= 3) {
    arr.fill(opts.isSel ? 1 : 0)
    applyDqsTriFaceHighlight(arr, idxArr, {
      triToFaceDir: skinnedData.triToFaceDir,
      selectedFaceDir: opts.selectedFaceDir
    })
    attr.needsUpdate = true
    return
  }
  for (const g of skinnedData.groups) {
    const level = g.faceDir === opts.selectedFaceDir ? 2 : opts.isSel ? 1 : 0
    const end = g.start + g.count
    for (let i = g.start; i < end; i++) {
      const vIdx = idxArr[i]
      if (vIdx !== undefined) arr[vIdx] = level
    }
  }
  attr.needsUpdate = true
}

function expandCubeCornerRangeY(
  c: CubeNode,
  cMat: Mat4Tuple,
  acc: { minY: number; maxY: number }
): void {
  const xs = [c.from[0] - c.origin[0], c.to[0] - c.origin[0]] as const
  const ys = [c.from[1] - c.origin[1], c.to[1] - c.origin[1]] as const
  const zs = [c.from[2] - c.origin[2], c.to[2] - c.origin[2]] as const
  for (let mask = 0; mask < 8; mask++) {
    const wy = mat4TransformPoint(cMat, [
      xs[(mask >> 2) & 1] ?? 0,
      ys[(mask >> 1) & 1] ?? 0,
      zs[mask & 1] ?? 0
    ])[1]
    if (wy < acc.minY) acc.minY = wy
    if (wy > acc.maxY) acc.maxY = wy
  }
}

/** 计算核心方块集合在绑定空间的全 8 角点 Y 轴极值范围（支持旋转方块）。 */
export function computeCoreRangeY(
  cubes: readonly CubeNode[],
  opts: {
    readonly parentBindMat: Mat4Tuple
    readonly parentOrigin: Vec3
    readonly order: EulerOrder
  }
): readonly [number, number] {
  const core = cubes.filter((c) => c.inflate < 0.2)
  const src = core.length > 0 ? core : cubes
  const acc = { minY: Infinity, maxY: -Infinity }
  for (const c of src) {
    const cMat = mat4Multiply(
      opts.parentBindMat,
      mat4FromQuat(
        quatFromEuler(c.rotation, opts.order),
        vec3Sub(c.origin, opts.parentOrigin),
        [1, 1, 1]
      )
    )
    expandCubeCornerRangeY(c, cMat, acc)
  }
  return Number.isFinite(acc.minY) ? [acc.minY, acc.maxY] : [0, 12]
}

/** 将节点控制器 CubeNode 规范化为引擎 SkinnedCubeInput（补全缺省面旋转角）。 */
export function toSkinnedCubeInput(cube: CubeNode): SkinnedCubeInput {
  const faces = { ...cube.faces }
  for (const dir of CUBE_FACE_DIRS) {
    const f = faces[dir]
    faces[dir] = { ...f, rotation: f.rotation ?? 0 }
  }
  return { ...cube, faces } as SkinnedCubeInput
}
