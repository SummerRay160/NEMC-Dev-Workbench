/** 时间轴面板与效率工具栏辅助函数：骨骼选项收集、骨骼节点定位与区间增量坐标轴更新。 */
import type { AnimationClip, SceneDocument, Vec3 } from '@workbench/mc-model-anim-engine'

export const EFFICIENCY_RANGE_FIELDS = [
  { key: 'startTime' as const, ph: 'startSec' },
  { key: 'endTime' as const, ph: 'endSec' }
] as const

export const EFFICIENCY_DELTA_AXES = [
  { axis: 0 as const, ph: 'deltaX' },
  { axis: 1 as const, ph: 'deltaY' },
  { axis: 2 as const, ph: 'deltaZ' }
] as const

export function patchIntervalDeltaAxis(delta: Vec3, axis: 0 | 1 | 2, val: number | null): Vec3 {
  const next: [number, number, number] = [delta[0], delta[1], delta[2]]
  next[axis] = Number.isFinite(val) ? (val ?? 0) : 0
  return next as Vec3
}

export function collectSceneBoneOptions(
  doc: SceneDocument | null,
  clip: AnimationClip | null
): { readonly label: string; readonly value: string }[] {
  const names = new Set<string>()
  if (doc) {
    for (const node of Object.values(doc.nodes)) {
      if (node.kind === 'group') names.add(node.name)
    }
  }
  for (const tr of clip?.tracks ?? []) names.add(tr.boneName)
  return [...names].map((n) => ({ label: n, value: n }))
}

export function resolveSelectedBoneName(
  doc: SceneDocument | null,
  ids: readonly string[]
): string | null {
  if (!doc || ids.length === 0) return null
  for (const id of ids) {
    let cur = doc.nodes[id]
    while (cur) {
      if (cur.kind === 'group') return cur.name
      cur = cur.parentId ? doc.nodes[cur.parentId] : undefined
    }
  }
  return null
}

export function findBoneNodeId(doc: SceneDocument | null, boneName: string): string | null {
  if (!doc) return null
  const lower = boneName.toLowerCase()
  return (
    Object.values(doc.nodes).find((n) => n.kind === 'group' && n.name.toLowerCase() === lower)
      ?.id ?? null
  )
}
