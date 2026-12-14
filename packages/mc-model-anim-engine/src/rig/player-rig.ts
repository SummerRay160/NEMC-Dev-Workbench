/** 洁净室程序化 6 骨标准 MC 玩家人偶与可渲染节点判定工具。 */
import {
  createEmptyCubeFaces,
  type BoneGroupNode,
  type CubeNode,
  type SceneDocument,
  type SceneNode,
  type SceneNodeId,
  type TextureResource,
  type Vec2,
  type Vec3
} from '../ir'

interface PlayerLimbSpec {
  readonly name: string
  readonly pivot: Vec3
  readonly from: Vec3
  readonly to: Vec3
  readonly uvOffset: Vec2
}

const VANILLA_SKIN_RESOURCE_BASE: Omit<TextureResource, 'name'> = {
  id: 'vanilla_player_skin',
  path: 'vanilla_player_skin',
  relativePath: 'vanilla_player_skin',
  width: 64,
  height: 64,
  uvWidth: 64,
  uvHeight: 64,
  wrapMode: 'clamp',
  renderSides: 'front',
  frameCount: 1,
  frameTime: 1
}

function buildLimbSpecs(variant: 'steve' | 'alex'): readonly PlayerLimbSpec[] {
  const isAlex = variant === 'alex'
  const armWidth = isAlex ? 3 : 4
  const armPivotY = isAlex ? 21.5 : 22
  return [
    {
      name: 'head',
      pivot: [0, 24, 0],
      from: [-4, 24, -4],
      to: [4, 32, 4],
      uvOffset: [0, 0]
    },
    {
      name: 'body',
      pivot: [0, 24, 0],
      from: [-4, 12, -2],
      to: [4, 24, 2],
      uvOffset: [16, 16]
    },
    {
      name: 'rightArm',
      pivot: [5, armPivotY, 0],
      from: [4, 12, -2],
      to: [4 + armWidth, 24, 2],
      uvOffset: [40, 16]
    },
    {
      name: 'leftArm',
      pivot: [-5, armPivotY, 0],
      from: [-4 - armWidth, 12, -2],
      to: [-4, 24, 2],
      uvOffset: [32, 48]
    },
    {
      name: 'rightLeg',
      pivot: [2, 12, 0],
      from: [0, 0, -2],
      to: [4, 12, 2],
      uvOffset: [0, 16]
    },
    {
      name: 'leftLeg',
      pivot: [-2, 12, 0],
      from: [-4, 0, -2],
      to: [0, 12, 2],
      uvOffset: [16, 48]
    }
  ]
}

function createBoneGroup(
  id: SceneNodeId,
  name: string,
  opts: {
    readonly parentId: SceneNodeId | null
    readonly origin: Vec3
    readonly children: readonly SceneNodeId[]
  }
): BoneGroupNode {
  return {
    kind: 'group',
    id,
    name,
    parentId: opts.parentId,
    origin: opts.origin,
    rotation: [0, 0, 0],
    mirrorUv: false,
    reset: false,
    colorIndex: 0,
    visible: true,
    locked: false,
    export: true,
    children: opts.children
  }
}

function createLimbCube(spec: PlayerLimbSpec, parentId: SceneNodeId): CubeNode {
  return {
    kind: 'cube',
    id: `cube:${spec.name}`,
    name: spec.name,
    parentId,
    from: spec.from,
    to: spec.to,
    origin: spec.pivot,
    rotation: [0, 0, 0],
    inflate: 0,
    stretch: [1, 1, 1],
    boxUv: true,
    uvOffset: spec.uvOffset,
    mirrorUv: false,
    faces: createEmptyCubeFaces(null, true),
    colorIndex: 0,
    visible: true,
    locked: false,
    export: true
  }
}

function appendHandheldAnchors(
  nodes: Record<SceneNodeId, SceneNode>,
  variant: 'steve' | 'alex'
): void {
  const handOffsetX = variant === 'alex' ? 5.5 : 6
  const specs: readonly { readonly name: string; readonly parent: string; readonly x: number }[] = [
    { name: 'rightItem', parent: 'rightArm', x: handOffsetX },
    { name: 'leftItem', parent: 'leftArm', x: -handOffsetX }
  ]
  for (const item of specs) {
    const parentId = `bone:${item.parent}`
    const itemId = `bone:${item.name}`
    nodes[itemId] = createBoneGroup(itemId, item.name, {
      parentId,
      origin: [item.x, 14, -2],
      children: []
    })
    const parentNode = nodes[parentId]
    if (parentNode && parentNode.kind === 'group') {
      nodes[parentId] = { ...parentNode, children: [...parentNode.children, itemId] }
    }
  }
}

/** 判定场景文档是否包含至少一个可渲染或可遍历的节点。 */
export function hasRenderableSceneNodes(doc: SceneDocument | null): boolean {
  return doc !== null && Object.keys(doc.nodes).length > 0
}

/** 构建洁净室标准 6 骨 MC 玩家模型（Steve / Alex），含左右手持附着骨骼与皮肤资源条目。 */
export function buildProceduralPlayerRigDocument(
  variant: 'steve' | 'alex' = 'steve'
): SceneDocument {
  const nodes: Record<SceneNodeId, SceneNode> = {}
  const rootNodes: SceneNodeId[] = []
  for (const spec of buildLimbSpecs(variant)) {
    const boneId = `bone:${spec.name}`
    const cube = createLimbCube(spec, boneId)
    nodes[cube.id] = cube
    nodes[boneId] = createBoneGroup(boneId, spec.name, {
      parentId: null,
      origin: spec.pivot,
      children: [cube.id]
    })
    rootNodes.push(boneId)
  }
  appendHandheldAnchors(nodes, variant)
  const identifier =
    variant === 'alex' ? 'geometry.humanoid.customSlim' : 'geometry.humanoid.custom'
  return {
    id: `procedural_player_${variant}`,
    formatId: 'bedrock_entity',
    name: identifier,
    modelIdentifier: identifier,
    textureWidth: 64,
    textureHeight: 64,
    visibleBox: [1, 2, 1],
    visibleBoxOffset: [0, 1, 0],
    ambientOcclusion: true,
    frontGuiLight: false,
    rootNodes,
    nodes,
    textures: [{ ...VANILLA_SKIN_RESOURCE_BASE, name: `${variant}.png` }],
    displaySlots: {},
    animations: [],
    controllers: []
  }
}
