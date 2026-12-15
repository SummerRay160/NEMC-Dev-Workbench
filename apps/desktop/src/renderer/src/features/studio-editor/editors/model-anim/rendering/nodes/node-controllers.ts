/** 场景图控制器装配器：构建 Group/Cube/全部节点层并统一管理姿态复位、绑定与资源释放。 */
import type { SingleSegmentBendConfig } from '@workbench/mc-model-anim-engine'
import * as THREE from 'three'
import type { ViewportMode } from '../types'
import { createViewportMaterialFactory, type ViewportMaterialFactory } from '../shaders'
import {
  buildCubeBufferGeometry,
  buildCubeSurfaceWireframe,
  updateCubeHighlightAttribute
} from './cube-geometry'
import { buildDqsSceneController, type DqsSceneController } from './dqs-mesh-controller'
import {
  buildBoundingBoxController,
  buildLocatorController,
  buildNullObjectController,
  buildTextureMeshController
} from './helper-node-controllers'
import {
  buildArmatureController,
  buildMeshController,
  type ArmatureBuildResult,
  type MeshBuildResult
} from './mesh-armature-controller'
import {
  createNodeTexturedMaterial,
  resolveCubeNodeMaterials,
  toThreeSide,
  type MaterialResolveContext
} from './node-material-resolver'
import type {
  CubeFaceDir,
  CubeNode,
  RenderProfileHints,
  SceneDocumentLike,
  SceneNode,
  Vec3
} from './node-types'
import {
  applyOriginRotation,
  buildGroupObject,
  computeCubeRescaleVec,
  disposeObjectSubtree,
  expandSelectedNodeIds
} from './pose-binding'
import {
  buildUvSizeByTextureId,
  findResolvedTextureMeta,
  resolveCubeFlipbookMap,
  resolveMappedTextureAsset,
  resolveTextureFlipbookFrame
} from './texture-resolver'

export {
  alignAttachedBoneToTarget,
  resetAndApplyGroupPose,
  resolveBedrockBindingTarget
} from './pose-binding'

export interface SceneBuildOptions {
  readonly profile: RenderProfileHints
  readonly viewportMode: ViewportMode
  readonly texturesById?: ReadonlyMap<string, THREE.Texture>
  readonly pixelDataByTextureId?: ReadonlyMap<
    string,
    { readonly width: number; readonly height: number; readonly rgba: Uint8Array }
  >
  readonly showSurfaceWireframe?: boolean
  readonly useCentroid?: boolean
  readonly shade?: boolean
  readonly flipbookTime?: number
  readonly sourceDoc?: SceneDocumentLike | null
  readonly bendConfig?: SingleSegmentBendConfig
}

export interface AssembledSceneGraph {
  readonly root: THREE.Group
  readonly nodeObjects: ReadonlyMap<string, THREE.Object3D>
  readonly cubeGeometries: ReadonlyMap<string, THREE.BufferGeometry>
  readonly meshBuilds: ReadonlyMap<string, MeshBuildResult>
  readonly armatures: ReadonlyMap<string, ArmatureBuildResult>
  readonly materialFactory: ViewportMaterialFactory
  readonly dqsController?: DqsSceneController | null
  syncDocReference(nextDoc: SceneDocumentLike): void
  rebuildCubeNode(
    cube: CubeNode,
    parentCtx: { readonly parentOrigin: Vec3; readonly groupInflate: number }
  ): THREE.Mesh
  applySelectionHighlight(
    selectedNodeIds: readonly string[],
    selectedFaceDir: CubeFaceDir | null
  ): void
  dispose(): void
}

interface InternalBuildState {
  doc: SceneDocumentLike
  readonly options: SceneBuildOptions
  readonly materialFactory: ViewportMaterialFactory
  readonly materialCtx: MaterialResolveContext
  uvSizeByTextureId: Readonly<Record<string, readonly [number, number]>>
  readonly nodeObjects: Map<string, THREE.Object3D>
  readonly cubeGeometries: Map<string, THREE.BufferGeometry>
  readonly meshBuilds: Map<string, MeshBuildResult>
  readonly armatures: Map<string, ArmatureBuildResult>
}

