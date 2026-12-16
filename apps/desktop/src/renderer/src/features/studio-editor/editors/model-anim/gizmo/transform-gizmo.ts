/** 定制 3D TransformGizmo：独立 handles/pickers/planes、恒定屏幕尺寸、6 模式、空间切换与旋转枢轴补偿。 */
import { transferCubeOrigin } from '@workbench/mc-model-anim-engine'
import * as THREE from 'three'
import type { Vec3 } from '../rendering/nodes/node-types'
import type { GizmoMode, GizmoSnapStep, GizmoSpace } from '../rendering/types'
import {
  createAxisHandle,
  createPlaneQuad,
  createRotateRing,
  makeGizmoMaterial,
  type GizmoAxis
} from './gizmo-visuals'

export { transferCubeOrigin }
export type { GizmoAxis }

interface SnapModifiers {
  readonly shift?: boolean
  readonly ctrl?: boolean
}

/** 按 4 档步进（1 / 0.25 / 0.1 / 0.01）吸附数值，并响应修饰键微调。 */
export function snapTransformValue(
  value: number,
  baseStep: GizmoSnapStep | number,
  modifiers: SnapModifiers = {}
): number {
  let step = baseStep > 0 ? baseStep : 1
  if (modifiers.ctrl) step = 0.01
  else if (modifiers.shift) step = step >= 1 ? 0.25 : 0.1
  return Math.round(value / step) * step
}

/** Resize 模式单边扩展或 Alt 对称双向拉伸计算。 */
export function computeCubeResize(
  bounds: { readonly from: Vec3; readonly to: Vec3 },
  edit: {
    readonly axisIndex: 0 | 1 | 2
    readonly sign: 1 | -1
    readonly delta: number
    readonly symmetric?: boolean
  }
): { readonly from: Vec3; readonly to: Vec3 } {
  const nextFrom: [number, number, number] = [bounds.from[0], bounds.from[1], bounds.from[2]]
  const nextTo: [number, number, number] = [bounds.to[0], bounds.to[1], bounds.to[2]]
  const i = edit.axisIndex
  if (edit.symmetric) {
    nextFrom[i] -= edit.delta
    nextTo[i] += edit.delta
  } else if (edit.sign > 0) {
    nextTo[i] += edit.delta
  } else {
    nextFrom[i] += edit.delta
  }
  return { from: nextFrom, to: nextTo }
}

/** 计算指定坐标空间（global / local / bone）的 Gizmo 世界旋转四元数。 */
export function resolveGizmoSpaceQuaternion(
  space: GizmoSpace,
  targetObject: THREE.Object3D | null,
  parentBoneObject?: THREE.Object3D | null
): THREE.Quaternion {
  const q = new THREE.Quaternion()
  if (space === 'global' || !targetObject) return q
  if (space === 'bone' && parentBoneObject) {
    parentBoneObject.updateMatrixWorld(true)
    parentBoneObject.getWorldQuaternion(q)
    return q
  }
  targetObject.updateMatrixWorld(true)
  targetObject.getWorldQuaternion(q)
  return q
}

export interface TransformDragResult {
  readonly mode: GizmoMode
  readonly axis: GizmoAxis
  readonly deltaVector: readonly [number, number, number]
  readonly deltaScalar: number
  readonly handleSign: 1 | -1
}

const RAD_TO_DEG = 180 / Math.PI

const AXIS_UNIT_VECTORS: Readonly<Record<'x' | 'y' | 'z', Vec3>> = {
  x: [1, 0, 0],
  y: [0, 1, 0],
  z: [0, 0, 1]
}

const PLANE_AXIS_NORMALS: Readonly<Partial<Record<GizmoAxis, Vec3>>> = {
  xy: [0, 0, 1],
  yz: [1, 0, 0],
  xz: [0, 1, 0]
}

function snapRotationDegrees(rawDeg: number, baseStep: number, modifiers: SnapModifiers): number {
  let step = baseStep === 1 ? 15 : baseStep
  if (modifiers.ctrl) step = 0.1
  else if (modifiers.shift) step = 5
  return Math.round(rawDeg / step) * step
}

