/** 3D 运动轨迹视口叠加层：渲染最多 8 路骨骼轨迹、等时点、关键帧控制球与切线手柄。 */
import type {
  AnimationBlendLayer,
  AnimationClip,
  ModelFormatProfile,
  SceneDocument,
  StanceBasePoseConfig,
  Vec3
} from '@workbench/mc-model-anim-engine'
import * as THREE from 'three'
import {
  createTrailOverlayMaterials,
  disposeTrailDynamicChild,
  objRefId,
  serializeTrailLayerList,
  serializeTrailOptions,
  serializeTrailStance,
  updateTrailPlayheadMarkers,
  type TrailOverlayMaterials
} from './motion-trail-playhead'
import {
  MAX_TRAIL_BONES,
  sampleBoneTrailPoints,
  type BoneTrailData,
  type TrailKeyframePoint
} from './motion-trail-solve'

export interface MotionTrailOverlayConfig {
  readonly enabled: boolean
  readonly showDots?: boolean
  readonly showTangents?: boolean
  readonly trackedNodeIds?: readonly string[]
  readonly startTime?: number
  readonly endTime?: number
  readonly sampleSteps?: number
}

interface MotionTrailSyncInput {
  readonly doc: SceneDocument | null
  readonly clip: AnimationClip | null
  readonly selectedNodeIds: readonly string[]
  readonly poseEpoch: number
  readonly clipDataEpoch?: number
  readonly currentTime?: number
  readonly config: MotionTrailOverlayConfig
  readonly vars?: Readonly<Record<string, number>>
  readonly profile?: ModelFormatProfile
  readonly layers?: readonly AnimationBlendLayer[]
  readonly stanceBasePose?: StanceBasePoseConfig
  readonly activeHandleKey?: string | null
  readonly forceDirty?: boolean
}

export interface TrailHandleHit {
  readonly kind: 'keyframe' | 'tangent'
  readonly side?: 'left' | 'right'
  readonly nodeId: string
  readonly boneName: string
  readonly keyframeId: string
  readonly keyframeTime: number
  readonly worldPos: Vec3
}

interface MotionTrailOverlayStats {
  readonly trailCount: number
  readonly interactiveHandleCount: number
  readonly rebuildCount: number
}

export interface MotionTrailOverlayController {
  readonly root: THREE.Group
  sync(input: MotionTrailSyncInput): void
  pickHandle(ray: THREE.Ray): TrailHandleHit | null
  getTrails(): readonly BoneTrailData[]
  getStats(): MotionTrailOverlayStats
  dispose(): void
}

function buildSyncSignature(input: MotionTrailSyncInput): string {
  const { config, clip, doc } = input
  if (!config.enabled || !doc || !clip) return 'disabled'
  const tracked = (config.trackedNodeIds ?? []).slice(0, MAX_TRAIL_BONES).join(',')
  const sel = input.selectedNodeIds.slice(0, MAX_TRAIL_BONES).join(',')
  const cfgSig = serializeTrailOptions({ ...config, clipLength: clip.length, vars: input.vars })
  // 轨迹重建使用 clipDataEpoch 与对象引用 ID，排除播放帧 poseEpoch 避免 60fps 重建
  return [
    input.clipDataEpoch ?? 0,
    objRefId(clip),
    objRefId(doc),
    clip.id,
    sel,
    tracked,
    cfgSig,
    input.activeHandleKey ?? '',
    serializeTrailLayerList(input.layers),
    serializeTrailStance(input.stanceBasePose)
  ].join('|')
}

function addTangentHandlePair(ctx: {
  readonly parent: THREE.Group
  readonly trail: BoneTrailData
  readonly kf: TrailKeyframePoint
  readonly mats: TrailOverlayMaterials
  readonly interactive: THREE.Mesh[]
}): void {
  const pairs: readonly (readonly ['left' | 'right', Vec3 | undefined])[] = [
    ['left', kfHandlePos(ctx.kf, 'left')],
    ['right', kfHandlePos(ctx.kf, 'right')]
  ]
  for (const [side, pos] of pairs) {
    if (!pos) continue
    const lineGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(...ctx.kf.worldPos),
      new THREE.Vector3(...pos)
    ])
    const line = new THREE.Line(lineGeo, ctx.mats.lineTangent)
    line.renderOrder = 11
    ctx.parent.add(line)

    const handle = new THREE.Mesh(ctx.mats.tangentGeo, ctx.mats.tangent)
    handle.position.set(pos[0], pos[1], pos[2])
    handle.renderOrder = 12
    const hit: TrailHandleHit = {
      kind: 'tangent',
      side,
      nodeId: ctx.trail.nodeId,
      boneName: ctx.trail.boneName,
      keyframeId: ctx.kf.keyframeId,
      keyframeTime: ctx.kf.time,
      worldPos: pos
    }
    handle.userData = { trailHit: hit }
    ctx.parent.add(handle)
    ctx.interactive.push(handle)
  }
}