function buildCubeMeshObject(
  node: CubeNode,
  parentCtx: { readonly parentOrigin: Vec3; readonly groupInflate: number },
  state: InternalBuildState
): THREE.Mesh {
  const { defaultInfo, byTextureId } = resolveCubeFlipbookMap(
    node,
    state.doc,
    state.options.flipbookTime ?? 0
  )
  const { geometry, groups } = buildCubeBufferGeometry(node, {
    profile: state.options.profile,
    textureWidth: state.doc.textureWidth,
    textureHeight: state.doc.textureHeight,
    uvSizeByTextureId: state.uvSizeByTextureId,
    viewMode: state.options.viewportMode,
    boxUvFloatSize: state.options.profile.boxUvFloatSize,
    flipbookFrameCount: defaultInfo.frameCount,
    flipbookFrameIndex: defaultInfo.frameIdx,
    flipbookByTextureId: byTextureId,
    groupInflate: parentCtx.groupInflate
  })
  const mesh = new THREE.Mesh(geometry, resolveCubeNodeMaterials(node, groups, state.materialCtx))
  mesh.name = node.name
  applyOriginRotation(
    mesh,
    { origin: node.origin, parentOrigin: parentCtx.parentOrigin },
    { rotation: node.rotation, order: state.options.profile.eulerOrder }
  )
  const res = computeCubeRescaleVec(node, state.options.profile.rotateCubes)
  mesh.scale.set(res[0], res[1], res[2])
  mesh.visible = node.visible ?? true
  mesh.userData = { nodeId: node.id, nodeKind: 'cube', locked: node.locked ?? false }
  if (state.options.showSurfaceWireframe) {
    mesh.add(
      buildCubeSurfaceWireframe(node, parentCtx.groupInflate, state.materialCtx.materialFactory)
    )
  }
  state.cubeGeometries.set(node.id, geometry)
  return mesh
}

function buildMeshOrArmature(
  node: SceneNode,
  parentOrigin: Vec3,
  state: InternalBuildState
): THREE.Object3D | null {
  if (node.kind === 'mesh') {
    const matFn = (textureId: string | null) =>
      createNodeTexturedMaterial(state.materialCtx, { textureId, colorIndex: node.colorIndex ?? 0 })
    const res = buildMeshController(node, matFn, {
      texSize: [state.doc.textureWidth, state.doc.textureHeight],
      parentOrigin,
      eulerOrder: state.options.profile.eulerOrder
    })
    state.meshBuilds.set(node.id, res)
    return res.mesh
  }
  if (node.kind === 'armature') {
    const arm = buildArmatureController(node, state.doc, state.options.profile.eulerOrder)
    state.armatures.set(node.id, arm)
    return arm.root
  }
  return null
}

function buildTextureMeshLeaf(
  node: Extract<SceneNode, { readonly kind: 'texture_mesh' }>,
  parentOrigin: Vec3,
  state: InternalBuildState
): THREE.Object3D {
  const texMeta = findResolvedTextureMeta(node.textureId, state.doc)
  const fb = resolveTextureFlipbookFrame(state.doc, node.textureId, state.options.flipbookTime ?? 0)
  const mat = createNodeTexturedMaterial(state.materialCtx, {
    textureId: node.textureId,
    colorIndex: 0,
    defaultSide: texMeta?.renderSides ? toThreeSide(texMeta.renderSides) : THREE.DoubleSide
  })
  return buildTextureMeshController({
    node,
    parentOrigin,
    profile: state.options.profile,
    material: mat,
    uvWidth: texMeta?.uvWidth ?? state.doc.textureWidth,
    uvHeight: texMeta?.uvHeight ?? state.doc.textureHeight,
    frameIndex: fb.frameIdx,
    frameCount: fb.frameCount,
    pixelData:
      resolveMappedTextureAsset(node.textureId, state.doc, state.options.pixelDataByTextureId) ??
      undefined
  })
}

function buildLeafNodeObject(
  node: SceneNode,
  parentCtx: { readonly parentOrigin: Vec3; readonly groupInflate: number },
  state: InternalBuildState
): THREE.Object3D | null {
  if (node.kind === 'cube') return buildCubeMeshObject(node, parentCtx, state)
  if (node.kind === 'locator')
    return buildLocatorController(node, parentCtx.parentOrigin, state.options.profile)
  if (node.kind === 'null_object') return buildNullObjectController(node, parentCtx.parentOrigin)
  if (node.kind === 'bounding_box') return buildBoundingBoxController(node, parentCtx.parentOrigin)
  if (node.kind === 'texture_mesh') return buildTextureMeshLeaf(node, parentCtx.parentOrigin, state)
  return buildMeshOrArmature(node, parentCtx.parentOrigin, state)
}

function attachNodeRecursive(
  node: SceneNode,
  parentCtx: {
    readonly parentObj: THREE.Object3D
    readonly parentOrigin: Vec3
    readonly groupInflate: number
  },
  state: InternalBuildState
): void {
  if (node.kind !== 'group') {
    const leaf = buildLeafNodeObject(node, parentCtx, state)
    if (!leaf) return
    parentCtx.parentObj.add(leaf)
    state.nodeObjects.set(node.id, leaf)
    return
  }
  const groupObj = buildGroupObject(node, parentCtx.parentOrigin, state.options.profile)
  const directCubeInflate = node.inflate ?? 0
  for (const childId of node.children) {
    const child = state.doc.nodes[childId]
    if (!child) continue
    attachNodeRecursive(
      child,
      {
        parentObj: groupObj,
        parentOrigin: node.origin,
        groupInflate: child.kind === 'cube' ? directCubeInflate : 0
      },
      state
    )
  }
  parentCtx.parentObj.add(groupObj)
  state.nodeObjects.set(node.id, groupObj)
}

