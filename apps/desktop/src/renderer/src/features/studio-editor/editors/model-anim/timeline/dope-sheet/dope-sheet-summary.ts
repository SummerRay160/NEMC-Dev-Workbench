/** 摄影表汇总行与骨骼折叠组聚合菱形索引及命中辅助。 */
import type { AnimationClip, BoneTrack } from '@workbench/mc-model-anim-engine'

export interface AggregatedDiamond {
  readonly time: number
  readonly keyframeIds: readonly string[]
}

export interface SummaryBucketIndex {
  readonly summary: readonly AggregatedDiamond[]
  readonly byBone: ReadonlyMap<string, readonly AggregatedDiamond[]>
  readonly trackMap: ReadonlyMap<string, BoneTrack>
}

function collectMapToSorted(timeMap: ReadonlyMap<number, string[]>): AggregatedDiamond[] {
  return [...timeMap.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([time, keyframeIds]) => ({ time, keyframeIds }))
}

function addToTimeBucket(map: Map<number, string[]>, time: number, kfId: string): void {
  const tKey = Number(time.toFixed(4))
  let arr = map.get(tKey)
  if (!arr) {
    arr = []
    map.set(tKey, arr)
  }
  arr.push(kfId)
}

const summaryIndexCache = new WeakMap<AnimationClip, SummaryBucketIndex>()

/** 为剪辑构建汇总行、按骨骼聚合行及单通道轨道映射索引（按不可变剪辑引用 WeakMap 缓存）。 */
export function buildSummaryBucketIndex(clip: AnimationClip | null): SummaryBucketIndex {
  if (!clip) return { summary: [], byBone: new Map(), trackMap: new Map() }
  const cached = summaryIndexCache.get(clip)
  if (cached) return cached
  const summaryMap = new Map<number, string[]>()
  const boneMaps = new Map<string, Map<number, string[]>>()
  const trackMap = new Map<string, BoneTrack>()
  for (const tr of clip.tracks) {
    const boneLower = tr.boneName.toLowerCase()
    trackMap.set(`${boneLower}::${tr.channel}`, tr)
    let bMap = boneMaps.get(boneLower)
    if (!bMap) {
      bMap = new Map<number, string[]>()
      boneMaps.set(boneLower, bMap)
    }
    for (const kf of tr.keyframes) {
      addToTimeBucket(summaryMap, kf.time, kf.id)
      addToTimeBucket(bMap, kf.time, kf.id)
    }
  }
  const byBone = new Map<string, readonly AggregatedDiamond[]>()
  for (const [boneLower, bMap] of boneMaps.entries()) {
    byBone.set(boneLower, collectMapToSorted(bMap))
  }
  const result: SummaryBucketIndex = { summary: collectMapToSorted(summaryMap), byBone, trackMap }
  summaryIndexCache.set(clip, result)
  return result
}

/** 二分查找聚合时间桶中第一个 time >= targetTime 的下标。 */
export function lowerBoundAggregatedTime(
  items: readonly AggregatedDiamond[],
  targetTime: number
): number {
  let lo = 0
  let hi = items.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    const item = items[mid]
    if (item && item.time < targetTime) lo = mid + 1
    else hi = mid
  }
  return lo
}
