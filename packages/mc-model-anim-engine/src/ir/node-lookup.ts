/** 场景节点与映射表的大小写无关查找辅助函数，供动作求值、IK、物理与渲染桥接共用。 */
import type { BoneGroupNode } from './nodes'
import type { SceneDocument } from './snapshot'

/** 按名称大小写无关查找场景中的骨骼分组节点（优先精确匹配）。 */
export function findBoneNode(doc: SceneDocument, boneName: string): BoneGroupNode | null {
  if (!boneName) return null
  let fallback: BoneGroupNode | null = null
  const lower = boneName.toLowerCase()
  for (const node of Object.values(doc.nodes)) {
    if (node.kind !== 'group') continue
    if (node.name === boneName) return node
    if (!fallback && node.name.toLowerCase() === lower) fallback = node
  }
  return fallback
}

/** 在只读 Map 中按字符串键大小写无关查找条目（优先精确命中）。 */
export function lookupCaseInsensitive<T>(
  map: ReadonlyMap<string, T> | undefined,
  key: string
): T | undefined {
  if (!map || !key) return undefined
  const exact = map.get(key)
  if (exact !== undefined) return exact
  const lower = key.toLowerCase()
  for (const [k, v] of map.entries()) {
    if (k.toLowerCase() === lower) return v
  }
  return undefined
}
