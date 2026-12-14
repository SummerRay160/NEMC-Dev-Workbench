/** 物理模拟视口虚影与弹道叠层：渲染刚体/次级弹簧残影、碰撞落点、抛物线轨迹及可拾取弧顶/落点手柄。 */
import {
  type AnimationClip,
  type ModelFormatProfile,
  type ParabolicArcSolution,
  type PhysicsStepSample,
  type SceneDocument,
  type SecondarySpringFrameSample,
  type Vec3
} from '@workbench/mc-model-anim-engine'
import * as THREE from 'three'
import { syncDqsUniformBlocksForRoot, type AssembledSceneGraph } from '../rendering'
import {
  alignSlotBoneWorld,
  applySlotPose,
  cloneGhostSlot,
  interpolateRigidSample,
  interpolateSpringFrame,
  type GhostSlot
} from './physics-ghost-cloner'

const RIGID_RGB: readonly [number, number, number] = [56 / 255, 189 / 255, 248 / 255]
const SPRING_RGB: readonly [number, number, number] = [184 / 255, 146 / 255, 255 / 255]

interface PhysicsGhostHandleHit {
  readonly kind: 'target' | 'apex'
  readonly worldPos: Vec3
}

export interface PhysicsGhostOverlayInput {
  readonly enabled: boolean
  readonly graph: AssembledSceneGraph | null
  readonly doc: SceneDocument | null
  readonly clip: AnimationClip | null
  readonly profile?: ModelFormatProfile | null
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

export interface PhysicsGhostOverlayController {
  readonly root: THREE.Group
  sync(input: PhysicsGhostOverlayInput): void
  pickHandle(ray: THREE.Ray): PhysicsGhostHandleHit | null
  getStats(): Readonly<Record<'ghostCount' | 'handleCount' | 'bounceCount', number>>
  dispose(): void
}

function pickIndices(len: number, maxSlots: number): number[] {
  const out: number[] = []
  const count = Math.min(maxSlots, Math.max(0, len - 1))
  for (let i = 1; i <= count; i++) {
    const idx = Math.min(len - 1, Math.round((i * (len - 1)) / count))
    if (out.at(-1) !== idx) out.push(idx)
  }
  return out
}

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

function createState() {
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
    slots: new Map<string, GhostSlot>(),
    interactive: [] as THREE.Mesh[],
    q: new THREE.Quaternion(),
    pq: new THREE.Quaternion(),
    m: new THREE.Matrix4(),
    v: new THREE.Vector3(),
    lastGraph: null as AssembledSceneGraph | null,
    lastSig: '',
    lastCurrentTime: undefined as number | undefined,
    ghostCount: 0,
    bounceCount: 0
  }
}

type State = ReturnType<typeof createState>

