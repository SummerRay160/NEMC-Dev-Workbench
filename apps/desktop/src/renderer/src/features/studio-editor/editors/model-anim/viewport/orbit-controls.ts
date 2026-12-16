/** 防万向锁自研 OrbitControls：支持极角钳制、平移缩放、6 向标准视角与透视/正交切换。 */
import * as THREE from 'three'
import type { CameraPresetDirection, CameraProjection, CameraState } from '../rendering/types'

export const MIN_POLAR_ANGLE = 0.001
export const MAX_POLAR_ANGLE = Math.PI - 0.001
const MIN_RADIUS = 1
const MAX_RADIUS = 512

interface OrbitControlsOptions {
  readonly initialState?: Partial<CameraState>
  readonly minRadius?: number
  readonly maxRadius?: number
  readonly onChange?: (state: CameraState, semantic: boolean) => void
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v))
}

function presetSpherical(preset: CameraPresetDirection): {
  readonly theta: number
  readonly phi: number
} {
  switch (preset) {
    case 'north':
      return { theta: Math.PI, phi: Math.PI * 0.5 }
    case 'south':
      return { theta: 0, phi: Math.PI * 0.5 }
    case 'east':
      return { theta: Math.PI * 0.5, phi: Math.PI * 0.5 }
    case 'west':
      return { theta: -Math.PI * 0.5, phi: Math.PI * 0.5 }
    case 'top':
      return { theta: 0, phi: MIN_POLAR_ANGLE }
    case 'bottom':
      return { theta: 0, phi: MAX_POLAR_ANGLE }
    case 'free':
      return { theta: Math.PI * 0.25, phi: Math.PI * 0.35 }
  }
}

export class StudioOrbitControls {
  readonly perspectiveCamera: THREE.PerspectiveCamera
  readonly orthographicCamera: THREE.OrthographicCamera
  readonly target = new THREE.Vector3(0, 8, 0)

  private projection: CameraProjection = 'perspective'
  private preset: CameraPresetDirection = 'free'
  private radius = 40
  private theta = Math.PI * 0.25
  private phi = Math.PI * 0.35
  private orthoZoom = 1
  private fov = 45
  private aspect = 1
  private readonly minRadius: number
  private readonly maxRadius: number
  private readonly onChange?: (state: CameraState, semantic: boolean) => void

  constructor(options: OrbitControlsOptions = {}) {
    this.minRadius = options.minRadius ?? MIN_RADIUS
    this.maxRadius = options.maxRadius ?? MAX_RADIUS
    this.onChange = options.onChange
    this.perspectiveCamera = new THREE.PerspectiveCamera(this.fov, 1, 0.1, 2000)
    this.orthographicCamera = new THREE.OrthographicCamera(-20, 20, 20, -20, -500, 2000)
    if (options.initialState) {
      this.applyState(options.initialState)
    } else {
      this.syncCameras()
    }
  }

  get activeCamera(): THREE.Camera {
    return this.projection === 'perspective' ? this.perspectiveCamera : this.orthographicCamera
  }

  get currentPhi(): number {
    return this.phi
  }

  get currentTheta(): number {
    return this.theta
  }

  get currentRadius(): number {
    return this.radius
  }

  setAspect(aspect: number): void {
    const clamped = Math.max(0.01, aspect)
    if (Math.abs(this.aspect - clamped) < 1e-6) return
    this.aspect = clamped
    this.syncCameras()
  }

  setProjection(projection: CameraProjection): void {
    if (this.projection === projection) return
    this.projection = projection
    this.syncCameras()
    this.emitChange(true)
  }

  orbitDelta(dTheta: number, dPhi: number): void {
    const presetChanged = this.preset !== 'free'
    this.preset = 'free'
    this.theta += dTheta
    this.phi = clamp(this.phi + dPhi, MIN_POLAR_ANGLE, MAX_POLAR_ANGLE)
    this.syncCameras()
    this.emitChange(presetChanged)
  }