export class CustomTransformGizmo {
  readonly root = new THREE.Group()
  readonly handlesGroup = new THREE.Group()
  readonly pickersGroup = new THREE.Group()
  readonly planesGroup = new THREE.Group()

  private mode: GizmoMode = 'move'
  private space: GizmoSpace = 'global'
  private snapStep: GizmoSnapStep | number = 1
  private dragStartPlaneHit: THREE.Vector3 | null = null
  private dragStartVec: THREE.Vector3 | null = null
  private dragPlane: THREE.Plane | null = null
  private activeAxis: GizmoAxis | null = null
  private activeHandleSign: 1 | -1 = 1
  private lastPickedAxis: GizmoAxis | null = null
  private lastPickedHandleSign: 1 | -1 | null = null

  constructor() {
    this.root.name = 'custom_transform_gizmo'
    this.root.renderOrder = 999
    this.root.add(this.handlesGroup, this.pickersGroup, this.planesGroup)
    this.rebuildVisuals()
  }

  get currentMode(): GizmoMode {
    return this.mode
  }

  get currentSpace(): GizmoSpace {
    return this.space
  }

  get currentSnap(): number {
    return this.snapStep
  }

  setMode(mode: GizmoMode): void {
    if (this.mode === mode) return
    this.mode = mode
    this.rebuildVisuals()
  }

  setSpace(space: GizmoSpace): void {
    this.space = space
  }

  setSnap(step: GizmoSnapStep | number): void {
    this.snapStep = step > 0 ? step : 1
  }

  setTarget(
    position: Vec3,
    targetObject: THREE.Object3D | null,
    parentBoneObject?: THREE.Object3D | null
  ): void {
    this.root.position.set(position[0], position[1], position[2])
    this.root.quaternion.copy(
      resolveGizmoSpaceQuaternion(this.space, targetObject, parentBoneObject)
    )
  }

  /** 根据相机距离与视野角每帧刷新缩放，保证 Gizmo 在屏幕上保持恒定像素尺寸。 */
  updateScaleForCamera(camera: THREE.Camera, pixelFactor = 0.14): number {
    let scale = 1
    if (camera instanceof THREE.PerspectiveCamera) {
      const dist = Math.max(0.5, camera.position.distanceTo(this.root.position))
      scale = dist * Math.tan((camera.fov * Math.PI) / 360) * 2 * pixelFactor
    } else if (camera instanceof THREE.OrthographicCamera) {
      const span = Math.abs(camera.top - camera.bottom) / Math.max(0.05, camera.zoom)
      scale = span * pixelFactor
    }
    this.root.scale.setScalar(Math.max(0.25, scale))
    return this.root.scale.x
  }

