/** 旋转方块枢轴迁移（transferOrigin）的几何中心世界坐标补偿数学。 */
import type { EulerOrder, Vec3 } from '../ir'
import { quatFromEuler, quatRotateVec3 } from './quat-euler'
import { vec3Add, vec3Sub } from './vec-mat'

export interface CubePivotTarget {
  readonly from: Vec3
  readonly to: Vec3
  readonly origin: Vec3
  readonly rotation: Vec3
}

export interface TransferredCubeGeometry {
  readonly from: Vec3
  readonly to: Vec3
  readonly origin: Vec3
}

/**
 * 将带旋转 Cube 的枢轴从 oldOrigin 移至 newOrigin，
 * 并施加局部补偿 delta = (I - R^-1)(P_new - P_old)，保证世界空间中心与顶点严格不变。
 */
export function transferCubeOrigin(
  cube: CubePivotTarget,
  newOrigin: Vec3,
  order: EulerOrder = 'ZYX'
): TransferredCubeGeometry {
  const dp = vec3Sub(newOrigin, cube.origin)
  const q = quatFromEuler(cube.rotation, order)
  const qInv: readonly [number, number, number, number] = [-q[0], -q[1], -q[2], q[3]]
  const rInvDp = quatRotateVec3(qInv, dp)
  const delta = vec3Sub(dp, rInvDp)
  return {
    from: vec3Add(cube.from, delta),
    to: vec3Add(cube.to, delta),
    origin: newOrigin
  }
}
