/** 场景节点大纲树操作纯函数：展开折叠过滤、多选范围、锁定/显隐切换、复制与递归删除。 */
import {
  createEmptyCubeFaces,
  supportsNodeKind,
  type BoneGroupNode,
  type BoundingBoxNode,
  type CubeNode,
  type LocatorNode,
  type ModelFormatProfile,
  type NullObjectNode,
  type SceneDocument,
  type SceneNode,
  type SceneNodeBase,
  type SceneNodeKind
} from '@workbench/mc-model-anim-engine'

export interface FlatOutlinerItem {
  readonly id: string
  readonly name: string
  readonly kind: SceneNodeKind
  readonly depth: number
  readonly visible: boolean
  readonly locked: boolean
  readonly hasChildren: boolean
  readonly parentId: string | null
  readonly isVirtual?: boolean
}

const VIRTUAL_BEND_DISPLAY_NAMES = new Set(
  'rightforearm leftforearm rightshin leftshin rightelbow leftelbow rightknee leftknee pelvis waist chest waisthelper chesthelper'.split(
    ' '
  )
)

function hasBendExpansionNodes(doc: SceneDocument): boolean {
  if (doc.virtualTorsoMeta) return true
  return Object.values(doc.nodes).some(
    (n) => n.id.endsWith('__bend_lower') || n.id.endsWith('__bend_mid')
  )
}

export function isVirtualOutlinerNode(
  doc: SceneDocument,
  node: Pick<FlatOutlinerItem, 'id' | 'name' | 'kind'>
): boolean {
  if (node.id.endsWith('__bend_lower') || node.id.endsWith('__bend_mid')) return true
  if (node.kind !== 'group') return false
  return hasBendExpansionNodes(doc) && VIRTUAL_BEND_DISPLAY_NAMES.has(node.name.toLowerCase())
}

function isContainerNode(node: SceneNode): boolean {
  return node.kind === 'group' || node.kind === 'armature' || node.kind === 'armature_bone'
}

function walkNode(ctx: {
  readonly doc: SceneDocument
  readonly id: string
  readonly depth: number
  readonly expandedIds: ReadonlySet<string> | null
  readonly out: FlatOutlinerItem[]
}): void {
  const node = ctx.doc.nodes[ctx.id]
  if (!node) return
  const children = isContainerNode(node) ? (node as BoneGroupNode).children : []
  const hasChildren = children.length > 0
  ctx.out.push({
    id: node.id,
    name: node.name,
    kind: node.kind,
    depth: ctx.depth,
    visible: node.visible,
    locked: node.locked,
    hasChildren,
    parentId: node.parentId,
    ...(isVirtualOutlinerNode(ctx.doc, node) ? { isVirtual: true } : {})
  })
  if (hasChildren && (ctx.expandedIds === null || ctx.expandedIds.has(node.id))) {
    for (const cid of children) {
      walkNode({
        doc: ctx.doc,
        id: cid,
        depth: ctx.depth + 1,
        expandedIds: ctx.expandedIds,
        out: ctx.out
      })
    }
  }
}

export function flattenOutlinerTree(
  doc: SceneDocument | null,
  expandedIds: ReadonlySet<string> | null = null
): FlatOutlinerItem[] {
  if (!doc) return []
  const out: FlatOutlinerItem[] = []
  for (const rid of doc.rootNodes) walkNode({ doc, id: rid, depth: 0, expandedIds, out })
  return out
}

/** 按筛选关键字返回匹配节点及其祖先链（保持层级缩进可读）。 */
export function filterOutlinerTree(
  doc: SceneDocument | null,
  query: string,
  expandedIds: ReadonlySet<string> | null
): FlatOutlinerItem[] {
  const q = query.trim().toLowerCase()
  if (!q) return flattenOutlinerTree(doc, expandedIds)
  if (!doc) return []
  const full = flattenOutlinerTree(doc, null)
  const keepIds = new Set<string>()
  for (const item of full) {
    if (!item.name.toLowerCase().includes(q)) continue
    let curId: string | null = item.id
    while (curId && !keepIds.has(curId)) {
      keepIds.add(curId)
      curId = doc.nodes[curId]?.parentId ?? null
    }
  }
  return full.filter((item) => keepIds.has(item.id))
}

export function collectContainerIds(doc: SceneDocument | null): string[] {
  if (!doc) return []
  return Object.values(doc.nodes)
    .filter((n) => isContainerNode(n))
    .map((n) => n.id)
}

export function collectAncestorIds(
  doc: SceneDocument | null,
  nodeIds: readonly string[]
): string[] {
  if (!doc) return []
  const ancestors = new Set<string>()
  for (const id of nodeIds) {
    let cur = doc.nodes[id]?.parentId ?? null
    while (cur && !ancestors.has(cur)) {
      ancestors.add(cur)
      cur = doc.nodes[cur]?.parentId ?? null
    }
  }
  return [...ancestors]
}

