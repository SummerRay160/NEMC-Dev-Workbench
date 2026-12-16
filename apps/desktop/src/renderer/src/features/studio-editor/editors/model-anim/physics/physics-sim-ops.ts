/** 物理模拟纯运算辅助：次级弹簧链识别、刚体与空间切换烘焙、抛物线弧顶求解及视口拾取平面。 */
import {
  bakeSecondaryChainToClip,
  DEFAULT_PX_PER_METER,
  solveParabolicArcFromApex,
  solveParabolicArcFromTarget,
  type AnimationClip,
  type BoneGroupNode,
  type ModelFormatProfile,
  type ParabolicArcSolution,
  type PhysicsStepSample,
  type PhysicsWorldConfig,
  type PhysicsWorldPort,
  type RigPhysicsMeta,
  type RigSecondarySpringChain,
  type SceneDocument,
  type SecondarySpringFrameSample,
  type StanceBasePoseConfig,
  type Vec3
} from '@workbench/mc-model-anim-engine'
import * as THREE from 'three'
import type { PhysicsGhostOverlayInput } from '../viewport'
import { simulateAndBakeBonePhysics } from './sim/physics-bake-ops'
import { buildPhysicsObbSpecFromBone } from './sim/physics-obb-spec'
import { findMassOverride, round4, type PhysicsSimConfig } from './physics-space-ops'

const Z3: Vec3 = [0, 0, 0]
const SPRING_PAT = /cape|cloak|hair|tail|wing|ribbon|skirt|scarf|ornament|ear|tassel/i

function collectLinearChain(doc: SceneDocument, start: BoneGroupNode): string[] {
  const names = [start.name]
  let cur: BoneGroupNode | undefined = start
  while (cur && names.length < 12) {
    cur = cur.children
      .map((id) => doc.nodes[id])
      .find((n): n is BoneGroupNode => n?.kind === 'group')
    if (cur) names.push(cur.name)
  }
  return names
}

const mkChain = (id: string, boneNames: string[]): RigSecondarySpringChain => ({
  id,
  rootBoneName: boneNames[0] ?? '',
  boneNames,
  stiffness: 0.45,
  damping: 0.35,
  gravityScale: 1,
  windVec: Z3,
  dragFactor: 0.2,
  maxAngleDeg: 45
})

export function detectSecondarySpringChains(
  doc: SceneDocument | null,
  rigMeta: RigPhysicsMeta | null,
  selectedBone: string
): readonly RigSecondarySpringChain[] {
  const list: RigSecondarySpringChain[] = [...(rigMeta?.secondaryChains ?? [])]
  const seen = new Set(list.map((c) => c.rootBoneName.toLowerCase()))
  if (!doc) return list
  const groups = Object.values(doc.nodes).filter((n): n is BoneGroupNode => n.kind === 'group')
  for (const g of groups) {
    if (!SPRING_PAT.test(g.name) || seen.has(g.name.toLowerCase())) continue
    seen.add(g.name.toLowerCase())
    list.push(mkChain(`auto_${g.name}`, collectLinearChain(doc, g)))
  }
  const sel = selectedBone
    ? groups.find((g) => g.name.toLowerCase() === selectedBone.toLowerCase())
    : undefined
  if (sel && !seen.has(sel.name.toLowerCase()))
    list.push(mkChain(`sel_${sel.name}`, collectLinearChain(doc, sel)))
  return list
}

export const buildWorldCfg = (c: PhysicsSimConfig): PhysicsWorldConfig => ({
  gravity: [0, c.gravityY, 0],
  pxPerMeter: DEFAULT_PX_PER_METER,
  groundY: c.groundY,
  groundFriction: 0.8,
  groundRestitution: c.restitution ?? 0,
  substeps: 2
})

export const chainWithCfg = (
  ch: RigSecondarySpringChain,
  c: PhysicsSimConfig
): RigSecondarySpringChain => ({
  ...ch,
  stiffness: c.stiffness,
  damping: c.damping,
  gravityScale: c.gravityScale,
  windVec: c.windVec,
  dragFactor: ch.dragFactor,
  maxAngleDeg: c.maxAngleDeg
})

export function buildBodyAndArc(ctx: {
  readonly doc: SceneDocument | null
  readonly clip: AnimationClip | null
  readonly cfg: PhysicsSimConfig
  readonly timeSec: number
  readonly stanceBasePose?: StanceBasePoseConfig | null
  readonly rigMeta?: RigPhysicsMeta | null
}) {
  const { doc, clip, cfg, timeSec, stanceBasePose, rigMeta } = ctx
  if (!doc || !cfg.selectedBoneName) return { arc: null, body: null }
  const sidecarCollider = !cfg.customCollider ? rigMeta?.physicsCollider : undefined
  const base = buildPhysicsObbSpecFromBone({
    doc,
    clip,
    boneName: cfg.selectedBoneName,
    timeSec,
    stanceBasePose,
    mass: findMassOverride(rigMeta?.massOverrides, cfg.selectedBoneName),
    initialAngularVel: cfg.initialAngularVel,
    collider: {
      ...sidecarCollider,
      ...(cfg.customCollider ? { halfExtents: cfg.halfExtents, offset: cfg.centerOffset } : {}),
      restitution: cfg.restitution,
      friction: cfg.friction,
      linearDamping: cfg.linearDamping,
      angularDamping: cfg.angularDamping
    }
  })
  const arc = resolveTargetArcSolution(cfg, base.initialPos)
  return {
    arc,
    body: { ...base, initialLinearVel: arc ? arc.launchVelocity : cfg.manualLinearVel }
  }
}