  pickAxis(ndcX: number, ndcY: number, camera: THREE.Camera): GizmoAxis | null {
    if (!this.root.visible) return null
    this.root.updateMatrixWorld(true)
    const raycaster = new THREE.Raycaster()
    raycaster.camera = camera
    raycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), camera)
    if (camera instanceof THREE.OrthographicCamera) {
      raycaster.ray.origin.set(ndcX, ndcY, -1).unproject(camera)
      raycaster.far = camera.far - camera.near
    }
    const hits = raycaster.intersectObjects(
      [...this.pickersGroup.children, ...this.planesGroup.children],
      true
    )
    const first = hits[0]
    const axis = (first?.object.userData?.gizmoAxis as GizmoAxis | undefined) ?? null
    const sign = (first?.object.userData?.handleSign as 1 | -1 | undefined) ?? 1
    this.lastPickedAxis = axis
    this.lastPickedHandleSign = axis ? sign : null
    return axis
  }

  beginDrag(axis: GizmoAxis, ray: THREE.Ray, handleSign?: 1 | -1): boolean {
    const plane = this.buildDragPlane(axis, ray.direction)
    const hit = new THREE.Vector3()
    if (!ray.intersectPlane(plane, hit)) return false
    if (this.mode === 'rotate') {
      const startVec = hit.clone().sub(this.root.position)
      if (startVec.lengthSq() < 1e-8) return false
      this.dragStartVec = startVec.normalize()
    } else {
      this.dragStartVec = null
    }
    this.activeAxis = axis
    this.dragStartPlaneHit = hit
    this.dragPlane = plane
    this.activeHandleSign = this.resolveBeginHandleSign(axis, hit, handleSign)
    return true
  }

  updateDrag(ray: THREE.Ray, modifiers: SnapModifiers = {}): TransformDragResult | null {
    if (!this.activeAxis || !this.dragStartPlaneHit) return null
    const plane = this.dragPlane ?? this.buildDragPlane(this.activeAxis, ray.direction)
    const hit = new THREE.Vector3()
    if (!ray.intersectPlane(plane, hit)) return null
    if (this.mode === 'rotate') {
      return this.computeRotateResult(hit, plane.normal, modifiers)
    }
    const rawDelta = hit.clone().sub(this.dragStartPlaneHit)
    const invQuat = this.root.quaternion.clone().invert()
    const localDelta = rawDelta.clone().applyQuaternion(invQuat)
    const constrained = this.constrainLocalDelta(this.activeAxis, localDelta)
    const sx = snapTransformValue(constrained.x, this.snapStep, modifiers)
    const sy = snapTransformValue(constrained.y, this.snapStep, modifiers)
    const sz = snapTransformValue(constrained.z, this.snapStep, modifiers)
    const worldSnapped = new THREE.Vector3(sx, sy, sz).applyQuaternion(this.root.quaternion)
    return {
      mode: this.mode,
      axis: this.activeAxis,
      deltaVector: [worldSnapped.x, worldSnapped.y, worldSnapped.z],
      deltaScalar: sx + sy + sz,
      handleSign: this.activeHandleSign
    }
  }

  endDrag(): void {
    this.activeAxis = null
    this.dragStartPlaneHit = null
    this.dragStartVec = null
    this.dragPlane = null
    this.activeHandleSign = 1
    this.lastPickedAxis = null
    this.lastPickedHandleSign = null
  }

  dispose(): void {
    this.clearGroups()
  }

  private resolveBeginHandleSign(
    axis: GizmoAxis,
    hit: THREE.Vector3,
    explicitSign?: 1 | -1
  ): 1 | -1 {
    if (explicitSign !== undefined) return explicitSign
    if (this.lastPickedAxis === axis && this.lastPickedHandleSign !== null) {
      return this.lastPickedHandleSign
    }
    if (this.mode === 'resize' && (axis === 'x' || axis === 'y' || axis === 'z')) {
      const localHit = hit
        .clone()
        .sub(this.root.position)
        .applyQuaternion(this.root.quaternion.clone().invert())
      const coord = axis === 'x' ? localHit.x : axis === 'y' ? localHit.y : localHit.z
      if (coord < -0.05) return -1
    }
    return 1
  }

  private computeRotateResult(
    hit: THREE.Vector3,
    planeNormal: THREE.Vector3,
    modifiers: SnapModifiers
  ): TransformDragResult | null {
    if (!this.activeAxis || !this.dragStartVec) return null
    const curVec = hit.clone().sub(this.root.position)
    if (curVec.lengthSq() < 1e-8) return null
    curVec.normalize()
    const cross = new THREE.Vector3().crossVectors(this.dragStartVec, curVec)
    const dot = THREE.MathUtils.clamp(this.dragStartVec.dot(curVec), -1, 1)
    const rawDeg = Math.atan2(cross.dot(planeNormal), dot) * RAD_TO_DEG
    const deg = snapRotationDegrees(rawDeg, this.snapStep, modifiers)
    return {
      mode: 'rotate',
      axis: this.activeAxis,
      deltaVector: [
        this.activeAxis === 'x' ? deg : 0,
        this.activeAxis === 'y' ? deg : 0,
        this.activeAxis === 'z' ? deg : 0
      ],
      deltaScalar: deg,
      handleSign: 1
    }
  }

  private buildRotateDragPlane(axis: 'x' | 'y' | 'z', rayDir: THREE.Vector3): THREE.Plane {
    const unit = AXIS_UNIT_VECTORS[axis]
    const normal = new THREE.Vector3(unit[0], unit[1], unit[2])
      .applyQuaternion(this.root.quaternion)
      .normalize()
    if (Math.abs(rayDir.dot(normal)) < 0.08) normal.copy(rayDir).negate().normalize()
    return new THREE.Plane().setFromNormalAndCoplanarPoint(normal, this.root.position)
  }

  private buildDragPlane(axis: GizmoAxis, rayDir: THREE.Vector3): THREE.Plane {
    if (this.mode === 'rotate' && (axis === 'x' || axis === 'y' || axis === 'z')) {
      return this.buildRotateDragPlane(axis, rayDir)
    }
    if (axis === 'xyze') {
      return new THREE.Plane().setFromNormalAndCoplanarPoint(
        rayDir.clone().negate().normalize(),
        this.root.position
      )
    }
    const planeNormal = PLANE_AXIS_NORMALS[axis]
    const normal = new THREE.Vector3()
    if (planeNormal) {
      normal
        .set(planeNormal[0], planeNormal[1], planeNormal[2])
        .applyQuaternion(this.root.quaternion)
    } else {
      const u = AXIS_UNIT_VECTORS[axis as 'x' | 'y' | 'z'] ?? [1, 0, 0]
      // 先将局部轴旋转至世界空间，再与世界射线叉乘求解切平面法线
      const axisVec = new THREE.Vector3(u[0], u[1], u[2]).applyQuaternion(this.root.quaternion)
      normal.copy(rayDir).cross(axisVec).cross(axisVec).normalize()
      if (normal.lengthSq() < 1e-4) normal.copy(rayDir).negate().normalize()
    }
    return new THREE.Plane().setFromNormalAndCoplanarPoint(normal, this.root.position)
  }

  private constrainLocalDelta(axis: GizmoAxis, d: THREE.Vector3): THREE.Vector3 {
    return new THREE.Vector3(
      axis.includes('x') ? d.x : 0,
      axis.includes('y') ? d.y : 0,
      axis.includes('z') ? d.z : 0
    )
  }

  private clearGroups(): void {
    for (const grp of [this.handlesGroup, this.pickersGroup, this.planesGroup]) {
      for (const child of [...grp.children]) {
        child.traverse((o) => {
          if (o instanceof THREE.Mesh) {
            o.geometry.dispose()
            if (Array.isArray(o.material)) o.material.forEach((m) => m.dispose())
            else o.material.dispose()
          }
        })
        grp.remove(child)
      }
    }
  }

  private rebuildVisuals(): void {
    this.clearGroups()
    if (this.mode === 'rotate') {
      for (const axis of ['x', 'y', 'z'] as const) {
        const { ring, picker } = createRotateRing(axis)
        this.handlesGroup.add(ring)
        this.pickersGroup.add(picker)
      }
      return
    }
    if (this.mode === 'resize') {
      for (const axis of ['x', 'y', 'z'] as const) {
        for (const sign of [1, -1] as const) {
          const { handle, picker } = createAxisHandle(axis, { sign, tipKind: 'box' })
          this.handlesGroup.add(handle)
          this.pickersGroup.add(picker)
        }
      }
      return
    }
    for (const axis of ['x', 'y', 'z'] as const) {
      const { handle, picker } = createAxisHandle(axis)
      this.handlesGroup.add(handle)
      this.pickersGroup.add(picker)
    }
    this.planesGroup.add(
      createPlaneQuad('xy', 0x60a5fa),
      createPlaneQuad('yz', 0xf87171),
      createPlaneQuad('xz', 0x4ade80)
    )
    const centerOrb = new THREE.Mesh(
      new THREE.SphereGeometry(0.16, 12, 12),
      makeGizmoMaterial(0xfbbf24, 0.85)
    )
    centerOrb.renderOrder = 999
    centerOrb.userData = { gizmoAxis: 'xyze' }
    this.planesGroup.add(centerOrb)
  }
}
