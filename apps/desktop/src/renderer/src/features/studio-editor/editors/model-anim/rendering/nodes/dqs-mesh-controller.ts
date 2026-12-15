/** DQS 连续细分体素网格控制器：替代离散分段盒构建蒙皮几何、按需更新对偶四元数姿态与高光。 */
import {
  buildSubdividedLimbMesh,
  buildSubdividedTorsoMesh,
  type CubeFaceDir,
  type Mat4Tuple,
  type RigBoneRole,
  type RigPhysicsMeta,
  type SingleSegmentBendConfig,
  type SkinnedVoxelBuildOptions,
  type SkinnedVoxelMeshData,
  type VirtualTorsoExpansionMeta
} from '@workbench/mc-model-anim-engine'
import * as THREE from 'three'
import {
  resolveEffectiveDeformationMode,
  sanitizeDqsRingCount
} from '../../composables/rig/rig-sidecar-codec'
import {
  createDqsPoseUniformBlock,
  uploadDqsPoseBlockToMaterial,
  type DqsPoseUniformBlock
} from '../shaders'
import { resolveCubeNodeMaterials, type MaterialResolveContext } from './node-material-resolver'
import type { BoneGroupNode, CubeNode, RenderProfileHints, SceneDocumentLike } from './node-types'
import {
  buildDqsBufferGeometry,
  computeCoreRangeY,
  hideRigidSplitMeshes,
  syncDqsUniformBlocksForRoot,
  toSkinnedCubeInput,
  updateDqsGeometryHighlight
} from './dqs-pose-binding'
import { computeSourceBoneBindWorldMatrix } from './pose-binding'
import { resolveCubeFlipbookMap } from './texture-resolver'

export { syncDqsUniformBlocksForRoot }

type SceneDocWithMeta = SceneDocumentLike & {
  readonly virtualTorsoMeta?: VirtualTorsoExpansionMeta
  readonly rigMeta?: RigPhysicsMeta
}

export interface DqsMeshEntry {
  readonly sourceCubeId: string
  readonly mesh: THREE.Mesh
  readonly skinnedData: SkinnedVoxelMeshData
  readonly boneObjs: readonly (THREE.Object3D | null)[]
  readonly boneMatricesScratch: ArrayLike<number>[]
  readonly boundBoneIds: readonly string[]
  readonly uniformBlock: DqsPoseUniformBlock
  readonly cpuScratchPos: Float32Array
  readonly cpuScratchNorm: Float32Array
  cpuPickGeo: THREE.BufferGeometry | null
  lastSyncedPoseEpoch: number
}

export interface DqsSceneController {
  readonly entries: readonly DqsMeshEntry[]
  readonly entryByCubeId: ReadonlyMap<string, DqsMeshEntry>
  syncPoses(): void
  applySelectionHighlight(opts: {
    readonly expandedIds: ReadonlySet<string>
    readonly directIds: ReadonlySet<string>
    readonly selectedFaceDir: CubeFaceDir | null
  }): void
  dispose(): void
}

export interface DqsBuildContext {
  readonly root: THREE.Group
  readonly doc: SceneDocumentLike
  readonly sourceDoc: SceneDocumentLike | null | undefined
  readonly bendConfig: SingleSegmentBendConfig | undefined
  readonly profile: RenderProfileHints
  readonly materialCtx: MaterialResolveContext
  readonly uvSizeByTextureId: Readonly<Record<string, readonly [number, number]>>
  readonly nodeObjects: ReadonlyMap<string, THREE.Object3D>
  readonly flipbookTime: number
}

const IDENTITY_MAT4: Mat4Tuple = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
const LIMB_PAIR_SPECS: readonly (readonly [RigBoneRole, RigBoneRole, string])[] = [
  ['arm_r', 'forearm_r', 'rightForearm'],
  ['arm_l', 'forearm_l', 'leftForearm'],
  ['thigh_r', 'shin_r', 'rightShin'],
  ['thigh_l', 'shin_l', 'leftShin']
]

function findGroupByName(doc: SceneDocumentLike, name: string): BoneGroupNode | null {
  const lower = name.toLowerCase()
  for (const node of Object.values(doc.nodes)) {
    if (node.kind === 'group' && node.name.toLowerCase() === lower) return node
  }
  return null
}