function clearChildren(grp: THREE.Group, disposeLines: boolean): void {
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
  st: State,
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

function addAimHandles(st: State, input: PhysicsGhostOverlayInput): void {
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

function addTrajectoryVisuals(st: State, input: PhysicsGhostOverlayInput): number {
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

function buildSig(i: PhysicsGhostOverlayInput): string {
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
  return `${gId}|${dId}|${cId}|${i.boneName}|${Number(i.enabled)}|${Number(Boolean(i.secondaryGhostEnabled))}|${Number(i.aimPickMode)}|${handles}|${launch}|${gsId}:${i.ghostSamples.length}|${arcId}:${fmtSigVec(i.targetPos)}|${sfId}:${spLen}:${sBones}`
}

function getSlot(
  st: State,
  key: string,
  opts: { readonly rgb: readonly [number, number, number]; readonly opacity: number }
): GhostSlot {
  let s = st.slots.get(key)
  if (!s && st.lastGraph) {
    s = cloneGhostSlot(st.lastGraph, opts.rgb, opts.opacity)
    st.slots.set(key, s)
    st.slotsRoot.add(s.root)
  }
  return s as GhostSlot
}

function syncRigidSlots(st: State, input: PhysicsGhostOverlayInput): number {
  if (!input.enabled) return (st.bounceCount = 0)
  const boneLower = input.boneName.toLowerCase()
  const allowed = boneLower ? new Set([boneLower]) : new Set<string>()
  const launch = input.launchTimeSec ?? 0
  let count = 0
  for (const [slotIdx, sIdx] of pickIndices(input.ghostSamples.length, 5).entries()) {
    const sample = input.ghostSamples[sIdx]
    if (!sample) continue
    const slot = getSlot(st, `r${slotIdx}`, {
      rgb: RIGID_RGB,
      opacity: Math.max(0.14, 0.34 - slotIdx * 0.04)
    })
    applySlotPose(slot, st.q, {
      clip: input.clip,
      doc: input.doc,
      profile: input.profile,
      time: launch + sample.time,
      allowed
    })
    alignSlotBoneWorld(slot, boneLower, {
      pos: sample.position,
      quat: sample.quaternion,
      scratch: st
    })
    if (slot.dqs.length > 0) syncDqsUniformBlocksForRoot(slot.root, slot.dqs, st.m)
    slot.root.visible = true
    count += 1
  }
  st.bounceCount = addTrajectoryVisuals(st, input)
  return count
}

function syncSpringSlots(st: State, input: PhysicsGhostOverlayInput): number {
  if (!input.secondaryGhostEnabled || !input.secondaryFrames?.length) return 0
  const allowed = new Set((input.secondaryBoneNames ?? []).map((b) => b.toLowerCase()))
  let count = 0
  for (const [slotIdx, fIdx] of pickIndices(input.secondaryFrames.length, 4).entries()) {
    const frame = input.secondaryFrames[fIdx]
    if (!frame) continue
    const slot = getSlot(st, `s${slotIdx}`, {
      rgb: SPRING_RGB,
      opacity: Math.max(0.14, 0.34 - slotIdx * 0.04)
    })
    applySlotPose(slot, st.q, {
      clip: input.clip,
      doc: input.doc,
      profile: input.profile,
      time: frame.time,
      allowed,
      spring: new Map(frame.bones.map((b) => [b.boneName.toLowerCase(), b.rotationDeg]))
    })
    if (slot.dqs.length > 0) syncDqsUniformBlocksForRoot(slot.root, slot.dqs, st.m)
    slot.root.visible = true
    count += 1
  }
  return count
}

function syncRigidPlayhead(st: State, input: PhysicsGhostOverlayInput): boolean {
  const curSlot = st.slots.get('r_cur')
  const t = input.currentTime
  const launch = input.launchTimeSec ?? 0
  if (!input.enabled || t === undefined || input.ghostSamples.length === 0) {
    if (curSlot) curSlot.root.visible = false
    return false
  }
  const elapsed = t - launch
  if (elapsed < -1e-4) {
    if (curSlot) curSlot.root.visible = false
    return false
  }
  const interp = interpolateRigidSample(input.ghostSamples, Math.max(0, elapsed))
  if (!interp) return false
  const slot = getSlot(st, 'r_cur', { rgb: RIGID_RGB, opacity: 0.42 })
  const boneLower = input.boneName.toLowerCase()
  const allowed = boneLower ? new Set([boneLower]) : new Set<string>()
  applySlotPose(slot, st.q, {
    clip: input.clip,
    doc: input.doc,
    profile: input.profile,
    time: launch + Math.max(0, elapsed),
    allowed
  })
  alignSlotBoneWorld(slot, boneLower, {
    pos: interp.position,
    quat: interp.quaternion,
    scratch: st
  })
  if (slot.dqs.length > 0) syncDqsUniformBlocksForRoot(slot.root, slot.dqs, st.m)
  slot.root.visible = true
  return true
}

function syncSpringPlayhead(st: State, input: PhysicsGhostOverlayInput): boolean {
  const curSlot = st.slots.get('s_cur')
  const t = input.currentTime
  if (!input.secondaryGhostEnabled || t === undefined || !input.secondaryFrames?.length) {
    if (curSlot) curSlot.root.visible = false
    return false
  }
  const spring = interpolateSpringFrame(input.secondaryFrames, t)
  if (!spring) return false
  const slot = getSlot(st, 's_cur', { rgb: SPRING_RGB, opacity: 0.42 })
  const allowed = new Set((input.secondaryBoneNames ?? []).map((b) => b.toLowerCase()))
  applySlotPose(slot, st.q, {
    clip: input.clip,
    doc: input.doc,
    profile: input.profile,
    time: t,
    allowed,
    spring
  })
  if (slot.dqs.length > 0) syncDqsUniformBlocksForRoot(slot.root, slot.dqs, st.m)
  slot.root.visible = true
  return true
}

function syncPlayheadSlots(st: State, input: PhysicsGhostOverlayInput): boolean {
  const rigidVis = syncRigidPlayhead(st, input)
  const springVis = syncSpringPlayhead(st, input)
  return rigidVis || springVis
}

function updateVisibility(root: THREE.Group, st: State, headVis: boolean): void {
  root.visible = st.ghostCount > 0 || st.dynRoot.children.length > 0 || headVis
  root.updateMatrixWorld(true)
}

function runSync(root: THREE.Group, st: State, input: PhysicsGhostOverlayInput): void {
  if (input.graph !== st.lastGraph) {
    clearChildren(st.slotsRoot, false)
    st.slots.clear()
    st.lastGraph = input.graph
    st.lastSig = ''
    st.lastCurrentTime = undefined
  }
  const sig = buildSig(input)
  if (sig === st.lastSig && input.currentTime === st.lastCurrentTime) return
  const sameSig = sig === st.lastSig
  st.lastSig = sig
  st.lastCurrentTime = input.currentTime
  const inactive = sig === 'disabled' || !input.graph || !input.doc
  if (sameSig) {
    if (!inactive) updateVisibility(root, st, syncPlayheadSlots(st, input))
    return
  }
  clearChildren(st.dynRoot, true)
  st.interactive.length = 0
  for (const s of st.slots.values()) s.root.visible = false
  if (inactive) {
    ;[root.visible, st.ghostCount, st.bounceCount] = [false, 0, 0]
    return
  }
  st.ghostCount = syncRigidSlots(st, input) + syncSpringSlots(st, input)
  updateVisibility(root, st, syncPlayheadSlots(st, input))
}

/** 创建物理模拟 3D 虚影、抛物线轨迹及交互式弧顶/落点手柄叠层控制器。 */
export function createPhysicsGhostOverlay(): PhysicsGhostOverlayController {
  const root = new THREE.Group()
  root.name = 'model_anim_physics_ghost'
  root.visible = false
  const st = createState()
  root.add(st.slotsRoot, st.dynRoot)
  const raycaster = new THREE.Raycaster()
  return {
    root,
    sync: (input) => runSync(root, st, input),
    pickHandle(ray) {
      if (!root.visible || st.interactive.length === 0) return null
      root.updateMatrixWorld(true)
      raycaster.ray.copy(ray)
      return (
        (raycaster.intersectObjects(st.interactive, false)[0]?.object?.userData
          ?.physicsHit as PhysicsGhostHandleHit) ?? null
      )
    },
    getStats: () => ({
      ghostCount: st.ghostCount,
      handleCount: st.interactive.length,
      bounceCount: st.bounceCount
    }),
    dispose() {
      clearChildren(st.slotsRoot, false)
      clearChildren(st.dynRoot, true)
      st.slots.clear()
      st.interactive.length = 0
      ;[...Object.values(st.geos), ...Object.values(st.mats)].forEach((r) => r.dispose())
      ;[st.lastGraph, st.lastSig, st.lastCurrentTime] = [null, '', undefined]
    }
  }
}