function kfHandlePos(kf: TrailKeyframePoint, side: 'left' | 'right'): Vec3 | undefined {
  return side === 'left' ? kf.bezierLeftHandleWorld : kf.bezierRightHandleWorld
}

function appendTrailKeyframeMesh(ctx: {
  readonly grp: THREE.Group
  readonly trail: BoneTrailData
  readonly kf: TrailKeyframePoint
  readonly activeHandleKey: string | null
  readonly showTangents: boolean
  readonly mats: TrailOverlayMaterials
  readonly interactive: THREE.Mesh[]
}): void {
  const handleKey = `${ctx.trail.nodeId}:${ctx.kf.keyframeId}`
  const isKfActive = ctx.activeHandleKey === handleKey
  const sphere = new THREE.Mesh(ctx.mats.kfGeo, isKfActive ? ctx.mats.kfActive : ctx.mats.kfDefault)
  sphere.position.set(ctx.kf.worldPos[0], ctx.kf.worldPos[1], ctx.kf.worldPos[2])
  sphere.renderOrder = 12
  const hit: TrailHandleHit = {
    kind: 'keyframe',
    nodeId: ctx.trail.nodeId,
    boneName: ctx.trail.boneName,
    keyframeId: ctx.kf.keyframeId,
    keyframeTime: ctx.kf.time,
    worldPos: ctx.kf.worldPos
  }
  sphere.userData = { trailHit: hit }
  ctx.grp.add(sphere)
  ctx.interactive.push(sphere)
  if (ctx.showTangents) {
    addTangentHandlePair({
      parent: ctx.grp,
      trail: ctx.trail,
      kf: ctx.kf,
      mats: ctx.mats,
      interactive: ctx.interactive
    })
  }
}

function buildTrailGroup(ctx: {
  readonly trail: BoneTrailData
  readonly isActiveBone: boolean
  readonly showDots: boolean
  readonly showTangents: boolean
  readonly activeHandleKey: string | null
  readonly mats: TrailOverlayMaterials
  readonly interactive: THREE.Mesh[]
}): THREE.Group {
  const grp = new THREE.Group()
  grp.name = `motion_trail_${ctx.trail.boneName}`
  if (ctx.trail.samples.length >= 2) {
    const pts = ctx.trail.samples.map((s) => new THREE.Vector3(...s.worldPos))
    const lineGeo = new THREE.BufferGeometry().setFromPoints(pts)
    const line = new THREE.Line(
      lineGeo,
      ctx.isActiveBone ? ctx.mats.lineActive : ctx.mats.lineDefault
    )
    line.renderOrder = 10
    grp.add(line)
    if (ctx.showDots) {
      const dotsGeo = new THREE.BufferGeometry().setFromPoints(pts)
      const points = new THREE.Points(dotsGeo, ctx.mats.dots)
      points.renderOrder = 11
      grp.add(points)
    }
  }
  for (const kf of ctx.trail.keyframes) {
    appendTrailKeyframeMesh({
      grp,
      trail: ctx.trail,
      kf,
      activeHandleKey: ctx.activeHandleKey,
      showTangents: ctx.showTangents,
      mats: ctx.mats,
      interactive: ctx.interactive
    })
  }
  const marker = new THREE.Mesh(ctx.mats.tangentGeo, ctx.mats.kfActive)
  marker.renderOrder = 12
  marker.visible = false
  grp.add(marker)
  return grp
}