function findGroupByRole(
  doc: SceneDocumentLike,
  roles: Readonly<Record<string, RigBoneRole>>,
  role: RigBoneRole
): BoneGroupNode | null {
  for (const [name, r] of Object.entries(roles)) {
    if (r === role) {
      const hit = findGroupByName(doc, name)
      if (hit) return hit
    }
  }
  return null
}

function findGroupObjByName(
  nodeObjects: ReadonlyMap<string, THREE.Object3D>,
  name: string
): THREE.Object3D | null {
  const lower = name.toLowerCase()
  for (const obj of nodeObjects.values()) {
    if (obj.userData?.nodeKind === 'group' && obj.name.toLowerCase() === lower) return obj
  }
  return null
}

function getTallCubes(doc: SceneDocumentLike, bone: BoneGroupNode): CubeNode[] {
  return bone.children
    .map((cid) => doc.nodes[cid])
    .filter((n): n is CubeNode => n?.kind === 'cube' && n.to[1] - n.from[1] > 0.5)
}

function createDqsMaterialContext(ctx: MaterialResolveContext): MaterialResolveContext {
  return {
    ...ctx,
    materialFactory: {
      ...ctx.materialFactory,
      createMaterial: (req) => ctx.materialFactory.createMaterial({ ...req, useDqsSkinning: true })
    }
  }
}

function buildVoxelBuildOptions(
  cube: CubeNode,
  ctx: DqsBuildContext,
  parent: { readonly bone: BoneGroupNode; readonly bindMat: Mat4Tuple }
): SkinnedVoxelBuildOptions {
  const { defaultInfo, byTextureId } = resolveCubeFlipbookMap(cube, ctx.doc, ctx.flipbookTime)
  return {
    profile: {
      boxUvFloatSize: ctx.profile.boxUvFloatSize ?? false,
      perTextureUvSize: ctx.profile.perTextureUvSize,
      eulerOrder: ctx.profile.eulerOrder
    },
    eulerOrder: ctx.profile.eulerOrder,
    textureWidth: ctx.doc.textureWidth,
    textureHeight: ctx.doc.textureHeight,
    uvSizeByTextureId: ctx.uvSizeByTextureId,
    boxUvFloatSize: ctx.profile.boxUvFloatSize,
    frameCount: defaultInfo.frameCount,
    frameIndex: defaultInfo.frameIdx,
    flipbookByTextureId: byTextureId,
    groupInflate: parent.bone.inflate ?? 0,
    parentOrigin: parent.bone.origin,
    parentBindWorldMatrix: parent.bindMat,
    rotateCubes: ctx.profile.rotateCubes,
    ringCountOverride: sanitizeDqsRingCount(ctx.bendConfig?.dqsRingCount)
  }
}

function attachDqsMeshRaycast(mesh: THREE.Mesh): void {
  mesh.raycast = function dqsMeshRaycast(
    raycaster: THREE.Raycaster,
    intersects: THREE.Intersection[]
  ): void {
    const pickGeo = this.userData?.dqsCpuPickGeo as THREE.BufferGeometry | undefined
    if (!pickGeo) {
      THREE.Mesh.prototype.raycast.call(this, raycaster, intersects)
      return
    }
    const gpuBindGeo = this.geometry
    this.geometry = pickGeo
    try {
      THREE.Mesh.prototype.raycast.call(this, raycaster, intersects)
    } finally {
      this.geometry = gpuBindGeo
    }
  }
}