function rebuildCubeInGraph(
  root: THREE.Group,
  state: InternalBuildState,
  opts: {
    readonly cube: CubeNode
    readonly parentCtx: { readonly parentOrigin: Vec3; readonly groupInflate: number }
  }
): THREE.Mesh {
  const { cube, parentCtx } = opts
  const prevObj = state.nodeObjects.get(cube.id)
  const fallbackParent = cube.parentId ? state.nodeObjects.get(cube.parentId) : undefined
  const parent = prevObj?.parent ?? fallbackParent ?? root
  if (prevObj) {
    prevObj.removeFromParent()
    disposeObjectSubtree(prevObj, state.materialFactory)
  }
  const nextMesh = buildCubeMeshObject(cube, parentCtx, state)
  parent.add(nextMesh)
  state.nodeObjects.set(cube.id, nextMesh)
  return nextMesh
}

function createSceneGraphHandle(
  root: THREE.Group,
  state: InternalBuildState,
  dqsController: DqsSceneController | null
): AssembledSceneGraph {
  return {
    root,
    nodeObjects: state.nodeObjects,
    cubeGeometries: state.cubeGeometries,
    meshBuilds: state.meshBuilds,
    armatures: state.armatures,
    materialFactory: state.materialFactory,
    dqsController,
    syncDocReference(nextDoc): void {
      state.doc = nextDoc
      state.materialCtx.doc = nextDoc
      state.uvSizeByTextureId = buildUvSizeByTextureId(nextDoc)
    },
    rebuildCubeNode: (cube, parentCtx) => rebuildCubeInGraph(root, state, { cube, parentCtx }),
    applySelectionHighlight(selectedNodeIds, selectedFaceDir): void {
      const expanded = expandSelectedNodeIds(selectedNodeIds, state.doc)
      const directSet = new Set(selectedNodeIds)
      for (const [id, geo] of state.cubeGeometries.entries()) {
        const isSel = expanded.has(id)
        const faceDir = directSet.has(id) ? selectedFaceDir : null
        updateCubeHighlightAttribute(geo, isSel, isSel ? faceDir : null)
      }
      dqsController?.applySelectionHighlight({
        expandedIds: expanded,
        directIds: directSet,
        selectedFaceDir
      })
    },
    dispose(): void {
      dqsController?.dispose()
      root.removeFromParent()
      disposeObjectSubtree(root, state.materialFactory)
      state.materialFactory.dispose()
      state.nodeObjects.clear()
      state.cubeGeometries.clear()
      state.meshBuilds.clear()
      state.armatures.clear()
    }
  }
}

/** 将 SceneDocumentLike 装配为完整 Three.js 场景树控制器，支持选中高亮与统一销毁。 */
export function buildSceneGraphController(
  doc: SceneDocumentLike,
  options: SceneBuildOptions
): AssembledSceneGraph {
  const root = new THREE.Group()
  root.name = 'model_anim_scene_root'
  root.rotation.order = options.profile.eulerOrder
  const materialFactory = createViewportMaterialFactory()
  const state: InternalBuildState = {
    doc,
    options,
    materialFactory,
    materialCtx: {
      doc,
      profile: options.profile,
      viewportMode: options.viewportMode,
      texturesById: options.texturesById,
      materialFactory,
      useCentroid: options.useCentroid,
      shade: options.shade
    },
    uvSizeByTextureId: buildUvSizeByTextureId(doc),
    nodeObjects: new Map(),
    cubeGeometries: new Map(),
    meshBuilds: new Map(),
    armatures: new Map()
  }
  for (const rootId of doc.rootNodes) {
    const node = doc.nodes[rootId]
    if (node)
      attachNodeRecursive(
        node,
        { parentObj: root, parentOrigin: [0, 0, 0], groupInflate: 0 },
        state
      )
  }
  const dqsController = buildDqsSceneController({
    root,
    doc,
    sourceDoc: options.sourceDoc,
    bendConfig: options.bendConfig,
    profile: options.profile,
    materialCtx: state.materialCtx,
    uvSizeByTextureId: state.uvSizeByTextureId,
    nodeObjects: state.nodeObjects,
    flipbookTime: options.flipbookTime ?? 0
  })
  return createSceneGraphHandle(root, state, dqsController)
}
