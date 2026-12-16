/** 场景文档根节点、不可变快照与基于结构共享的增量差异比较。 */
import type { AnimationClip, AnimationController } from './animation'
import type { SceneNode, SceneNodeId } from './nodes'
import type { RigPhysicsMeta, TorsoSplitMode } from './rig'
import type {
  DisplaySlotId,
  DisplayTransform,
  JavaItemOverride,
  ModelFormatId,
  TextureResource,
  Vec3
} from './types'

export interface RawSceneSource {
  readonly text: string
  readonly formatId: ModelFormatId
}

export interface VirtualTorsoExpansionMeta {
  readonly legacyBodyName: string
  readonly pelvisName: string
  readonly waistName: string
  readonly chestName: string
  readonly torsoSplitMode?: TorsoSplitMode
  readonly reparentedFromRoot: readonly string[]
  readonly originalOrigins: Readonly<Record<string, Vec3>>
}

export interface SceneDocument {
  readonly id: string
  readonly formatId: ModelFormatId
  readonly name: string
  readonly modelIdentifier: string
  readonly parentModelId?: string
  readonly textureWidth: number
  readonly textureHeight: number
  readonly visibleBox: Vec3
  readonly visibleBoxOffset: Vec3
  readonly ambientOcclusion: boolean
  readonly frontGuiLight: boolean
  readonly overrides?: readonly JavaItemOverride[]
  readonly rootNodes: readonly SceneNodeId[]
  readonly nodes: Readonly<Record<SceneNodeId, SceneNode>>
  readonly textures: readonly TextureResource[]
  readonly displaySlots: Partial<Record<DisplaySlotId, DisplayTransform>>
  readonly animations: readonly AnimationClip[]
  readonly controllers: readonly AnimationController[]
  readonly rigMeta?: RigPhysicsMeta
  readonly rawSource?: RawSceneSource
  readonly virtualTorsoMeta?: VirtualTorsoExpansionMeta
}

export interface SceneSnapshot {
  readonly document: SceneDocument
  readonly nodeCount: number
  readonly animationCount: number
  readonly controllerCount: number
}

export interface SceneDiff {
  readonly metadataChanged: boolean
  readonly addedNodeIds: readonly SceneNodeId[]
  readonly removedNodeIds: readonly SceneNodeId[]
  readonly updatedNodeIds: readonly SceneNodeId[]
  readonly texturesChanged: boolean
  readonly displaySlotsChanged: boolean
  readonly animationsChanged: boolean
  readonly controllersChanged: boolean
  readonly rigMetaChanged: boolean
  readonly hasChanges: boolean
}

export function createEmptySceneDocument(
  options: {
    readonly id?: string
    readonly formatId?: ModelFormatId
    readonly name?: string
    readonly modelIdentifier?: string
    readonly textureWidth?: number
    readonly textureHeight?: number
  } = {}
): SceneDocument {
  return {
    id: options.id ?? 'scene-default',
    formatId: options.formatId ?? 'bedrock_entity',
    name: options.name ?? 'untitled',
    modelIdentifier: options.modelIdentifier ?? 'geometry.untitled',
    textureWidth: options.textureWidth ?? 64,
    textureHeight: options.textureHeight ?? 64,
    visibleBox: [1, 1, 1],
    visibleBoxOffset: [0, 0, 0],
    ambientOcclusion: true,
    frontGuiLight: false,
    rootNodes: [],
    nodes: {},
    textures: [],
    displaySlots: {},
    animations: [],
    controllers: []
  }
}

export function createSceneSnapshot(document: SceneDocument): SceneSnapshot {
  return {
    document,
    nodeCount: Object.keys(document.nodes).length,
    animationCount: document.animations.length,
    controllerCount: document.controllers.length
  }
}

function shallowRecordEqual<T>(
  a: Readonly<Record<string, T>>,
  b: Readonly<Record<string, T>>
): boolean {
  if (a === b) return true
  const keysA = Object.keys(a)
  const keysB = Object.keys(b)
  if (keysA.length !== keysB.length) return false
  for (const key of keysA) {
    if (a[key] !== b[key]) return false
  }
  return true
}

function arrayRefEqual<T>(a: readonly T[], b: readonly T[]): boolean {
  if (a === b) return true
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false
  }
  return true
}

function isBoundsEqual(prev: SceneDocument, next: SceneDocument): boolean {
  return (
    prev.textureWidth === next.textureWidth &&
    prev.textureHeight === next.textureHeight &&
    prev.ambientOcclusion === next.ambientOcclusion &&
    prev.frontGuiLight === next.frontGuiLight &&
    prev.overrides === next.overrides &&
    arrayRefEqual(prev.rootNodes, next.rootNodes) &&
    arrayRefEqual(prev.visibleBox, next.visibleBox) &&
    arrayRefEqual(prev.visibleBoxOffset, next.visibleBoxOffset)
  )
}

function isMetadataEqual(prev: SceneDocument, next: SceneDocument): boolean {
  return (
    prev.id === next.id &&
    prev.formatId === next.formatId &&
    prev.name === next.name &&
    prev.modelIdentifier === next.modelIdentifier &&
    prev.parentModelId === next.parentModelId &&
    isBoundsEqual(prev, next)
  )
}

function diffNodeRecords(
  prevNodes: Readonly<Record<SceneNodeId, SceneNode>>,
  nextNodes: Readonly<Record<SceneNodeId, SceneNode>>
): {
  readonly addedNodeIds: readonly SceneNodeId[]
  readonly removedNodeIds: readonly SceneNodeId[]
  readonly updatedNodeIds: readonly SceneNodeId[]
} {
  const addedNodeIds: SceneNodeId[] = []
  const removedNodeIds: SceneNodeId[] = []
  const updatedNodeIds: SceneNodeId[] = []
  for (const id of Object.keys(nextNodes)) {
    const prevNode = prevNodes[id]
    if (!prevNode) addedNodeIds.push(id)
    else if (prevNode !== nextNodes[id]) updatedNodeIds.push(id)
  }
  for (const id of Object.keys(prevNodes)) {
    if (!nextNodes[id]) removedNodeIds.push(id)
  }
  return { addedNodeIds, removedNodeIds, updatedNodeIds }
}

/** 比较两份场景文档的结构共享引用差异，用于撤销栈与增量渲染同步。 */
export function diffSceneDocuments(prev: SceneDocument, next: SceneDocument): SceneDiff {
  const { addedNodeIds, removedNodeIds, updatedNodeIds } = diffNodeRecords(prev.nodes, next.nodes)
  const metadataChanged = !isMetadataEqual(prev, next)
  const texturesChanged = !arrayRefEqual(prev.textures, next.textures)
  const displaySlotsChanged = !shallowRecordEqual(prev.displaySlots, next.displaySlots)
  const animationsChanged = !arrayRefEqual(prev.animations, next.animations)
  const controllersChanged = !arrayRefEqual(prev.controllers, next.controllers)
  const rigMetaChanged = prev.rigMeta !== next.rigMeta
  const flags = [
    metadataChanged,
    texturesChanged,
    displaySlotsChanged,
    animationsChanged,
    controllersChanged,
    rigMetaChanged
  ]
  const hasChanges =
    flags.some(Boolean) ||
    addedNodeIds.length > 0 ||
    removedNodeIds.length > 0 ||
    updatedNodeIds.length > 0
  return {
    metadataChanged,
    addedNodeIds,
    removedNodeIds,
    updatedNodeIds,
    texturesChanged,
    displaySlotsChanged,
    animationsChanged,
    controllersChanged,
    rigMetaChanged,
    hasChanges
  }
}