/** 计算 Shift 范围选择区间，返回可见扁平列表中的连续节点 ID。 */
export function resolveRangeSelection(
  items: readonly FlatOutlinerItem[],
  anchorId: string | null,
  targetId: string
): string[] {
  const targetIdx = items.findIndex((x) => x.id === targetId)
  if (targetIdx < 0) return []
  const anchorIdx = anchorId ? items.findIndex((x) => x.id === anchorId) : targetIdx
  if (anchorIdx < 0) return [targetId]
  const lo = Math.min(anchorIdx, targetIdx)
  const hi = Math.max(anchorIdx, targetIdx)
  return items.slice(lo, hi + 1).map((x) => x.id)
}

function makeCubeNode(base: SceneNodeBase & { readonly colorIndex: number }): CubeNode {
  return {
    ...base,
    kind: 'cube',
    from: [-2, 0, -2],
    to: [2, 4, 2],
    origin: [0, 0, 0],
    rotation: [0, 0, 0],
    inflate: 0,
    stretch: [1, 1, 1],
    boxUv: true,
    uvOffset: [0, 0],
    mirrorUv: false,
    faces: createEmptyCubeFaces()
  }
}

function makeNewNode(
  kind: 'group' | 'cube' | 'locator' | 'null_object' | 'bounding_box',
  parentId: string | null,
  idx: number
): SceneNode {
  const base = {
    id: `${kind}_${Date.now()}_${idx}`,
    name: `${kind}_${idx}`,
    parentId,
    visible: true,
    locked: false,
    export: true,
    colorIndex: idx % 8
  }
  if (kind === 'group') {
    return {
      ...base,
      kind: 'group',
      origin: [0, 0, 0],
      rotation: [0, 0, 0],
      mirrorUv: false,
      reset: false,
      children: []
    } satisfies BoneGroupNode
  }
  if (kind === 'cube') return makeCubeNode(base)
  if (kind === 'locator') {
    return {
      ...base,
      kind: 'locator',
      position: [0, 8, 0],
      rotation: [0, 0, 0],
      ignoreInheritedScale: false
    } satisfies LocatorNode
  }
  if (kind === 'null_object') {
    return { ...base, kind: 'null_object', position: [0, 8, 0] } satisfies NullObjectNode
  }
  return {
    ...base,
    kind: 'bounding_box',
    from: [-4, 0, -4],
    to: [4, 16, 4]
  } satisfies BoundingBoxNode
}

export function addSceneNode(
  doc: SceneDocument,
  profile: ModelFormatProfile,
  opts: {
    readonly kind: 'group' | 'cube' | 'locator' | 'null_object' | 'bounding_box'
    readonly selectedId: string | null
  }
): { readonly doc: SceneDocument; readonly addedId: string } | null {
  if (!supportsNodeKind(profile, opts.kind)) return null
  const selNode = opts.selectedId ? doc.nodes[opts.selectedId] : null
  const parentGroupId = selNode ? (selNode.kind === 'group' ? selNode.id : selNode.parentId) : null
  const idx = Object.keys(doc.nodes).length + 1
  const created = makeNewNode(opts.kind, parentGroupId, idx)
  const nextNodes: Record<string, SceneNode> = { ...doc.nodes, [created.id]: created }
  let nextRoots = doc.rootNodes
  if (parentGroupId && nextNodes[parentGroupId]?.kind === 'group') {
    const parent = nextNodes[parentGroupId] as BoneGroupNode
    nextNodes[parentGroupId] = { ...parent, children: [...parent.children, created.id] }
  } else {
    nextRoots = [...doc.rootNodes, created.id]
  }
  return { doc: { ...doc, rootNodes: nextRoots, nodes: nextNodes }, addedId: created.id }
}

export function toggleSceneNodeVisible(doc: SceneDocument, id: string): SceneDocument {
  const node = doc.nodes[id]
  if (!node) return doc
  return { ...doc, nodes: { ...doc.nodes, [id]: { ...node, visible: !node.visible } } }
}

export function toggleSceneNodeLocked(doc: SceneDocument, id: string): SceneDocument {
  const node = doc.nodes[id]
  if (!node) return doc
  return { ...doc, nodes: { ...doc.nodes, [id]: { ...node, locked: !node.locked } } }
}

function batchSetNodeFlag(
  doc: SceneDocument,
  ids: readonly string[],
  patch: { readonly key: 'visible' | 'locked'; readonly value: boolean }
): SceneDocument {
  const nextNodes = { ...doc.nodes }
  let changed = false
  for (const id of ids) {
    const node = nextNodes[id]
    if (node && node[patch.key] !== patch.value) {
      nextNodes[id] = { ...node, [patch.key]: patch.value }
      changed = true
    }
  }
  return changed ? { ...doc, nodes: nextNodes } : doc
}

export function batchSetNodesVisible(
  doc: SceneDocument,
  ids: readonly string[],
  visible: boolean
): SceneDocument {
  return batchSetNodeFlag(doc, ids, { key: 'visible', value: visible })
}

