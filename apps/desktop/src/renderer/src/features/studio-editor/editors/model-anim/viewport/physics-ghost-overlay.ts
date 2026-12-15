/** 物理模拟视口虚影与弹道叠层：渲染刚体/次级弹簧残影、碰撞落点、抛物线轨迹及可拾取弧顶/落点手柄。 */
import * as THREE from 'three'
import { syncDqsUniformBlocksForRoot } from '../rendering'
import {
  alignSlotBoneWorld,
  applyGhostSlotPose,
  cloneGhostRigSlot,
  interpolateRigidSample,
  interpolateSpringFrame,
  type GhostRigSlot
} from './ghost-rig-cloner'
import {
  addTrajectoryVisuals,
  buildPhysicsGhostSig,
  clearGhostChildren,
  createPhysicsGhostState,
  pickSampleIndices,
  type PhysicsGhostHandleHit,
  type PhysicsGhostOverlayInput,
  type PhysicsGhostState
} from './physics-ghost-visuals'

export type { PhysicsGhostOverlayInput }

const RIGID_RGB: readonly [number, number, number] = [56 / 255, 189 / 255, 248 / 255]
const SPRING_RGB: readonly [number, number, number] = [184 / 255, 146 / 255, 255 / 255]

export interface PhysicsGhostOverlayController {
  readonly root: THREE.Group
  sync(input: PhysicsGhostOverlayInput): void
  pickHandle(ray: THREE.Ray): PhysicsGhostHandleHit | null
  getStats(): Readonly<Record<'ghostCount' | 'handleCount' | 'bounceCount', number>>
  dispose(): void
}

function getSlot(
  st: PhysicsGhostState,
  key: string,
  opts: { readonly rgb: readonly [number, number, number]; readonly opacity: number }
): GhostRigSlot | null {
  let s = st.slots.get(key)
  if (!s && st.lastGraph) {
    s = cloneGhostRigSlot(st.lastGraph, {
      rgb: opts.rgb,
      opacity: opts.opacity,
      initialVisible: false
    })
    st.slots.set(key, s)
    st.slotsRoot.add(s.root)
  }
  return s ?? null
}

function applyRigidSlotPose(
  ctx: {
    readonly st: PhysicsGhostState
    readonly slot: GhostRigSlot
    readonly input: PhysicsGhostOverlayInput
  },
  opts: {
    readonly timeSec: number
    readonly pos: readonly [number, number, number]
    readonly quat: readonly [number, number, number, number]
  }
): void {
  const { st, slot, input } = ctx
  const boneLower = input.boneName.toLowerCase()
  const allowed = boneLower ? new Set([boneLower]) : new Set<string>()
  applyGhostSlotPose(
    slot,
    {
      clip: input.clip,
      doc: input.doc,
      profile: input.profile,
      stanceBasePose: input.stanceBasePose,
      timeSec: opts.timeSec,
      allowed,
      deferDqsSync: true
    },
    st.poseScratch
  )
  alignSlotBoneWorld(slot, boneLower, { pos: opts.pos, quat: opts.quat, scratch: st })
  if (slot.dqsBindings.length > 0) {
    syncDqsUniformBlocksForRoot(slot.root, slot.dqsBindings, st.poseScratch.invMat)
  }
  slot.root.visible = true
}

function syncRigidSlots(st: PhysicsGhostState, input: PhysicsGhostOverlayInput): number {
  if (!input.enabled) return (st.bounceCount = 0)
  const launch = input.launchTimeSec ?? 0
  let count = 0
  for (const [slotIdx, sIdx] of pickSampleIndices(input.ghostSamples.length, 5).entries()) {
    const sample = input.ghostSamples[sIdx]
    if (!sample) continue
    const slot = getSlot(st, `r${slotIdx}`, {
      rgb: RIGID_RGB,
      opacity: Math.max(0.14, 0.34 - slotIdx * 0.04)
    })
    if (!slot) continue
    applyRigidSlotPose(
      { st, slot, input },
      {
        timeSec: launch + sample.time,
        pos: sample.position,
        quat: sample.quaternion
      }
    )
    count += 1
  }
  st.bounceCount = addTrajectoryVisuals(st, input)
  return count
}

