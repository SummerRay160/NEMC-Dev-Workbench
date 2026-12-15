/** 骨骼姿态复位与基岩版挂接目标解析辅助。 */
import {
  DEG_TO_RAD,
  evaluateMolang,
  solveSceneForwardKinematics,
  type EulerOrder,
  type Mat4Tuple,
  type SceneDocument,
  type Vec4
} from '@workbench/mc-model-anim-engine'
import * as THREE from 'three'
import type { ViewportMaterialFactory } from '../shaders'
import type {
  BoneGroupNode,
  CubeNode,
  RenderProfileHints,
  SceneDocumentLike,
  Vec3
} from './node-types'

export { computeCoreRangeY, updateDqsGeometryHighlight } from './dqs-pose-binding'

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
  const fk = solveSceneForwardKinematics(doc as unknown as SceneDocument, { eulerOrder: order })
  return fk.get(bone.id)?.worldMat ?? IDENTITY_MAT4
}