function rebuildTrailChildren(ctx: {
  readonly root: THREE.Group
  readonly input: MotionTrailSyncInput
  readonly mats: TrailOverlayMaterials
  readonly interactive: THREE.Mesh[]
  readonly playheadMeshes: THREE.Mesh[]
}): readonly BoneTrailData[] {
  const { root, input, mats, interactive, playheadMeshes } = ctx
  if (!input.doc || !input.clip) return []
  const trails = sampleBoneTrailPoints({
    doc: input.doc,
    clip: input.clip,
    selectedNodeIds: input.selectedNodeIds,
    trackedNodeIds: input.config.trackedNodeIds,
    startTime: input.config.startTime,
    endTime: input.config.endTime,
    sampleSteps: input.config.sampleSteps,
    vars: input.vars,
    profile: input.profile,
    layers: input.layers,
    stanceBasePose: input.stanceBasePose
  })
  const primaryId = input.selectedNodeIds[0] ?? null
  for (const trail of trails) {
    const grp = buildTrailGroup({
      trail,
      isActiveBone: trail.nodeId === primaryId,
      showDots: input.config.showDots !== false,
      showTangents: input.config.showTangents !== false,
      activeHandleKey: input.activeHandleKey ?? null,
      mats,
      interactive
    })
    const marker = grp.children[grp.children.length - 1]
    if (marker instanceof THREE.Mesh) playheadMeshes.push(marker)
    root.add(grp)
  }
  return trails
}

function syncMotionTrailState(
  input: MotionTrailSyncInput,
  ctx: {
    readonly root: THREE.Group
    readonly mats: TrailOverlayMaterials
    readonly interactive: THREE.Mesh[]
    readonly playheadMeshes: THREE.Mesh[]
    readonly clearChildren: () => void
    readonly state: {
      lastSig: string
      cachedTrails: readonly BoneTrailData[]
      rebuildCount: number
    }
  }
): void {
  const sig = buildSyncSignature(input)
  if (!input.forceDirty && sig === ctx.state.lastSig) {
    if (sig !== 'disabled') {
      updateTrailPlayheadMarkers({
        playheadMeshes: ctx.playheadMeshes,
        trails: ctx.state.cachedTrails,
        timeSec: input.currentTime
      })
    }
    return
  }
  ctx.state.lastSig = sig
  ctx.clearChildren()
  if (sig === 'disabled') {
    ctx.root.visible = false
    ctx.state.cachedTrails = []
    return
  }
  ctx.state.cachedTrails = rebuildTrailChildren({
    root: ctx.root,
    input,
    mats: ctx.mats,
    interactive: ctx.interactive,
    playheadMeshes: ctx.playheadMeshes
  })
  ctx.root.visible = ctx.state.cachedTrails.length > 0
  updateTrailPlayheadMarkers({
    playheadMeshes: ctx.playheadMeshes,
    trails: ctx.state.cachedTrails,
    timeSec: input.currentTime
  })
  ctx.root.updateMatrixWorld(true)
  ctx.state.rebuildCount += 1
}

/** 创建 3D 运动轨迹视口叠层控制器，内置脏代缓存与拾取句柄。 */
export function createMotionTrailOverlay(): MotionTrailOverlayController {
  const root = new THREE.Group()
  root.name = 'model_anim_motion_trails'
  root.visible = false
  const mats = createTrailOverlayMaterials()
  const interactive: THREE.Mesh[] = []
  const playheadMeshes: THREE.Mesh[] = []
  const raycaster = new THREE.Raycaster()
  const state = {
    lastSig: '',
    cachedTrails: [] as readonly BoneTrailData[],
    rebuildCount: 0
  }
  const clearChildren = (): void => {
    while (root.children.length > 0) {
      const child = root.children[0]
      if (!child) break
      root.remove(child)
      child.traverse((o) => disposeTrailDynamicChild(o, mats.sharedGeos, mats.sharedMats))
    }
    interactive.length = 0
    playheadMeshes.length = 0
  }
  return {
    root,
    sync: (input: MotionTrailSyncInput) =>
      syncMotionTrailState(input, {
        root,
        mats,
        interactive,
        playheadMeshes,
        clearChildren,
        state
      }),
    pickHandle(ray: THREE.Ray): TrailHandleHit | null {
      if (!root.visible || interactive.length === 0) return null
      root.updateMatrixWorld(true)
      raycaster.ray.copy(ray)
      const first = raycaster.intersectObjects(interactive, false)[0]?.object
      return (first?.userData?.trailHit as TrailHandleHit | undefined) ?? null
    },
    getTrails: () => state.cachedTrails,
    getStats: () => ({
      trailCount: state.cachedTrails.length,
      interactiveHandleCount: interactive.length,
      rebuildCount: state.rebuildCount
    }),
    dispose(): void {
      clearChildren()
      for (const g of mats.sharedGeos) g.dispose()
      for (const m of mats.sharedMats) m.dispose()
    }
  }
}