function syncSpringSlots(st: PhysicsGhostState, input: PhysicsGhostOverlayInput): number {
  if (!input.secondaryGhostEnabled || !input.secondaryFrames?.length) return 0
  const allowed = new Set((input.secondaryBoneNames ?? []).map((b) => b.toLowerCase()))
  let count = 0
  for (const [slotIdx, fIdx] of pickSampleIndices(input.secondaryFrames.length, 4).entries()) {
    const frame = input.secondaryFrames[fIdx]
    if (!frame) continue
    const slot = getSlot(st, `s${slotIdx}`, {
      rgb: SPRING_RGB,
      opacity: Math.max(0.14, 0.34 - slotIdx * 0.04)
    })
    if (!slot) continue
    applyGhostSlotPose(
      slot,
      {
        clip: input.clip,
        doc: input.doc,
        profile: input.profile,
        stanceBasePose: input.stanceBasePose,
        timeSec: frame.time,
        allowed,
        spring: new Map(frame.bones.map((b) => [b.boneName.toLowerCase(), b.rotationDeg]))
      },
      st.poseScratch
    )
    slot.root.visible = true
    count += 1
  }
  return count
}

function syncRigidPlayhead(st: PhysicsGhostState, input: PhysicsGhostOverlayInput): boolean {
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
  const slot = interp ? getSlot(st, 'r_cur', { rgb: RIGID_RGB, opacity: 0.42 }) : null
  if (!interp || !slot) return false
  applyRigidSlotPose(
    { st, slot, input },
    {
      timeSec: launch + Math.max(0, elapsed),
      pos: interp.position,
      quat: interp.quaternion
    }
  )
  return true
}

function syncSpringPlayhead(st: PhysicsGhostState, input: PhysicsGhostOverlayInput): boolean {
  const curSlot = st.slots.get('s_cur')
  const t = input.currentTime
  if (!input.secondaryGhostEnabled || t === undefined || !input.secondaryFrames?.length) {
    if (curSlot) curSlot.root.visible = false
    return false
  }
  const spring = interpolateSpringFrame(input.secondaryFrames, t)
  const slot = spring ? getSlot(st, 's_cur', { rgb: SPRING_RGB, opacity: 0.42 }) : null
  if (!spring || !slot) return false
  const allowed = new Set((input.secondaryBoneNames ?? []).map((b) => b.toLowerCase()))
  applyGhostSlotPose(
    slot,
    {
      clip: input.clip,
      doc: input.doc,
      profile: input.profile,
      stanceBasePose: input.stanceBasePose,
      timeSec: t,
      allowed,
      spring
    },
    st.poseScratch
  )
  slot.root.visible = true
  return true
}

function updateVisibility(root: THREE.Group, st: PhysicsGhostState, headVis: boolean): void {
  root.visible = st.ghostCount > 0 || st.dynRoot.children.length > 0 || headVis
  root.updateMatrixWorld(true)
}

function runSync(root: THREE.Group, st: PhysicsGhostState, input: PhysicsGhostOverlayInput): void {
  if (input.graph !== st.lastGraph) {
    clearGhostChildren(st.slotsRoot, false)
    st.slots.clear()
    st.lastGraph = input.graph
    st.lastSig = ''
    st.lastCurrentTime = undefined
  }
  const sig = buildPhysicsGhostSig(input)
  if (sig === st.lastSig && input.currentTime === st.lastCurrentTime) return
  const sameSig = sig === st.lastSig
  st.lastSig = sig
  st.lastCurrentTime = input.currentTime
  const inactive = sig === 'disabled' || !input.graph || !input.doc
  if (sameSig) {
    if (!inactive) {
      updateVisibility(root, st, syncRigidPlayhead(st, input) || syncSpringPlayhead(st, input))
    }
    return
  }
  clearGhostChildren(st.dynRoot, true)
  st.interactive.length = 0
  for (const s of st.slots.values()) s.root.visible = false
  if (inactive) {
    ;[root.visible, st.ghostCount, st.bounceCount] = [false, 0, 0]
    return
  }
  st.ghostCount = syncRigidSlots(st, input) + syncSpringSlots(st, input)
  updateVisibility(root, st, syncRigidPlayhead(st, input) || syncSpringPlayhead(st, input))
}

/** 创建物理模拟 3D 虚影、抛物线轨迹及交互式弧顶/落点手柄叠层控制器。 */
export function createPhysicsGhostOverlay(): PhysicsGhostOverlayController {
  const root = new THREE.Group()
  root.name = 'model_anim_physics_ghost'
  root.visible = false
  const st = createPhysicsGhostState()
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
      clearGhostChildren(st.slotsRoot, false)
      clearGhostChildren(st.dynRoot, true)
      st.slots.clear()
      st.interactive.length = 0
      st.poseScratch.poseMap.clear()
      ;[...Object.values(st.geos), ...Object.values(st.mats)].forEach((r) => r.dispose())
      ;[st.lastGraph, st.lastSig, st.lastCurrentTime] = [null, '', undefined]
    }
  }
}
