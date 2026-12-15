/** 物理模拟视口弹道线、碰撞落点、瞄准手柄与签名工具。 */
import type {
  AnimationClip,
  ModelFormatProfile,
  ParabolicArcSolution,
  PhysicsStepSample,
  SceneDocument,
  SecondarySpringFrameSample,
  StanceBasePoseConfig,
  Vec3
} from '@workbench/mc-model-anim-engine'
import * as THREE from 'three'
import type { AssembledSceneGraph } from '../rendering'
import type { GhostPoseScratch, GhostRigSlot } from './ghost-rig-cloner'
import { serializeTrailStance } from './motion-trail/motion-trail-playhead'

export interface PhysicsGhostHandleHit {
  readonly kind: 'target' | 'apex'
  readonly worldPos: Vec3
}

export interface PhysicsGhostOverlayInput {
  readonly enabled: boolean
  readonly graph: AssembledSceneGraph | null
  readonly doc: SceneDocument | null
  readonly clip: AnimationClip | null
  readonly profile?: ModelFormatProfile | null
  readonly stanceBasePose?: StanceBasePoseConfig
  readonly poseEpoch?: number
  readonly boneName: string
  readonly ghostSamples: readonly PhysicsStepSample[]
  readonly arcSolution: ParabolicArcSolution | null
  readonly targetPos: Vec3 | null
  readonly aimPickMode: boolean
  readonly secondaryGhostEnabled?: boolean
  readonly secondaryBoneNames?: readonly string[]
  readonly secondaryFrames?: readonly SecondarySpringFrameSample[]
  readonly showHandles?: boolean
  readonly launchTimeSec?: number
  readonly currentTime?: number
}

export function createPhysicsGhostState() {
  const lm = (c: number) =>
    new THREE.LineBasicMaterial({ color: c, transparent: true, opacity: 0.9, depthWrite: false })
  const mm = (c: number) => new THREE.MeshBasicMaterial({ color: c, depthTest: true })
  return {
    slotsRoot: new THREE.Group(),
    dynRoot: new THREE.Group(),
    mats: {
      arc: lm(0x38bdf8),
      sim: lm(0x34d399),
      bounce: mm(0xf59e0b),
      target: mm(0xf97316),
      pick: mm(0x22c55e),
      apex: mm(0x38bdf8)
    },
    geos: {
      bounce: new THREE.SphereGeometry(0.45, 10, 8),
      target: new THREE.SphereGeometry(0.7, 12, 10),
      ring: new THREE.RingGeometry(1.05, 1.4, 24).rotateX(-Math.PI * 0.5),
      apex: new THREE.OctahedronGeometry(0.75, 0)
    },
    slots: new Map<string, GhostRigSlot>(),
    interactive: [] as THREE.Mesh[],
    poseScratch: {
      poseMap: new Map(),
      quat: new THREE.Quaternion(),
      invMat: new THREE.Matrix4()
    } satisfies GhostPoseScratch,
    q: new THREE.Quaternion(),
    pq: new THREE.Quaternion(),
    v: new THREE.Vector3(),
    lastGraph: null as AssembledSceneGraph | null,
    lastSig: '',
    lastCurrentTime: undefined as number | undefined,
    ghostCount: 0,
    bounceCount: 0
  }
}

export type PhysicsGhostState = ReturnType<typeof createPhysicsGhostState>

const objIds = new WeakMap<object, number>()
let nextObjId = 1
function getObjId(v: object | null | undefined): number {
  if (!v) return 0
  let id = objIds.get(v)
  if (!id) {
    id = nextObjId++
    objIds.set(v, id)
  }
  return id
}

export function pickSampleIndices(len: number, maxSlots: number): number[] {
  const out: number[] = []
  const count = Math.min(maxSlots, Math.max(0, len - 1))
  for (let i = 1; i <= count; i++) {
    const idx = Math.min(len - 1, Math.round((i * (len - 1)) / count))
    if (out.at(-1) !== idx) out.push(idx)
  }
  return out
}

