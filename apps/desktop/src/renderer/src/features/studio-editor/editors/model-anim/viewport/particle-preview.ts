/** 视口轻量粒子脉冲预览控制器：池化 THREE.Points 零分配步进与显式销毁。 */
import * as THREE from 'three'

const MAX_PARTICLES = 256
const DEFAULT_BURST_COUNT = 24
const DEFAULT_PALETTE_RGB: readonly [number, number, number] = [0.36, 0.72, 1.0]

interface ParticleSlot {
  active: boolean
  age: number
  life: number
  px: number
  py: number
  pz: number
  vx: number
  vy: number
  vz: number
  r: number
  g: number
  b: number
}

export interface ParticleBurstOptions {
  readonly position: readonly [number, number, number]
  readonly count?: number
  readonly lifetimeSec?: number
  readonly speed?: number
  readonly colorRgb?: readonly [number, number, number]
}

export interface ParticlePreviewController {
  triggerBurst(opts: ParticleBurstOptions): void
  step(dtSec: number): void
  activeCount(): number
  dispose(): void
}

function createParticleSlots(): ParticleSlot[] {
  const slots: ParticleSlot[] = []
  for (let i = 0; i < MAX_PARTICLES; i++) {
    slots.push({
      active: false,
      age: 0,
      life: 0,
      px: 0,
      py: 0,
      pz: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      r: DEFAULT_PALETTE_RGB[0],
      g: DEFAULT_PALETTE_RGB[1],
      b: DEFAULT_PALETTE_RGB[2]
    })
  }
  return slots
}

function spawnBurstIntoSlots(
  slots: ParticleSlot[],
  cursor: number,
  opts: ParticleBurstOptions
): number {
  const count = Math.min(MAX_PARTICLES, Math.max(1, opts.count ?? DEFAULT_BURST_COUNT))
  const life = Math.max(0.1, opts.lifetimeSec ?? 0.65)
  const speed = opts.speed ?? 1.8
  const rgb = opts.colorRgb ?? DEFAULT_PALETTE_RGB
  let nextCursor = cursor
  for (let i = 0; i < count; i++) {
    const s = slots[nextCursor]
    nextCursor = (nextCursor + 1) % MAX_PARTICLES
    if (!s) continue
    const theta = (i / count) * Math.PI * 2
    const phi = ((i % 5) / 5 - 0.5) * Math.PI
    s.active = true
    s.age = 0
    s.life = life
    s.px = opts.position[0]
    s.py = opts.position[1]
    s.pz = opts.position[2]
    s.vx = Math.cos(theta) * Math.cos(phi) * speed
    s.vy = Math.abs(Math.sin(phi)) * speed + speed * 0.45
    s.vz = Math.sin(theta) * Math.cos(phi) * speed
    s.r = rgb[0]
    s.g = rgb[1]
    s.b = rgb[2]
  }
  return nextCursor
}

function stepParticleSlots(slots: ParticleSlot[], dtSec: number): boolean {
  let anyActive = false
  for (const s of slots) {
    if (!s.active) continue
    s.age += dtSec
    if (s.age >= s.life) {
      s.active = false
      continue
    }
    anyActive = true
    s.vy -= 2.4 * dtSec
    s.px += s.vx * dtSec
    s.py += s.vy * dtSec
    s.pz += s.vz * dtSec
  }
  return anyActive
}

function syncPointsGeometry(opts: {
  readonly slots: readonly ParticleSlot[]
  readonly geometry: THREE.BufferGeometry
  readonly posAttr: THREE.BufferAttribute
  readonly colAttr: THREE.BufferAttribute
}): void {
  const positions = opts.posAttr.array as Float32Array
  const colors = opts.colAttr.array as Float32Array
  let drawn = 0
  for (const s of opts.slots) {
    if (!s.active) continue
    positions[drawn * 3] = s.px
    positions[drawn * 3 + 1] = s.py
    positions[drawn * 3 + 2] = s.pz
    const fade = Math.max(0.15, 1 - s.age / Math.max(0.05, s.life))
    colors[drawn * 3] = s.r * fade
    colors[drawn * 3 + 1] = s.g * fade
    colors[drawn * 3 + 2] = s.b * fade
    drawn++
  }
  opts.posAttr.needsUpdate = true
  opts.colAttr.needsUpdate = true
  opts.geometry.setDrawRange(0, drawn)
}

/** 创建挂载在 Three.js 场景上的池化粒子脉冲预览控制器。 */
export function createParticlePreviewController(scene: THREE.Scene): ParticlePreviewController {
  const slots = createParticleSlots()
  const geometry = new THREE.BufferGeometry()
  const posAttr = new THREE.BufferAttribute(new Float32Array(MAX_PARTICLES * 3), 3)
  const colAttr = new THREE.BufferAttribute(new Float32Array(MAX_PARTICLES * 3), 3)
  geometry.setAttribute('position', posAttr)
  geometry.setAttribute('color', colAttr)
  geometry.setDrawRange(0, 0)

  const material = new THREE.PointsMaterial({
    size: 0.14,
    vertexColors: true,
    transparent: true,
    opacity: 0.9,
    depthWrite: false
  })
  const points = new THREE.Points(geometry, material)
  points.name = 'model_anim_particle_preview'
  points.frustumCulled = false
  points.renderOrder = 14
  scene.add(points)

  let cursor = 0
  let disposed = false
  const sync = (): void => syncPointsGeometry({ slots, geometry, posAttr, colAttr })

  return {
    triggerBurst(opts: ParticleBurstOptions): void {
      if (disposed) return
      cursor = spawnBurstIntoSlots(slots, cursor, opts)
      sync()
    },
    step(dtSec: number): void {
      if (disposed || dtSec <= 0) return
      if (stepParticleSlots(slots, dtSec) || geometry.drawRange.count > 0) sync()
    },
    activeCount(): number {
      return slots.reduce((acc, s) => (s.active ? acc + 1 : acc), 0)
    },
    dispose(): void {
      if (disposed) return
      disposed = true
      scene.remove(points)
      geometry.dispose()
      material.dispose()
    }
  }
}