function resolveTargetArcSolution(
  cfg: PhysicsSimConfig,
  startPos: Vec3
): ParabolicArcSolution | null {
  const ready =
    cfg.launchMode === 'target_aim' &&
    Number.isFinite(cfg.gravityY) &&
    cfg.gravityY < 0 &&
    Number.isFinite(cfg.arcHeightOffset)
  if (!ready) return null
  try {
    return solveParabolicArcFromTarget({
      startPos,
      targetPos: cfg.targetPos,
      arcHeightOffset: cfg.arcHeightOffset,
      gravityY: cfg.gravityY
    })
  } catch {
    return null
  }
}

export async function executeRigidBodyBake(ctx: {
  readonly port: PhysicsWorldPort
  readonly doc: SceneDocument
  readonly clip: AnimationClip
  readonly cfg: PhysicsSimConfig
  readonly body: NonNullable<ReturnType<typeof buildBodyAndArc>['body']>
  readonly fps: number
  readonly stanceBasePose?: StanceBasePoseConfig | null
  readonly profile?: ModelFormatProfile | null
}) {
  // 保持 Rapier 60Hz 原始密采样轨迹精度，不做强制 FPS 网格吸附以免失真反弹尖峰
  return simulateAndBakeBonePhysics({
    port: ctx.port,
    doc: ctx.doc,
    clip: ctx.clip,
    boneName: ctx.cfg.selectedBoneName,
    world: buildWorldCfg(ctx.cfg),
    body: ctx.body,
    launchTimeSec: ctx.cfg.launchTimeSec,
    stanceBasePose: ctx.stanceBasePose ?? undefined,
    profile: ctx.profile ?? undefined,
    maxDurationSec: ctx.cfg.maxDurationSec,
    posTolerance: ctx.cfg.posTolerance,
    rotToleranceDeg: ctx.cfg.rotToleranceDeg
  })
}

export function executeSpringBake(ctx: {
  readonly doc: SceneDocument
  readonly clip: AnimationClip
  readonly chain: RigSecondarySpringChain
  readonly cfg: PhysicsSimConfig
}): AnimationClip {
  return bakeSecondaryChainToClip({
    doc: ctx.doc,
    clip: ctx.clip,
    chain: chainWithCfg(ctx.chain, ctx.cfg),
    fps: 60,
    gravityPxS2: ctx.cfg.gravityY,
    rotToleranceDeg: ctx.cfg.springToleranceDeg
  })
}

export function solveApexHeightFromWorldY(ctx: {
  readonly doc: SceneDocument
  readonly clip: AnimationClip | null
  readonly cfg: PhysicsSimConfig
  readonly timeSec: number
  readonly apexWorldY: number
  readonly stanceBasePose?: StanceBasePoseConfig | null
}): { readonly arc: ParabolicArcSolution; readonly offset: number } {
  const spec = buildPhysicsObbSpecFromBone({
    doc: ctx.doc,
    clip: ctx.clip,
    boneName: ctx.cfg.selectedBoneName,
    timeSec: ctx.timeSec,
    stanceBasePose: ctx.stanceBasePose
  })
  const baseTop = Math.max(spec.initialPos[1], ctx.cfg.targetPos[1])
  const offset = Math.max(0.5, round4(ctx.apexWorldY - baseTop))
  const arc = solveParabolicArcFromApex({
    startPos: spec.initialPos,
    apexPos: [
      (spec.initialPos[0] + ctx.cfg.targetPos[0]) * 0.5,
      baseTop + offset,
      (spec.initialPos[2] + ctx.cfg.targetPos[2]) * 0.5
    ],
    targetPos: ctx.cfg.targetPos,
    gravityY: ctx.cfg.gravityY
  })
  return { arc, offset }
}

export function resolveTargetBoneName(
  doc: SceneDocument,
  selIds: readonly string[],
  curName: string
): string {
  for (const id of selIds) {
    let cur = doc.nodes[id]
    while (cur && cur.kind !== 'group') cur = cur.parentId ? doc.nodes[cur.parentId] : undefined
    if (cur?.kind === 'group') return cur.name
  }
  const hasCur = Boolean(
    curName && Object.values(doc.nodes).some((n) => n.kind === 'group' && n.name === curName)
  )
  return hasCur ? curName : (Object.values(doc.nodes).find((n) => n.kind === 'group')?.name ?? '')
}