  panDelta(dxPx: number, dyPx: number, viewportHeight: number): void {
    const cam = this.activeCamera
    cam.updateMatrixWorld()
    const worldSpan =
      this.projection === 'perspective'
        ? 2 * this.radius * Math.tan((this.fov * Math.PI) / 360)
        : 40 / Math.max(0.05, this.orthoZoom)
    const scale = worldSpan / Math.max(1, viewportHeight)
    const right = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 0)
    const up = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 1)
    this.target.addScaledVector(right, -dxPx * scale)
    this.target.addScaledVector(up, dyPx * scale)
    this.syncCameras()
    this.emitChange(false)
  }

  zoomDelta(factor: number): void {
    const safeFactor = clamp(factor, 0.25, 4)
    if (this.projection === 'perspective') {
      this.radius = clamp(this.radius * safeFactor, this.minRadius, this.maxRadius)
    } else {
      this.orthoZoom = clamp(this.orthoZoom / safeFactor, 0.1, 20)
    }
    this.syncCameras()
    this.emitChange(false)
  }

  applyPresetDirection(preset: CameraPresetDirection): void {
    this.preset = preset
    const angles = presetSpherical(preset)
    this.theta = angles.theta
    this.phi = clamp(angles.phi, MIN_POLAR_ANGLE, MAX_POLAR_ANGLE)
    this.syncCameras()
    this.emitChange(true)
  }

  focusOnBox(box: THREE.Box3): void {
    if (box.isEmpty()) return
    const center = new THREE.Vector3()
    const size = new THREE.Vector3()
    box.getCenter(center)
    box.getSize(size)
    this.target.copy(center)
    const maxDim = Math.max(1, size.x, size.y, size.z)
    const halfFovRad = (this.fov * Math.PI) / 360
    const dist = (maxDim * 0.8) / Math.tan(halfFovRad)
    this.radius = clamp(dist, this.minRadius, this.maxRadius)
    this.orthoZoom = clamp(32 / maxDim, 0.1, 20)
    this.syncCameras()
    this.emitChange(true)
  }

  applyState(state: Partial<CameraState>): void {
    if (state.projection) this.projection = state.projection
    if (state.preset) {
      this.preset = state.preset
      if (!state.position) {
        const angles = presetSpherical(state.preset)
        this.theta = angles.theta
        this.phi = clamp(angles.phi, MIN_POLAR_ANGLE, MAX_POLAR_ANGLE)
      }
    }
    if (state.fov !== undefined) this.fov = clamp(state.fov, 10, 120)
    if (state.orthoZoom !== undefined) this.orthoZoom = clamp(state.orthoZoom, 0.1, 20)
    if (state.target) this.target.set(state.target[0], state.target[1], state.target[2])
    if (state.position) {
      const offset = new THREE.Vector3(state.position[0], state.position[1], state.position[2]).sub(
        this.target
      )
      const r = clamp(offset.length(), this.minRadius, this.maxRadius)
      this.radius = r
      this.phi = clamp(Math.acos(clamp(offset.y / r, -1, 1)), MIN_POLAR_ANGLE, MAX_POLAR_ANGLE)
      this.theta = Math.atan2(offset.x, offset.z)
    }
    this.syncCameras()
  }

  getState(): CameraState {
    const pos = this.activeCamera.position
    return {
      projection: this.projection,
      preset: this.preset,
      position: [pos.x, pos.y, pos.z],
      target: [this.target.x, this.target.y, this.target.z],
      fov: this.fov,
      orthoZoom: this.orthoZoom
    }
  }

  dispose(): void {}

  private syncCameras(): void {
    const sinPhi = Math.sin(this.phi)
    const x = this.target.x + this.radius * sinPhi * Math.sin(this.theta)
    const y = this.target.y + this.radius * Math.cos(this.phi)
    const z = this.target.z + this.radius * sinPhi * Math.cos(this.theta)
    this.perspectiveCamera.fov = this.fov
    this.perspectiveCamera.aspect = this.aspect
    this.perspectiveCamera.position.set(x, y, z)
    this.perspectiveCamera.lookAt(this.target)
    this.perspectiveCamera.updateProjectionMatrix()

    const halfH = 20 / Math.max(0.05, this.orthoZoom)
    const halfW = halfH * this.aspect
    this.orthographicCamera.left = -halfW
    this.orthographicCamera.right = halfW
    this.orthographicCamera.top = halfH
    this.orthographicCamera.bottom = -halfH
    this.orthographicCamera.position.set(x, y, z)
    this.orthographicCamera.lookAt(this.target)
    this.orthographicCamera.updateProjectionMatrix()
  }

  private emitChange(semantic: boolean): void {
    this.onChange?.(this.getState(), semantic)
  }
}
