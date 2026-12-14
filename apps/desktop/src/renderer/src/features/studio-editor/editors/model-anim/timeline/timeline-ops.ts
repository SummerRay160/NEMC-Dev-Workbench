/** 动画时间轴纯操作函数：关键帧增删改、多轨行树构建、视口切片、框选命中与事件标记。 */
import type {
  AnimationClip,
  BoneChannel,
  BoneTrack,
  EffectChannel,
  EffectKeyframe,
  InterpolationMode,
  Keyframe,
  MolangScalar,
  MolangVec3,
  SceneDocument
} from '@workbench/mc-model-anim-engine'

export type TimelineWorkspaceMode = 'dopesheet' | 'graph' | 'combat' | 'tools' | 'controller'
type DopeSheetRowKind = 'summary' | 'bone' | 'channel'

export interface DopeSheetRow {
  readonly id: string
  readonly kind: DopeSheetRowKind
  readonly boneName: string
  readonly channel: BoneChannel
  readonly trackKey: string
  readonly expanded?: boolean
  readonly hasKeyframes?: boolean
  readonly keyframeCount?: number
}

export interface BuildDopeSheetRowsOptions {
  readonly includeSummary?: boolean
  readonly expandedBones?: ReadonlySet<string>
  readonly keyedOnly?: boolean
}

const CHANNEL_ORDER: readonly BoneChannel[] = ['rotation', 'position', 'scale']

export function createStarterClip(index: number): AnimationClip {
  const id = `animation.clip_${index}`
  return {
    id,
    name: id,
    loop: 'loop',
    override: false,
    length: 2,
    snapping: 24,
    tracks: [],
    effects: []
  }
}

export function upsertKeyframeOnClip(
  clip: AnimationClip,
  opts: { readonly boneName: string; readonly channel: BoneChannel; readonly keyframe: Keyframe }
): AnimationClip {
  const lower = opts.boneName.toLowerCase()
  const idx = clip.tracks.findIndex(
    (tr) => tr.boneName.toLowerCase() === lower && tr.channel === opts.channel
  )
  const tracks = [...clip.tracks]
  const cur = tracks[idx]
  if (idx < 0 || !cur) {
    tracks.push({ boneName: opts.boneName, channel: opts.channel, keyframes: [opts.keyframe] })
  } else {
    const kfs = [...cur.keyframes]
    let kfIdx = kfs.findIndex((k) => k.id === opts.keyframe.id)
    if (kfIdx < 0) {
      kfIdx = kfs.findIndex((k) => Math.abs(k.time - opts.keyframe.time) <= 1e-4)
    }
    if (kfIdx >= 0) kfs[kfIdx] = opts.keyframe
    else kfs.push(opts.keyframe)
    kfs.sort((a, b) => a.time - b.time)
    tracks[idx] = { ...cur, keyframes: kfs }
  }
  return { ...clip, tracks }
}

export function removeKeyframeFromClip(
  clip: AnimationClip,
  opts: { readonly boneName: string; readonly channel: BoneChannel; readonly keyframeId: string }
): AnimationClip {
  const lower = opts.boneName.toLowerCase()
  const tracks = clip.tracks
    .map((tr) =>
      tr.boneName.toLowerCase() === lower && tr.channel === opts.channel
        ? { ...tr, keyframes: tr.keyframes.filter((k) => k.id !== opts.keyframeId) }
        : tr
    )
    .filter((tr) => tr.keyframes.length > 0)
  return { ...clip, tracks }
}

/** 批量删除指定 ID 集合的关键帧并清理空轨道。 */
export function removeKeyframesByIds(
  clip: AnimationClip,
  keyframeIds: ReadonlySet<string>
): AnimationClip {
  if (keyframeIds.size === 0) return clip
  const tracks = clip.tracks
    .map((tr) => ({ ...tr, keyframes: tr.keyframes.filter((k) => !keyframeIds.has(k.id)) }))
    .filter((tr) => tr.keyframes.length > 0)
  return { ...clip, tracks }
}

function parseScalarInput(raw: string): MolangScalar {
  const trimmed = raw.trim()
  if (trimmed === '') return 0
  const n = Number(trimmed)
  return Number.isFinite(n) ? n : trimmed
}

export function formatScalarInput(val: MolangScalar | undefined): string {
  return val === undefined ? '0' : String(val)
}

