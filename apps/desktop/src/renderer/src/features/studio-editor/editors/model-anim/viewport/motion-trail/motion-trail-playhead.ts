/** 3D 运动轨迹播放头标记与签名序列化辅助。 */
import type {
  AnimationBlendLayer,
  StanceBasePoseConfig,
  Vec3
} from '@workbench/mc-model-anim-engine'
import * as THREE from 'three'
import type { BoneTrailData } from './motion-trail-solve'

const CLIP_REF_IDS = new WeakMap<object, number>()
let nextClipRefId = 1

export function objRefId(obj: object): number {
  let id = CLIP_REF_IDS.get(obj)
  if (!id) {
    id = nextClipRefId++
    CLIP_REF_IDS.set(obj, id)
  }
  return id
}

export function serializeTrailLayerList(
  layers: readonly AnimationBlendLayer[] | undefined
): string {
  if (!layers?.length) return ''
  return layers
    .map((l) => {
      const id = 'clip' in l.clip ? l.clip.clip.id : l.clip.id
      const mask = l.maskBones ? [...l.maskBones].sort().join(',') : ''
      return `${id}@${objRefId(l.clip)}:${l.weight ?? 1}:${l.override ? 1 : 0}:${l.additive ? 1 : 0}:${mask}`
    })
    .join(';')
}

