/** 定制 TransformGizmo 几何视觉元素与拾取碰撞体工厂（深度测试关闭、renderOrder 999）。 */
import * as THREE from 'three'

export type GizmoAxis = 'x' | 'y' | 'z' | 'xy' | 'yz' | 'xz' | 'xyze'

const AXIS_COLORS: Readonly<Record<'x' | 'y' | 'z', number>> = {
  x: 0xef4444,
  y: 0x22c55e,
  z: 0x3b82f6
}

/** 创建 Gizmo 专用恒在前置渲染材质。 */
export function makeGizmoMaterial(color: number, opacity: number): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({
    color,
    transparent: opacity < 1,
    opacity,
    depthTest: false,
    depthWrite: false
  })
}

function resolveAxisEuler(axis: 'x' | 'y' | 'z', sign: 1 | -1): THREE.Euler {
  if (axis === 'x') return new THREE.Euler(0, 0, sign > 0 ? -Math.PI * 0.5 : Math.PI * 0.5)
  if (axis === 'z') return new THREE.Euler(sign > 0 ? Math.PI * 0.5 : -Math.PI * 0.5, 0, 0)
  return new THREE.Euler(sign > 0 ? 0 : Math.PI, 0, 0)
}

/** 构建单轴向箭头或缩放方块手柄及其放大拾取碰撞体。 */
export function createAxisHandle(
  axis: 'x' | 'y' | 'z',
  opts: { readonly sign?: 1 | -1; readonly tipKind?: 'cone' | 'box' } = {}
): {
  readonly handle: THREE.Group
  readonly picker: THREE.Mesh
} {
  const sign = opts.sign ?? 1
  const color = AXIS_COLORS[axis]
  const handle = new THREE.Group()
  const shaft = new THREE.Mesh(
    new THREE.CylinderGeometry(0.03, 0.03, 1.0, 8),
    makeGizmoMaterial(color, 1)
  )
  shaft.position.y = 0.5
  const tipGeo =
    opts.tipKind === 'box'
      ? new THREE.BoxGeometry(0.16, 0.16, 0.16)
      : new THREE.ConeGeometry(0.11, 0.28, 12)
  const tip = new THREE.Mesh(tipGeo, makeGizmoMaterial(color, 1))
  tip.position.y = 1.12
  shaft.renderOrder = 999
  tip.renderOrder = 999
  handle.add(shaft, tip)

  const rot = resolveAxisEuler(axis, sign)
  handle.rotation.copy(rot)
  const pickerWrap = new THREE.Mesh(
    new THREE.CylinderGeometry(0.18, 0.18, 1.35, 8),
    makeGizmoMaterial(color, 0)
  )
  pickerWrap.position.set(0, 0.65, 0).applyEuler(rot)
  pickerWrap.rotation.copy(rot)
  pickerWrap.renderOrder = 999
  pickerWrap.userData = { gizmoAxis: axis, handleSign: sign }
  return { handle, picker: pickerWrap }
}

/** 构建双轴共面拖拽辅助面板。 */
export function createPlaneQuad(axis: 'xy' | 'yz' | 'xz', color: number): THREE.Mesh {
  const geo = new THREE.PlaneGeometry(0.38, 0.38)
  const mesh = new THREE.Mesh(geo, makeGizmoMaterial(color, 0.28))
  mesh.material.side = THREE.DoubleSide
  mesh.renderOrder = 999
  mesh.userData = { gizmoAxis: axis }
  if (axis === 'xy') mesh.position.set(0.24, 0.24, 0)
  else if (axis === 'yz') {
    mesh.rotation.y = Math.PI * 0.5
    mesh.position.set(0, 0.24, 0.24)
  } else {
    mesh.rotation.x = Math.PI * 0.5
    mesh.position.set(0.24, 0, 0.24)
  }
  return mesh
}

/** 构建旋转模式圆环及其环面拾取碰撞体。 */
export function createRotateRing(axis: 'x' | 'y' | 'z'): {
  readonly ring: THREE.Mesh
  readonly picker: THREE.Mesh
} {
  const color = AXIS_COLORS[axis]
  const ring = new THREE.Mesh(
    new THREE.TorusGeometry(1.0, 0.025, 8, 48),
    makeGizmoMaterial(color, 0.9)
  )
  const picker = new THREE.Mesh(
    new THREE.TorusGeometry(1.0, 0.14, 8, 24),
    makeGizmoMaterial(color, 0)
  )
  ring.renderOrder = 999
  picker.renderOrder = 999
  picker.userData = { gizmoAxis: axis }
  if (axis === 'x') {
    ring.rotation.y = Math.PI * 0.5
    picker.rotation.y = Math.PI * 0.5
  } else if (axis === 'y') {
    ring.rotation.x = Math.PI * 0.5
    picker.rotation.x = Math.PI * 0.5
  }
  return { ring, picker }
}
