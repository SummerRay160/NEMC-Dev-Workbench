/** 3D 视口 IK 手柄、极向量菱形引导线与关节欧拉限位锥叠加层控制器。 */
import type {
  RigIkChain,
  RigPhysicsMeta,
  SceneDocument,
  Vec4
} from '@workbench/mc-model-anim-engine'
import * as THREE from 'three'
import { resolveChainPoleRefBoneName } from '../../composables/ik/ik-pole-space'
import type { AssembledSceneGraph } from '../../rendering'
import {
  buildEffectorHandle,
  buildLimitConeObject,
  buildPoleHandle,
  createIkOverlayAssets,
  disposeIkGroupChildren,
  findBoneObjByName,
  findPelvisBoneName,
  isBoneNearLimit,
  resolveEffectorWorldPos,
  type IkOverlayAssets,
  type IkRigHandleHit
} from './ik-rig-builders'
import {
  createIkHandleSyncRegistry,
  populateCoreIkHandles,
  resetIkHandleSyncRegistry,
  syncIkOverlayPosesInPlace,
  type IkHandleSyncRegistry
} from './ik-rig-pose-sync'
import {
  createTorsoHeadOverlayAssets,
  findChestBoneName,
  findHeadBoneName,
  type TorsoHeadAssets
} from './ik-rig-torso-builders'

export type { IkRigHandleHit }

export interface IkRigOverlayConfig {
  readonly ikEnabled: boolean
  readonly showPoleVectors: boolean
  readonly showJointLimits: boolean
}

interface IkRigOverlaySyncInput {
  readonly active: boolean
  readonly displayModeActive: boolean
  readonly hideHelpers: boolean
  readonly doc: SceneDocument | null
  readonly rigMeta: RigPhysicsMeta | null
  readonly graph: AssembledSceneGraph | null
  readonly poseEpoch: number
  readonly config: IkRigOverlayConfig
  readonly activeHandleKey?: string | null
  readonly pinnedChainIds?: ReadonlySet<string>
  readonly clampedBones?: ReadonlySet<string>
  readonly forceDirty?: boolean
}

export interface IkRigOverlayController {
  readonly root: THREE.Group
  sync(input: IkRigOverlaySyncInput): void
  pickHandle(ray: THREE.Ray): IkRigHandleHit | null
  dispose(): void
}

function isOverlayVisible(input: IkRigOverlaySyncInput): boolean {
  return (
    input.active &&
    !input.displayModeActive &&
    !input.hideHelpers &&
    input.config.ikEnabled &&
    Boolean(input.doc && input.rigMeta && input.graph)
  )
}

const GRAPH_REF_IDS = new WeakMap<AssembledSceneGraph, number>()
let nextGraphRefId = 1
function graphIdOf(graph: AssembledSceneGraph | null): number {
  if (!graph) return 0
  let id = GRAPH_REF_IDS.get(graph)
  if (!id) {
    id = nextGraphRefId++
    GRAPH_REF_IDS.set(graph, id)
  }
  return id
}

function buildStructureSig(input: IkRigOverlaySyncInput): string {
  if (!isOverlayVisible(input) || !input.rigMeta) return 'hidden'
  const pins = input.pinnedChainIds ? [...input.pinnedChainIds].sort().join(',') : ''
  const chainKey = input.rigMeta.ikChains
    .map((c) => `${c.id}:${c.bones.join(',')}:${c.effector}`)
    .join(';')
  const pelvisName = findPelvisBoneName(input.rigMeta) ?? ''
  const chestName = findChestBoneName(input.rigMeta) ?? ''
  const headName = findHeadBoneName(input.rigMeta) ?? ''
  const limitSig = input.config.showJointLimits
    ? Object.entries(input.rigMeta.jointLimits)
        .map(([k, l]) => `${k}:${l.min.join(',')}:${l.max.join(',')}`)
        .join(';')
    : 'off'
  const flags = `${input.config.showPoleVectors ? 1 : 0}:${input.config.showJointLimits ? 1 : 0}`
  return `${graphIdOf(input.graph)}|${flags}|${pins}|${chainKey}|${limitSig}|${pelvisName}|${chestName}|${headName}`
}

function buildPoseSig(input: IkRigOverlaySyncInput): string {
  if (!isOverlayVisible(input) || !input.rigMeta) return 'hidden'
  const clamped = input.clampedBones ? [...input.clampedBones].sort().join(',') : ''
  const poles = input.rigMeta.ikChains.map((c) => c.poleVector?.join(',') ?? '').join(';')
  return `${input.poseEpoch}|${input.activeHandleKey ?? ''}|${clamped}|${poles}`
}