export function serializeTrailStance(st: StanceBasePoseConfig | undefined): string {
  if (!st?.enabled) return '0'
  const offsets = Object.entries(st.boneOffsets)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}:${v.position?.join(',') ?? ''}:${v.rotation?.join(',') ?? ''}`)
    .join(';')
  return `1:${st.squatDepth}:${st.armBend ?? 0}:${offsets}`
}

const TRAIL_COLOR_DEFAULT = 0x38bdf8
const TRAIL_COLOR_ACTIVE = 0x6cc349
const DOT_COLOR = 0xe2e8f0
const KF_SPHERE_COLOR = 0xf2c14e
const KF_SPHERE_ACTIVE = 0x6cc349
const TANGENT_HANDLE_COLOR = 0xb892ff

export interface TrailOverlayMaterials {
  readonly lineDefault: THREE.LineBasicMaterial
  readonly lineActive: THREE.LineBasicMaterial
  readonly lineTangent: THREE.LineBasicMaterial
  readonly dots: THREE.PointsMaterial
  readonly kfDefault: THREE.MeshBasicMaterial
  readonly kfActive: THREE.MeshBasicMaterial
  readonly tangent: THREE.MeshBasicMaterial
  readonly kfGeo: THREE.SphereGeometry
  readonly tangentGeo: THREE.SphereGeometry
  readonly sharedGeos: Set<THREE.BufferGeometry>
  readonly sharedMats: Set<THREE.Material>
}

export function createTrailOverlayMaterials(): TrailOverlayMaterials {
  const lineDefault = new THREE.LineBasicMaterial({
    color: TRAIL_COLOR_DEFAULT,
    transparent: true,
    opacity: 0.88,
    depthTest: true,
    depthWrite: false
  })
  const lineActive = new THREE.LineBasicMaterial({
    color: TRAIL_COLOR_ACTIVE,
    transparent: true,
    opacity: 0.96,
    depthTest: true,
    depthWrite: false
  })
  const lineTangent = new THREE.LineBasicMaterial({
    color: TANGENT_HANDLE_COLOR,
    transparent: true,
    opacity: 0.72,
    depthTest: true,
    depthWrite: false
  })
  const dots = new THREE.PointsMaterial({
    color: DOT_COLOR,
    size: 3.5,
    sizeAttenuation: false,
    depthTest: true,
    depthWrite: false
  })
  const kfDefault = new THREE.MeshBasicMaterial({ color: KF_SPHERE_COLOR, depthTest: true })
  const kfActive = new THREE.MeshBasicMaterial({ color: KF_SPHERE_ACTIVE, depthTest: true })
  const tangent = new THREE.MeshBasicMaterial({ color: TANGENT_HANDLE_COLOR, depthTest: true })
  const kfGeo = new THREE.SphereGeometry(0.42, 10, 8)
  const tangentGeo = new THREE.SphereGeometry(0.3, 8, 8)
  return {
    lineDefault,
    lineActive,
    lineTangent,
    dots,
    kfDefault,
    kfActive,
    tangent,
    kfGeo,
    tangentGeo,
    sharedGeos: new Set([kfGeo, tangentGeo]),
    sharedMats: new Set<THREE.Material>([
      lineDefault,
      lineActive,
      lineTangent,
      dots,
      kfDefault,
      kfActive,
      tangent
    ])
  }
}

export function disposeTrailDynamicChild(
  obj: THREE.Object3D,
  sharedGeos: Set<THREE.BufferGeometry>,
  sharedMats: Set<THREE.Material>
): void {
  if (!(obj instanceof THREE.Line || obj instanceof THREE.Points || obj instanceof THREE.Mesh))
    return
  if (!sharedGeos.has(obj.geometry)) obj.geometry.dispose()
  const mats = Array.isArray(obj.material) ? obj.material : [obj.material]
  for (const m of mats) if (!sharedMats.has(m)) m.dispose()
}

export function serializeTrailOptions(opts: {
  readonly showDots?: boolean
  readonly showTangents?: boolean
  readonly startTime?: number
  readonly endTime?: number
  readonly sampleSteps?: number
  readonly clipLength: number
  readonly vars?: Readonly<Record<string, number>>
}): string {
  const flags = `${opts.showDots !== false ? 1 : 0}:${opts.showTangents !== false ? 1 : 0}`
  const win = `${opts.startTime ?? 0}:${opts.endTime ?? opts.clipLength}:${opts.sampleSteps ?? 24}`
  const varsKey = opts.vars
    ? Object.entries(opts.vars)
        .map(([k, v]) => `${k}=${v}`)
        .join('&')
    : ''
  return `${flags}|${win}|${varsKey}`
}

function sampleTrailWorldPosAtTime(samples: BoneTrailData['samples'], timeSec: number): Vec3 {
  let pos = samples[0]?.worldPos ?? [0, 0, 0]
  for (let j = 0; j < samples.length - 1; j++) {
    const s0 = samples[j]
    const s1 = samples[j + 1]
    if (!s0 || !s1) continue
    if (timeSec >= s0.time && timeSec <= s1.time) {
      const dt = s1.time - s0.time
      const u = dt > 1e-6 ? (timeSec - s0.time) / dt : 0
      return [
        s0.worldPos[0] + (s1.worldPos[0] - s0.worldPos[0]) * u,
        s0.worldPos[1] + (s1.worldPos[1] - s0.worldPos[1]) * u,
        s0.worldPos[2] + (s1.worldPos[2] - s0.worldPos[2]) * u
      ]
    }
    if (timeSec > s1.time) pos = s1.worldPos
  }
  return pos
}

/** 按当前播放时刻原地更新轨迹播放头小球位置，不销毁或重建轨迹几何。 */
export function updateTrailPlayheadMarkers(opts: {
  readonly playheadMeshes: readonly THREE.Mesh[]
  readonly trails: readonly BoneTrailData[]
  readonly timeSec: number | undefined
}): void {
  const { playheadMeshes, trails, timeSec } = opts
  for (let i = 0; i < playheadMeshes.length; i++) {
    const marker = playheadMeshes[i]
    const trail = trails[i]
    if (!marker) continue
    if (timeSec === undefined || !trail || trail.samples.length === 0) {
      marker.visible = false
      continue
    }
    const pos = sampleTrailWorldPosAtTime(trail.samples, timeSec)
    marker.position.set(pos[0], pos[1], pos[2])
    marker.visible = true
  }
}
