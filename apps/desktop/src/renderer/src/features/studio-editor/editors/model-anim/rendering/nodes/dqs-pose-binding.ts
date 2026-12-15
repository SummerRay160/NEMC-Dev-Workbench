/** DQS 连续网格姿态绑定、缓冲构建与高光属性刷新辅助。 */
import {
  buildRelativeBoneDualQuats,
  CUBE_FACE_DIRS,
  mat4FromQuat,
  mat4Multiply,
  mat4TransformPoint,
  quatFromEuler,
  vec3Sub,
  type CubeFaceDir,
  type EulerOrder,
  type Mat4Tuple,
  type SkinnedCubeInput,
  type SkinnedVoxelMeshData
} from '@workbench/mc-model-anim-engine'
import * as THREE from 'three'
import { writeDualQuatsToUniformBlock, type DqsPoseUniformBlock } from '../shaders'
import type { CubeNode, Vec3 } from './node-types'

const IDENTITY_MAT4: Mat4Tuple = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]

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