export function patchKeyframeAxis(
  kf: Keyframe,
  opts: { readonly side: 'pre' | 'post'; readonly axis: 0 | 1 | 2; readonly raw: string }
): Keyframe {
  const dp = kf.dataPoints[0] ?? { pre: [0, 0, 0] as MolangVec3 }
  const curVec: MolangVec3 = opts.side === 'post' ? (dp.post ?? dp.pre) : dp.pre
  const nextVec: [MolangScalar, MolangScalar, MolangScalar] = [curVec[0], curVec[1], curVec[2]]
  nextVec[opts.axis] = parseScalarInput(opts.raw)
  const nextDp = opts.side === 'post' ? { ...dp, post: nextVec } : { ...dp, pre: nextVec }
  return { ...kf, dataPoints: [nextDp] }
}

export function makeDefaultKeyframe(time: number, channel: BoneChannel): Keyframe {
  const val: MolangVec3 = channel === 'scale' ? [1, 1, 1] : [0, 0, 0]
  return {
    id: `kf_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    time: Number(time.toFixed(3)),
    interpolation: 'linear',
    uniform: false,
    dataPoints: [{ pre: val }]
  }
}

export function updateKeyframeInterpolation(
  kf: Keyframe,
  interpolation: InterpolationMode
): Keyframe {
  return { ...kf, interpolation }
}

function addDocBoneRows(
  doc: SceneDocument,
  addRow: (boneName: string, channel: BoneChannel, count?: number) => void
): void {
  for (const node of Object.values(doc.nodes)) {
    if (node.kind !== 'group') continue
    for (const ch of CHANNEL_ORDER) addRow(node.name, ch)
  }
}

function buildFlatRows(
  doc: SceneDocument | null,
  clip: AnimationClip | null
): readonly DopeSheetRow[] {
  const rows: DopeSheetRow[] = []
  const seen = new Set<string>()
  const addRow = (boneName: string, channel: BoneChannel, count = 0): void => {
    const trackKey = `${boneName.toLowerCase()}::${channel}`
    if (seen.has(trackKey)) return
    seen.add(trackKey)
    rows.push({
      id: `${boneName}:${channel}`,
      kind: 'channel',
      boneName,
      channel,
      trackKey,
      hasKeyframes: count > 0,
      keyframeCount: count
    })
  }
  for (const tr of clip?.tracks ?? []) addRow(tr.boneName, tr.channel, tr.keyframes.length)
  if (doc) addDocBoneRows(doc, addRow)
  return rows
}

function collectBoneStats(doc: SceneDocument | null, clip: AnimationClip | null) {
  const bones: string[] = []
  const boneSet = new Set<string>()
  const counts = new Map<string, number>()
  const trackCounts = new Map<string, number>()
  const addBone = (name: string): void => {
    const lower = name.toLowerCase()
    if (boneSet.has(lower)) return
    boneSet.add(lower)
    bones.push(name)
  }
  let totalKfs = 0
  for (const tr of clip?.tracks ?? []) {
    addBone(tr.boneName)
    const lower = tr.boneName.toLowerCase()
    counts.set(lower, (counts.get(lower) ?? 0) + tr.keyframes.length)
    trackCounts.set(`${lower}::${tr.channel}`, tr.keyframes.length)
    totalKfs += tr.keyframes.length
  }
  for (const node of Object.values(doc?.nodes ?? {})) {
    if (node.kind === 'group') addBone(node.name)
  }
  return { bones, counts, trackCounts, totalKfs }
}

/** 根据模型骨骼树与当前动画轨道构建确定性多轨摄影表行列表（支持汇总行与骨骼折叠组）。 */
export function buildDopeSheetRows(
  doc: SceneDocument | null,
  clip: AnimationClip | null,
  opts?: BuildDopeSheetRowsOptions
): readonly DopeSheetRow[] {
  if (!opts) return buildFlatRows(doc, clip)
  const { bones, counts, trackCounts, totalKfs } = collectBoneStats(doc, clip)
  const rows: DopeSheetRow[] = []
  if (opts.includeSummary) {
    rows.push({
      id: '__summary__',
      kind: 'summary',
      boneName: '__summary__',
      channel: 'rotation',
      trackKey: '__summary__',
      hasKeyframes: totalKfs > 0,
      keyframeCount: totalKfs
    })
  }
  for (const boneName of bones) {
    const lower = boneName.toLowerCase()
    const boneCount = counts.get(lower) ?? 0
    if (opts.keyedOnly && boneCount === 0) continue
    const expanded = Boolean(opts.expandedBones?.has(lower))
    rows.push({
      id: `bone:${boneName}`,
      kind: 'bone',
      boneName,
      channel: 'rotation',
      trackKey: `bone::${lower}`,
      expanded,
      hasKeyframes: boneCount > 0,
      keyframeCount: boneCount
    })
    if (!expanded) continue
    for (const ch of CHANNEL_ORDER) {
      const trackKey = `${lower}::${ch}`
      const c = trackCounts.get(trackKey) ?? 0
      rows.push({
        id: `${boneName}:${ch}`,
        kind: 'channel',
        boneName,
        channel: ch,
        trackKey,
        hasKeyframes: c > 0,
        keyframeCount: c
      })
    }
  }
  return rows
}

/** 计算当前垂直滚动视口覆盖的摄影表可见行切片 [firstRow, lastRow]。 */
export function computeVisibleRowRange(opts: {
  readonly scrollTop: number
  readonly viewportHeight: number
  readonly rowHeight: number
  readonly totalRows: number
}): { readonly firstRow: number; readonly lastRow: number } {
  if (opts.totalRows <= 0 || opts.viewportHeight <= 0 || opts.rowHeight <= 0) {
    return { firstRow: 0, lastRow: -1 }
  }
  const firstRow = Math.max(0, Math.floor(opts.scrollTop / opts.rowHeight))
  const lastRow = Math.min(
    opts.totalRows - 1,
    Math.ceil((opts.scrollTop + opts.viewportHeight) / opts.rowHeight)
  )
  return { firstRow, lastRow }
}

/** 二分查找有序关键帧数组中第一个 time >= targetTime 的下标。 */
export function lowerBoundKeyframeTime(keyframes: readonly Keyframe[], targetTime: number): number {
  let lo = 0
  let hi = keyframes.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    const kf = keyframes[mid]
    if (kf && kf.time < targetTime) lo = mid + 1
    else hi = mid
  }
  return lo
}

function collectTrackMarqueeHits(
  track: BoneTrack,
  bounds: { readonly minTime: number; readonly maxTime: number },
  hits: Set<string>
): void {
  let i = lowerBoundKeyframeTime(track.keyframes, bounds.minTime)
  while (i < track.keyframes.length) {
    const kf = track.keyframes[i]
    if (!kf || kf.time > bounds.maxTime) break
    hits.add(kf.id)
    i++
  }
}

/** 计算矩形框选命中的关键帧 ID 集合。 */
export function hitTestDopeSheetMarquee(opts: {
  readonly rows: readonly DopeSheetRow[]
  readonly clip: AnimationClip | null
  readonly minRow: number
  readonly maxRow: number
  readonly minTime: number
  readonly maxTime: number
}): Set<string> {
  const hits = new Set<string>()
  if (!opts.clip || opts.rows.length === 0) return hits
  const trackMap = new Map<string, BoneTrack>()
  for (const tr of opts.clip.tracks) {
    trackMap.set(`${tr.boneName.toLowerCase()}::${tr.channel}`, tr)
  }
  const loRow = Math.max(0, opts.minRow)
  const hiRow = Math.min(opts.rows.length - 1, opts.maxRow)
  for (let r = loRow; r <= hiRow; r++) {
    const row = opts.rows[r]
    if (!row) continue
    const tracks =
      row.kind === 'summary'
        ? opts.clip.tracks
        : row.kind === 'bone'
          ? opts.clip.tracks.filter(
              (tr) => tr.boneName.toLowerCase() === row.boneName.toLowerCase()
            )
          : [trackMap.get(row.trackKey)].filter((t): t is BoneTrack => Boolean(t))
    for (const track of tracks) {
      collectTrackMarqueeHits(track, { minTime: opts.minTime, maxTime: opts.maxTime }, hits)
    }
  }
  return hits
}

/** 向动画片段的指定事件通道追加或更新一条特效关键帧。 */
export function upsertEffectMarker(
  clip: AnimationClip,
  channel: EffectChannel,
  marker: EffectKeyframe
): AnimationClip {
  const existing = clip.effects.find((ef) => ef.channel === channel)
  const effects = existing
    ? clip.effects.map((ef) => {
        if (ef.channel !== channel) return ef
        const kfs = ef.keyframes.filter((k) => k.id !== marker.id)
        kfs.push(marker)
        kfs.sort((a, b) => a.time - b.time)
        return { ...ef, keyframes: kfs }
      })
    : [...clip.effects, { channel, keyframes: [marker] }]
  return { ...clip, effects }
}

/** 从动画片段的指定事件通道删除一条特效关键帧。 */
export function removeEffectMarker(
  clip: AnimationClip,
  channel: EffectChannel,
  markerId: string
): AnimationClip {
  const effects = clip.effects
    .map((ef) =>
      ef.channel === channel
        ? { ...ef, keyframes: ef.keyframes.filter((k) => k.id !== markerId) }
        : ef
    )
    .filter((ef) => ef.keyframes.length > 0)
  return { ...clip, effects }
}