function registerDqsEntry(
  ctx: DqsBuildContext,
  dqsMatCtx: MaterialResolveContext,
  opts: {
    readonly cube: CubeNode
    readonly skinned: SkinnedVoxelMeshData
    readonly boneObjs: readonly (THREE.Object3D | null)[]
  }
): DqsMeshEntry {
  const geo = buildDqsBufferGeometry(opts.skinned)
  const mesh = new THREE.Mesh(
    geo,
    resolveCubeNodeMaterials(opts.cube, opts.skinned.groups, dqsMatCtx)
  )
  const uniformBlock = createDqsPoseUniformBlock(true)
  mesh.name = opts.cube.name
  mesh.frustumCulled = false
  mesh.visible = opts.cube.visible ?? true
  mesh.onBeforeRender = (...args: Parameters<THREE.Mesh['onBeforeRender']>) =>
    uploadDqsPoseBlockToMaterial(args[4], uniformBlock)
  attachDqsMeshRaycast(mesh)
  mesh.userData = {
    nodeId: opts.cube.id,
    nodeKind: 'cube',
    locked: opts.cube.locked ?? false,
    isDqsMesh: true,
    dqsTargetId: opts.cube.id,
    lastSyncedPoseEpoch: -1
  }
  ctx.root.add(mesh)
  hideRigidSplitMeshes(ctx.nodeObjects, opts.cube.id, mesh)
  const boundBoneIds = opts.boneObjs
    .map((o) => o?.userData?.nodeId as string | undefined)
    .filter((id): id is string => Boolean(id))
  return {
    sourceCubeId: opts.cube.id,
    mesh,
    skinnedData: opts.skinned,
    boneObjs: opts.boneObjs,
    boneMatricesScratch: opts.boneObjs.map(() => IDENTITY_MAT4),
    boundBoneIds,
    uniformBlock,
    cpuScratchPos: new Float32Array(opts.skinned.positions.length),
    cpuScratchNorm: new Float32Array(opts.skinned.normals.length),
    cpuPickGeo: null,
    lastSyncedPoseEpoch: -1
  }
}

function appendTorsoDqsEntries(
  ctx: DqsBuildContext,
  dqsMatCtx: MaterialResolveContext,
  entries: DqsMeshEntry[]
): void {
  const torsoMeta = (ctx.doc as SceneDocWithMeta).virtualTorsoMeta
  if (!torsoMeta || !ctx.sourceDoc) return
  const bodyBone = findGroupByName(ctx.sourceDoc, torsoMeta.legacyBodyName)
  const tallCubes = bodyBone ? getTallCubes(ctx.sourceDoc, bodyBone) : []
  if (!bodyBone || tallCubes.length === 0) return
  const boneNames =
    torsoMeta.torsoSplitMode === 'three_seg'
      ? [torsoMeta.pelvisName, torsoMeta.waistName, torsoMeta.chestName]
      : [torsoMeta.waistName, torsoMeta.chestName]
  const rawBoneObjs = boneNames.map((n) => findGroupObjByName(ctx.nodeObjects, n))
  const boneObjs = rawBoneObjs.filter((o): o is THREE.Group => Boolean(o))
  if (boneObjs.length !== boneNames.length) return
  const bonePivotYs = boneObjs.map((o) => o.matrixWorld.elements[13] ?? 0)
  const boneBindWorldMatrices = boneObjs.map((o) => new Float32Array(o.matrixWorld.elements))
  const parentBindMat = computeSourceBoneBindWorldMatrix(
    ctx.sourceDoc,
    bodyBone,
    ctx.profile.eulerOrder
  )
  const coreRangeY = computeCoreRangeY(tallCubes, {
    parentBindMat,
    parentOrigin: bodyBone.origin,
    order: ctx.profile.eulerOrder
  })
  const ringCount = sanitizeDqsRingCount(ctx.bendConfig?.dqsRingCount)
  for (const cube of tallCubes) {
    const skinned = buildSubdividedTorsoMesh(
      toSkinnedCubeInput(cube),
      {
        boneNames,
        bonePivotYs,
        boneBindWorldMatrices,
        ringCount,
        isOuterLayer: cube.inflate >= 0.2,
        coreRangeY
      },
      buildVoxelBuildOptions(cube, ctx, { bone: bodyBone, bindMat: parentBindMat })
    )
    entries.push(registerDqsEntry(ctx, dqsMatCtx, { cube, skinned, boneObjs }))
  }
}

function resolveLimbBuildTarget(
  ctx: DqsBuildContext,
  spec: readonly [RigBoneRole, RigBoneRole, string]
) {
  if (!ctx.sourceDoc) return null
  const roles =
    (ctx.doc as SceneDocWithMeta).rigMeta?.boneRoles ??
    (ctx.sourceDoc as SceneDocWithMeta).rigMeta?.boneRoles ??
    {}
  const srcUpper = findGroupByRole(ctx.sourceDoc, roles, spec[0])
  if (!srcUpper) return null
  const tallCubes = getTallCubes(ctx.sourceDoc, srcUpper)
  const upperObj = findGroupObjByName(ctx.nodeObjects, srcUpper.name)
  const lowerName = findGroupByRole(ctx.doc, roles, spec[1])?.name ?? spec[2]
  const lowerObj = findGroupObjByName(ctx.nodeObjects, lowerName)
  if (tallCubes.length === 0 || !upperObj || !lowerObj) return null
  const parentBindMat = computeSourceBoneBindWorldMatrix(
    ctx.sourceDoc,
    srcUpper,
    ctx.profile.eulerOrder
  )
  const coreRangeY = computeCoreRangeY(tallCubes, {
    parentBindMat,
    parentOrigin: srcUpper.origin,
    order: ctx.profile.eulerOrder
  })
  return { srcUpper, tallCubes, upperObj, lowerObj, parentBindMat, coreRangeY }
}