function resolveRefWorldQuat(opts: {
  readonly doc: SceneDocument | null
  readonly rigMeta: RigPhysicsMeta
  readonly graph: AssembledSceneGraph
  readonly chain: RigIkChain
  readonly scratchQuat: THREE.Quaternion
}): Vec4 | undefined {
  const refName = resolveChainPoleRefBoneName(opts.doc, opts.rigMeta, opts.chain)
  const refObj = refName ? findBoneObjByName(opts.graph, refName) : null
  if (!refObj) return undefined
  refObj.updateWorldMatrix(true, false)
  refObj.getWorldQuaternion(opts.scratchQuat)
  return [opts.scratchQuat.x, opts.scratchQuat.y, opts.scratchQuat.z, opts.scratchQuat.w]
}

function populateJointLimits(ctx: {
  readonly input: IkRigOverlaySyncInput
  readonly limitsGroup: THREE.Group
  readonly assets: IkOverlayAssets
  readonly reg: IkHandleSyncRegistry
}): void {
  if (!ctx.input.config.showJointLimits) return
  const { rigMeta, graph } = ctx.input
  if (!rigMeta || !graph) return
  for (const [boneName, limit] of Object.entries(rigMeta.jointLimits)) {
    const obj = findBoneObjByName(graph, boneName)
    if (!obj) continue
    const clamped = (ctx.input.clampedBones?.has(boneName) ?? false) || isBoneNearLimit(obj, limit)
    const lines = buildLimitConeObject({
      obj,
      limit,
      clamped,
      assets: ctx.assets,
      root: graph.root,
      poseEpoch: ctx.input.poseEpoch
    })
    ctx.limitsGroup.add(lines)
    ctx.reg.limits.push({ boneName, obj, limit, lines })
  }
}

function populateChainHandles(
  chain: RigIkChain,
  ctx: {
    readonly input: IkRigOverlaySyncInput
    readonly rigMeta: RigPhysicsMeta
    readonly graph: AssembledSceneGraph
    readonly effectorsGroup: THREE.Group
    readonly polesGroup: THREE.Group
    readonly assets: IkOverlayAssets
    readonly interactive: THREE.Mesh[]
    readonly scratchVec: THREE.Vector3
    readonly scratchQuat: THREE.Quaternion
    readonly reg: IkHandleSyncRegistry
  }
): void {
  const resolved = resolveEffectorWorldPos(ctx.graph, chain, ctx.scratchVec)
  if (!resolved) return
  const effGrp = buildEffectorHandle({
    chain,
    pos: resolved.effPos,
    isActive: ctx.input.activeHandleKey === `effector:${chain.id}`,
    isPinned: ctx.input.pinnedChainIds?.has(chain.id) ?? false,
    assets: ctx.assets,
    interactive: ctx.interactive
  })
  ctx.effectorsGroup.add(effGrp)
  ctx.reg.effectors.push({
    chain,
    grp: effGrp,
    core: effGrp.children[0] as THREE.Mesh,
    ring: effGrp.children[1] as THREE.Mesh,
    pinRing: (effGrp.children[2] as THREE.Mesh | undefined) ?? null
  })
  if (!ctx.input.config.showPoleVectors) return
  const poleGrp = buildPoleHandle({
    chain,
    midPos: resolved.midPos,
    chainLen: resolved.chainLen,
    refWorldQuat: resolveRefWorldQuat({
      doc: ctx.input.doc,
      rigMeta: ctx.rigMeta,
      graph: ctx.graph,
      chain,
      scratchQuat: ctx.scratchQuat
    }),
    isActive: ctx.input.activeHandleKey === `pole:${chain.id}`,
    assets: ctx.assets,
    interactive: ctx.interactive
  })
  ctx.polesGroup.add(poleGrp)
  ctx.reg.poles.push({
    chain,
    guide: poleGrp.children[0] as THREE.Line,
    diamond: poleGrp.children[1] as THREE.Mesh
  })
}

function populateIkOverlayGroups(ctx: {
  readonly input: IkRigOverlaySyncInput
  readonly effectorsGroup: THREE.Group
  readonly polesGroup: THREE.Group
  readonly limitsGroup: THREE.Group
  readonly assets: IkOverlayAssets
  readonly extraAssets: TorsoHeadAssets
  readonly interactive: THREE.Mesh[]
  readonly scratchVec: THREE.Vector3
  readonly scratchQuat: THREE.Quaternion
  readonly reg: IkHandleSyncRegistry
}): void {
  const { rigMeta, graph } = ctx.input
  if (!rigMeta || !graph) return
  for (const chain of rigMeta.ikChains) {
    populateChainHandles(chain, { ...ctx, rigMeta, graph })
  }
  populateCoreIkHandles({
    ...ctx,
    rigMeta,
    graph,
    activeKey: ctx.input.activeHandleKey ?? null
  })
  populateJointLimits(ctx)
}

function createMergedOverlayAssets() {
  const assets = createIkOverlayAssets()
  const extraAssets = createTorsoHeadOverlayAssets()
  for (const g of extraAssets.sharedGeos) assets.sharedGeos.add(g)
  for (const m of extraAssets.sharedMats) assets.sharedMats.add(m)
  return { assets, extraAssets }
}