export function batchSetNodesLocked(
  doc: SceneDocument,
  ids: readonly string[],
  locked: boolean
): SceneDocument {
  return batchSetNodeFlag(doc, ids, { key: 'locked', value: locked })
}

export function renameSceneNode(doc: SceneDocument, id: string, name: string): SceneDocument {
  const clean = name.trim()
  const node = doc.nodes[id]
  if (!node || !clean || node.name === clean) return doc
  return { ...doc, nodes: { ...doc.nodes, [id]: { ...node, name: clean } } }
}

function collectSubtreeIds(doc: SceneDocument, id: string, out: Set<string>): void {
  if (out.has(id)) return
  out.add(id)
  const node = doc.nodes[id]
  if (node && isContainerNode(node)) {
    for (const cid of (node as BoneGroupNode).children) collectSubtreeIds(doc, cid, out)
  }
}

export function deleteSceneNodes(doc: SceneDocument, ids: readonly string[]): SceneDocument {
  const removeIds = new Set<string>()
  for (const id of ids) {
    if (doc.nodes[id]) collectSubtreeIds(doc, id, removeIds)
  }
  if (removeIds.size === 0) return doc
  const nextNodes: Record<string, SceneNode> = {}
  for (const [k, v] of Object.entries(doc.nodes)) {
    if (removeIds.has(k)) continue
    nextNodes[k] = isContainerNode(v)
      ? {
          ...(v as BoneGroupNode),
          children: (v as BoneGroupNode).children.filter((cid) => !removeIds.has(cid))
        }
      : v
  }
  return {
    ...doc,
    rootNodes: doc.rootNodes.filter((rid) => !removeIds.has(rid)),
    nodes: nextNodes
  }
}

export function deleteSceneNode(doc: SceneDocument, id: string): SceneDocument {
  return deleteSceneNodes(doc, [id])
}

function makeUniqueNodeName(baseName: string, usedNames: Set<string>): string {
  const stem = `${baseName}_copy`
  if (!usedNames.has(stem)) {
    usedNames.add(stem)
    return stem
  }
  let idx = 2
  while (usedNames.has(`${stem}_${idx}`)) idx += 1
  const candidate = `${stem}_${idx}`
  usedNames.add(candidate)
  return candidate
}

function cloneNodeSubtree(ctx: {
  readonly doc: SceneDocument
  readonly sourceId: string
  readonly parentId: string | null
  readonly nextNodes: Record<string, SceneNode>
  readonly usedNames: Set<string>
  readonly seq: { value: number }
}): string | null {
  const src = ctx.doc.nodes[ctx.sourceId]
  if (!src) return null
  const newId = `${src.kind}_dup_${Date.now()}_${ctx.seq.value++}`
  const newName = makeUniqueNodeName(src.name, ctx.usedNames)
  const isContainer = isContainerNode(src)
  const childIds: string[] = []
  if (isContainer) {
    for (const cid of (src as BoneGroupNode).children) {
      const clonedChild = cloneNodeSubtree({ ...ctx, sourceId: cid, parentId: newId })
      if (clonedChild) childIds.push(clonedChild)
    }
  }
  ctx.nextNodes[newId] = {
    ...structuredClone(src),
    id: newId,
    name: newName,
    parentId: ctx.parentId,
    ...(isContainer ? { children: childIds } : {})
  } as SceneNode
  return newId
}

/** 复制选中的节点（含子树），生成唯一 ID 与不重复节点名称并挂载至原父级。 */
export function duplicateSceneNodes(
  doc: SceneDocument,
  ids: readonly string[]
): { readonly doc: SceneDocument; readonly duplicatedIds: readonly string[] } {
  if (ids.length === 0) return { doc, duplicatedIds: [] }
  const idSet = new Set(ids)
  const topIds = ids.filter((id) => {
    let p = doc.nodes[id]?.parentId ?? null
    while (p) {
      if (idSet.has(p)) return false
      p = doc.nodes[p]?.parentId ?? null
    }
    return Boolean(doc.nodes[id])
  })
  if (topIds.length === 0) return { doc, duplicatedIds: [] }
  const nextNodes: Record<string, SceneNode> = { ...doc.nodes }
  const nextRoots = [...doc.rootNodes]
  const usedNames = new Set(Object.values(doc.nodes).map((n) => n.name))
  const seq = { value: 1 }
  const duplicatedIds: string[] = []
  for (const id of topIds) {
    const src = doc.nodes[id]
    if (!src) continue
    const newId = cloneNodeSubtree({
      doc,
      sourceId: id,
      parentId: src.parentId,
      nextNodes,
      usedNames,
      seq
    })
    if (!newId) continue
    duplicatedIds.push(newId)
    const parent = src.parentId ? nextNodes[src.parentId] : undefined
    if (parent && isContainerNode(parent)) {
      const pNode = parent as BoneGroupNode
      nextNodes[pNode.id] = { ...pNode, children: [...pNode.children, newId] }
    } else {
      nextRoots.push(newId)
    }
  }
  return {
    doc: { ...doc, rootNodes: nextRoots, nodes: nextNodes },
    duplicatedIds
  }
}
