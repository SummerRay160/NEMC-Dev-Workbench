/** FBIK 虚拟远端末端节点构建：确保无独立手/脚骨骼的双段四肢能解析解算肘/膝弯折。 */
import type { BoneGroupNode, CubeNode, RigIkChain, RigPhysicsMeta, SceneDocument } from '../ir'

const VIRTUAL_TIP_PREFIX = '__ik_tip_'

/** 生成指定 IK 链对应的虚拟末端骨骼名。 */
export const fbikTipNameOf = (chainId: string): string => `${VIRTUAL_TIP_PREFIX}${chainId}`

/** 判断骨骼名是否为 FBIK 求解器临时注入的虚拟远端节点。 */
export const isVirtualDistalTipName = (boneName: string): boolean =>
  boneName.startsWith(VIRTUAL_TIP_PREFIX)

/** 判断该 IK 链的效应器是否与末段关节重合，需要追加虚拟远端节点。 */
export function needsVirtualDistalTip(chain: RigIkChain): boolean {
  const last = chain.bones[chain.bones.length - 1]
  return Boolean(last && chain.effector.toLowerCase() === last.toLowerCase())
}

/** 按骨骼下挂方块的最底 Y 计算肢体远端偏移，用于定位手腕或脚踝虚拟末端。 */
export function computeBoneDistalOffsetY(doc: SceneDocument, node: BoneGroupNode): number {
  let minY = Infinity
  for (const cid of node.children) {
    const child = doc.nodes[cid] as CubeNode | undefined
    if (child?.kind === 'cube') minY = Math.min(minY, child.from[1], child.to[1])
  }
  return Number.isFinite(minY) && minY < node.origin[1] - 0.5 ? minY - node.origin[1] : -6
}

function findGroupNodeByName(doc: SceneDocument, boneName: string): BoneGroupNode | null {
  const lower = boneName.toLowerCase()
  for (const node of Object.values(doc.nodes)) {
    if (node.kind === 'group' && node.name.toLowerCase() === lower) return node
  }
  return null
}

/** 为末端效应器与末段骨骼重合的 IK 链注入虚拟远端骨骼，便于 2-Bone IK 解析全部关节。 */
export function augmentDocWithDistalTips(
  doc: SceneDocument,
  rigMeta: RigPhysicsMeta
): SceneDocument {
  let nodes: Record<string, SceneDocument['nodes'][string]> | null = null
  for (const chain of rigMeta.ikChains) {
    if (!needsVirtualDistalTip(chain)) continue
    const last = chain.bones[chain.bones.length - 1]
    const lastNode = last ? findGroupNodeByName(doc, last) : null
    if (!lastNode) continue
    nodes ??= { ...doc.nodes }
    const tipId = fbikTipNameOf(chain.id)
    if (nodes[tipId]) continue
    const dy = computeBoneDistalOffsetY(doc, lastNode)
    const curParent = nodes[lastNode.id] as BoneGroupNode
    nodes[tipId] = {
      kind: 'group',
      id: tipId,
      name: tipId,
      parentId: lastNode.id,
      origin: [lastNode.origin[0], lastNode.origin[1] + dy, lastNode.origin[2]],
      rotation: [0, 0, 0],
      mirrorUv: false,
      reset: false,
      colorIndex: 0,
      visible: true,
      locked: false,
      export: false,
      children: []
    }
    nodes[lastNode.id] = { ...curParent, children: [...curParent.children, tipId] }
  }
  return nodes ? { ...doc, nodes } : doc
}