export function buildPhysicsGhostInput(ctx: {
  readonly cfg: PhysicsSimConfig
  readonly doc: SceneDocument | null
  readonly clip: AnimationClip | null
  readonly profile: ModelFormatProfile | null | undefined
  readonly stanceBasePose?: StanceBasePoseConfig
  readonly ghostSamples: readonly PhysicsStepSample[]
  readonly arcSolution: ParabolicArcSolution | null
  readonly activeChain: RigSecondarySpringChain | null
  readonly secondaryFrames: readonly SecondarySpringFrameSample[]
}): PhysicsGhostOverlayInput {
  return {
    enabled: ctx.cfg.ghostEnabled,
    graph: null,
    doc: ctx.doc,
    clip: ctx.clip,
    profile: ctx.profile ?? null,
    stanceBasePose: ctx.stanceBasePose,
    poseEpoch: 0,
    boneName: ctx.cfg.selectedBoneName,
    launchTimeSec: ctx.cfg.launchTimeSec,
    ghostSamples: ctx.ghostSamples,
    arcSolution: ctx.cfg.launchMode === 'target_aim' ? ctx.arcSolution : null,
    targetPos: ctx.cfg.launchMode === 'target_aim' ? ctx.cfg.targetPos : null,
    aimPickMode: ctx.cfg.aimPickMode,
    secondaryGhostEnabled: ctx.cfg.springGhostEnabled,
    secondaryBoneNames: ctx.activeChain?.boneNames ?? [],
    secondaryFrames: ctx.secondaryFrames
  }
}

function resolveAimDragPlane(opts: {
  readonly kind: 'target' | 'apex'
  readonly ray: THREE.Ray
  readonly shiftKey: boolean
  readonly pos: Vec3
}): THREE.Plane {
  const n =
    opts.kind === 'apex'
      ? new THREE.Vector3(-opts.ray.direction.x, 0, -opts.ray.direction.z).normalize()
      : opts.shiftKey
        ? opts.ray.direction.clone().negate().normalize()
        : new THREE.Vector3(0, 1, 0)
  if (n.lengthSq() < 1e-4) n.set(0, 0, 1)
  return new THREE.Plane().setFromNormalAndCoplanarPoint(n, new THREE.Vector3(...opts.pos))
}

function pickViewportAimPoint(ctx: {
  readonly ray: THREE.Ray
  readonly groundY: number
  readonly root: THREE.Object3D | null | undefined
  readonly raycaster: THREE.Raycaster
  readonly scratch: THREE.Vector3
}): Vec3 | null {
  if (ctx.root) {
    ctx.raycaster.ray.copy(ctx.ray)
    const hit = ctx.raycaster.intersectObject(ctx.root, true).find((h) => h.object.visible)
    if (hit) return [hit.point.x, hit.point.y, hit.point.z]
  }
  return ctx.ray.intersectPlane(
    new THREE.Plane(new THREE.Vector3(0, 1, 0), -ctx.groundY),
    ctx.scratch
  )
    ? [ctx.scratch.x, ctx.scratch.y, ctx.scratch.z]
    : null
}

export function beginPhysicsAimDrag(opts: {
  readonly submode: string
  readonly ray: THREE.Ray
  readonly shiftKey: boolean
  readonly pickHandle: (
    ray: THREE.Ray
  ) => { readonly kind: 'target' | 'apex'; readonly worldPos: Vec3 } | null
  readonly graphRoot: THREE.Object3D | null | undefined
  readonly raycaster: THREE.Raycaster
  readonly scratch: THREE.Vector3
  readonly bridge:
    | {
        readonly isAimPickMode: () => boolean
        readonly getGroundY: () => number
        readonly applyPickedTarget: (pos: Vec3, exitPick?: boolean) => void
      }
    | undefined
  readonly requestRender: () => void
}): { readonly kind: 'target' | 'apex' | 'pick'; readonly plane: THREE.Plane } | null {
  if (!opts.bridge || opts.submode !== 'animation') return null
  const hit = opts.pickHandle(opts.ray)
  if (hit) {
    return {
      kind: hit.kind,
      plane: resolveAimDragPlane({
        kind: hit.kind,
        ray: opts.ray,
        shiftKey: opts.shiftKey,
        pos: hit.worldPos
      })
    }
  }
  const picked = opts.bridge.isAimPickMode()
    ? pickViewportAimPoint({
        ray: opts.ray,
        groundY: opts.bridge.getGroundY(),
        root: opts.graphRoot,
        raycaster: opts.raycaster,
        scratch: opts.scratch
      })
    : null
  if (!picked) return null
  opts.bridge.applyPickedTarget(picked, false)
  opts.requestRender()
  return { kind: 'pick', plane: new THREE.Plane(new THREE.Vector3(0, 1, 0), -picked[1]) }
}