function appendSingleLimbEntries(
  ctx: DqsBuildContext,
  dqsMatCtx: MaterialResolveContext,
  target: {
    readonly spec: readonly [RigBoneRole, RigBoneRole, string]
    readonly entries: DqsMeshEntry[]
  }
): void {
  const limb = resolveLimbBuildTarget(ctx, target.spec)
  if (!limb) return
  const { srcUpper, tallCubes, upperObj, lowerObj, parentBindMat, coreRangeY } = limb
  const boneObjs = [upperObj, lowerObj] as const
  const ringCount = sanitizeDqsRingCount(ctx.bendConfig?.dqsRingCount)
  const halfWin = Math.max(0.5, Math.min(2.0, (coreRangeY[1] - coreRangeY[0]) * 0.25))
  const bindMats = [
    new Float32Array(upperObj.matrixWorld.elements),
    new Float32Array(lowerObj.matrixWorld.elements)
  ] as const
  for (const cube of tallCubes) {
    const skinned = buildSubdividedLimbMesh(
      toSkinnedCubeInput(cube),
      {
        upperBoneName: upperObj.name,
        lowerBoneName: lowerObj.name,
        upperPivotY: upperObj.matrixWorld.elements[13] ?? 0,
        hingePivotY: lowerObj.matrixWorld.elements[13] ?? 0,
        blendHalfWindow: halfWin,
        ringCount,
        isOuterLayer: cube.inflate >= 0.2,
        coreRangeY,
        boneBindWorldMatrices: bindMats
      },
      buildVoxelBuildOptions(cube, ctx, { bone: srcUpper, bindMat: parentBindMat })
    )
    target.entries.push(registerDqsEntry(ctx, dqsMatCtx, { cube, skinned, boneObjs }))
  }
}

/** 在柔性 DQS 模式下构建躯干与四肢连续细分蒙皮网格并接管刚性切分盒渲染。 */
export function buildDqsSceneController(ctx: DqsBuildContext): DqsSceneController | null {
  if (!ctx.bendConfig?.enabled || !ctx.sourceDoc) return null
  if (resolveEffectiveDeformationMode(ctx.bendConfig) !== 'flexible_dqs') return null
  ctx.root.updateMatrixWorld(true)
  const dqsMatCtx = createDqsMaterialContext(ctx.materialCtx)
  const entries: DqsMeshEntry[] = []
  appendTorsoDqsEntries(ctx, dqsMatCtx, entries)
  for (const spec of LIMB_PAIR_SPECS) appendSingleLimbEntries(ctx, dqsMatCtx, { spec, entries })
  if (entries.length === 0) return null
  for (const e of entries) e.mesh.userData.dqsEntry = e
  const entryByCubeId = new Map(entries.map((e) => [e.sourceCubeId, e]))
  const invScratch = new THREE.Matrix4()
  const syncPoses = () => syncDqsUniformBlocksForRoot(ctx.root, entries, invScratch)
  syncPoses()
  ctx.root.userData.dqsEntries = entries
  return {
    entries,
    entryByCubeId,
    syncPoses,
    applySelectionHighlight({ expandedIds, directIds, selectedFaceDir }): void {
      for (const entry of entries) {
        const isSel =
          expandedIds.has(entry.sourceCubeId) ||
          entry.boundBoneIds.some((bid) => directIds.has(bid))
        const faceDir = directIds.has(entry.sourceCubeId) ? selectedFaceDir : null
        updateDqsGeometryHighlight(entry.mesh.geometry, entry.skinnedData, {
          isSel,
          selectedFaceDir: faceDir
        })
      }
    },
    dispose(): void {
      for (const e of entries) {
        e.mesh.onBeforeRender = () => undefined
        e.cpuPickGeo?.dispose()
        e.cpuPickGeo = null
        delete e.mesh.userData.dqsCpuPickGeo
      }
      entryByCubeId.clear()
    }
  }
}