export function clearGhostChildren(grp: THREE.Group, disposeLines: boolean): void {
  for (const child of [...grp.children]) {
    grp.remove(child)
    if (disposeLines) {
      child.traverse((o) => {
        if (o instanceof THREE.Line && o.userData.dynGeo) o.geometry.dispose()
      })
    }
  }
}

function pushMesh(
  st: PhysicsGhostState,
  geo: THREE.BufferGeometry,
  cfg: readonly [THREE.Material, Vec3, PhysicsGhostHandleHit?]
): void {
  const [mat, pos, hit] = cfg
  const m = new THREE.Mesh(geo, mat)
  m.position.set(...pos)
  m.renderOrder = hit ? 12 : 11
  if (hit) {
    m.userData = { physicsHit: hit }
    st.interactive.push(m)
  }
  st.dynRoot.add(m)
}

function addAimHandles(st: PhysicsGhostState, input: PhysicsGhostOverlayInput): void {
  if (input.showHandles === false) return
  const tp = input.targetPos
  if (tp) {
    const mat = input.aimPickMode ? st.mats.pick : st.mats.target
    pushMesh(st, st.geos.target, [mat, tp, { kind: 'target', worldPos: tp }])
    pushMesh(st, st.geos.ring, [mat, [tp[0], tp[1] + 0.05, tp[2]]])
  }
  const ap = input.arcSolution?.apexPos
  if (ap) pushMesh(st, st.geos.apex, [st.mats.apex, ap, { kind: 'apex', worldPos: ap }])
}

export function addTrajectoryVisuals(
  st: PhysicsGhostState,
  input: PhysicsGhostOverlayInput
): number {
  const addLine = (pts: readonly Vec3[], mat: THREE.LineBasicMaterial) => {
    if (pts.length < 2) return
    const l = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(pts.map((p) => new THREE.Vector3(...p))),
      mat
    )
    l.userData.dynGeo = true
    st.dynRoot.add(l)
  }
  if (input.arcSolution) addLine(input.arcSolution.previewPoints, st.mats.arc)
  addLine(
    input.ghostSamples.map((s) => s.position),
    st.mats.sim
  )
  let bounces = 0
  for (let i = 1; i < input.ghostSamples.length && bounces < 12; i++) {
    const [prev, cur] = [input.ghostSamples[i - 1], input.ghostSamples[i]]
    if (cur && prev && cur.contactCount > 0 && prev.contactCount === 0) {
      pushMesh(st, st.geos.bounce, [st.mats.bounce, cur.position])
      bounces += 1
    }
  }
  addAimHandles(st, input)
  return bounces
}

const fmtSigVec = (v?: Vec3 | null): string => (v ? v.map((n) => n.toFixed(2)).join(',') : '')

export function buildPhysicsGhostSig(i: PhysicsGhostOverlayInput): string {
  const spLen = i.secondaryGhostEnabled && i.secondaryFrames ? i.secondaryFrames.length : 0
  if (!i.graph || !i.doc || (!i.enabled && spLen === 0)) return 'disabled'
  const gId = getObjId(i.graph)
  const dId = getObjId(i.doc)
  const cId = getObjId(i.clip)
  const gsId = getObjId(i.ghostSamples)
  const sfId = getObjId(i.secondaryFrames)
  const arcId = getObjId(i.arcSolution)
  const sBones = i.secondaryBoneNames ? i.secondaryBoneNames.join(',') : ''
  const handles = i.showHandles === false ? 0 : 1
  const launch = (i.launchTimeSec ?? 0).toFixed(4)
  const stanceSig = serializeTrailStance(i.stanceBasePose)
  return `${gId}|${dId}|${cId}|${i.boneName}|${Number(i.enabled)}|${Number(Boolean(i.secondaryGhostEnabled))}|${Number(i.aimPickMode)}|${handles}|${launch}|${stanceSig}|${gsId}:${i.ghostSamples.length}|${arcId}:${fmtSigVec(i.targetPos)}|${sfId}:${spLen}:${sBones}`
}