function pickInteractiveHandle(opts: {
  readonly root: THREE.Group
  readonly polesGroup: THREE.Group
  readonly raycaster: THREE.Raycaster
  readonly interactive: THREE.Mesh[]
  readonly ray: THREE.Ray
}): IkRigHandleHit | null {
  if (!opts.root.visible || opts.interactive.length === 0) return null
  opts.root.updateMatrixWorld(true)
  opts.raycaster.ray.copy(opts.ray)
  let firstHit: IkRigHandleHit | null = null
  for (const h of opts.raycaster.intersectObjects(opts.interactive, false)) {
    const ikHit = h.object.userData?.ikHit as IkRigHandleHit | undefined
    if (!ikHit || (ikHit.kind === 'pole' && !opts.polesGroup.visible)) continue
    if (!firstHit) {
      if (ikHit.kind !== 'chest_aim' || !ikHit.twistMode) return ikHit
      firstHit = ikHit
    } else if (ikHit.kind === 'chest_move') {
      return ikHit
    }
  }
  return firstHit
}

function runOverlaySyncStep(ctx: {
  readonly input: IkRigOverlaySyncInput
  readonly root: THREE.Group
  readonly effectorsGroup: THREE.Group
  readonly polesGroup: THREE.Group
  readonly limitsGroup: THREE.Group
  readonly assets: IkOverlayAssets
  readonly extraAssets: TorsoHeadAssets
  readonly interactive: THREE.Mesh[]
  readonly scratchVec: THREE.Vector3
  readonly scratchQuat: THREE.Quaternion
  readonly reg: IkHandleSyncRegistry
  readonly state: { lastStructureSig: string; lastPoseSig: string }
  readonly clearAll: () => void
}): void {
  const { input, root, state } = ctx
  const visible = isOverlayVisible(input)
  root.visible = visible
  ctx.polesGroup.visible = input.config.showPoleVectors
  ctx.limitsGroup.visible = input.config.showJointLimits
  const structSig = buildStructureSig(input)
  const poseSig = buildPoseSig(input)
  if (!input.forceDirty && structSig === state.lastStructureSig) {
    if (!visible || poseSig === state.lastPoseSig) return
    state.lastPoseSig = poseSig
    if (input.rigMeta && input.graph) {
      syncIkOverlayPosesInPlace({
        reg: ctx.reg,
        doc: input.doc,
        rigMeta: input.rigMeta,
        graph: input.graph,
        activeKey: input.activeHandleKey ?? null,
        pinnedIds: input.pinnedChainIds,
        clampedBones: input.clampedBones,
        showPoles: input.config.showPoleVectors,
        showLimits: input.config.showJointLimits,
        assets: ctx.assets,
        extraAssets: ctx.extraAssets
      })
      root.updateMatrixWorld(true)
    }
    return
  }
  state.lastStructureSig = structSig
  state.lastPoseSig = poseSig
  ctx.clearAll()
  if (!visible) return
  populateIkOverlayGroups(ctx)
  root.updateMatrixWorld(true)
}

/** 创建 3D IK 装配叠加层控制器（含末端球环、极向量菱形线、限位锥与射线拾取）。 */
export function createIkRigOverlay(): IkRigOverlayController {
  const root = new THREE.Group()
  root.name = 'model_anim_ik_rig'
  root.visible = false
  const [effectorsGroup, polesGroup, limitsGroup] = [
    new THREE.Group(),
    new THREE.Group(),
    new THREE.Group()
  ]
  root.add(effectorsGroup, polesGroup, limitsGroup)
  const { assets, extraAssets } = createMergedOverlayAssets()
  const interactive: THREE.Mesh[] = []
  const [raycaster, scratchVec, scratchQuat] = [
    new THREE.Raycaster(),
    new THREE.Vector3(),
    new THREE.Quaternion()
  ]
  const reg = createIkHandleSyncRegistry()
  const state = { lastStructureSig: '', lastPoseSig: '' }
  const clearAll = (): void => {
    disposeIkGroupChildren(effectorsGroup, assets)
    disposeIkGroupChildren(polesGroup, assets)
    disposeIkGroupChildren(limitsGroup, assets)
    resetIkHandleSyncRegistry(reg)
    interactive.length = 0
  }
  return {
    root,
    sync: (input: IkRigOverlaySyncInput) =>
      runOverlaySyncStep({
        input,
        root,
        effectorsGroup,
        polesGroup,
        limitsGroup,
        assets,
        extraAssets,
        interactive,
        scratchVec,
        scratchQuat,
        reg,
        state,
        clearAll
      }),
    pickHandle: (ray: THREE.Ray) =>
      pickInteractiveHandle({ root, polesGroup, raycaster, interactive, ray }),
    dispose(): void {
      clearAll()
      for (const g of assets.sharedGeos) g.dispose()
      for (const m of assets.sharedMats) m.dispose()
    }
  }
}
