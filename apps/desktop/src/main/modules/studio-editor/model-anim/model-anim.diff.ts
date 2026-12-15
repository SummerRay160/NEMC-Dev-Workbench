/** 模型与动作草稿深度结构差异计算（覆盖关键帧数值、插值/贝塞尔手柄、剪辑时长、事件轨与 Sidecar）。 */
import {
  decodeBedrockAnimation,
  type AnimationClip,
  type BoneTrack,
  type EffectTrack,
  type Keyframe
} from '@workbench/mc-model-anim-engine'
import type {
  ModelAnimDraftDiffEntry,
  ModelAnimDraftSummary
} from '../../../../shared/dto/studio-editor'

interface DiffAccumulator {
  readonly diffs: ModelAnimDraftDiffEntry[]
  readonly affectedBones: Set<string>
  keyframeDelta: number
  trackDelta: number
}

function keyframeSig(kf: Keyframe): string {
  return JSON.stringify({
    t: Number(kf.time.toFixed(4)),
    i: kf.interpolation,
    u: kf.uniform,
    d: kf.dataPoints,
    lt: kf.bezierLeftTime,
    lv: kf.bezierLeftValue,
    rt: kf.bezierRightTime,
    rv: kf.bezierRightValue
  })
}

function pushKeyframeDiffs(opts: {
  readonly ch: string
  readonly lk: readonly Keyframe[]
  readonly dk: readonly Keyframe[]
  readonly details: string[]
}): void {
  const { ch, lk, dk, details } = opts
  for (let i = 0; i < lk.length; i++) {
    const a = lk[i]
    const b = dk[i]
    if (!a || !b || keyframeSig(a) === keyframeSig(b)) continue
    details.push(`${ch}@${b.time}s: modified (${b.interpolation})`)
    if (details.length >= 6) return
  }
}

function compareTrackPair(
  live: BoneTrack | undefined,
  draft: BoneTrack | undefined,
  details: string[]
): void {
  const ch = draft?.channel ?? live?.channel ?? 'rotation'
  const lk = live?.keyframes ?? []
  const dk = draft?.keyframes ?? []
  if (lk.length !== dk.length) {
    details.push(`${ch}: ${lk.length} -> ${dk.length} keyframes`)
    return
  }
  pushKeyframeDiffs({ ch, lk, dk, details })
}

function groupTracksByBone(clip: AnimationClip | undefined) {
  const map = new Map<string, { boneName: string; tracks: Map<string, BoneTrack> }>()
  for (const tr of clip?.tracks ?? []) {
    const key = tr.boneName.toLowerCase()
    const bucket = map.get(key) ?? { boneName: tr.boneName, tracks: new Map() }
    bucket.tracks.set(tr.channel, tr)
    map.set(key, bucket)
  }
  return map
}

function countBucketKeyframes(bucket?: { tracks: Map<string, BoneTrack> }): number {
  if (!bucket) return 0
  let total = 0
  for (const tr of bucket.tracks.values()) total += tr.keyframes.length
  return total
}

function collectBucketDetails(
  live: { boneName: string; tracks: Map<string, BoneTrack> } | undefined,
  draft: { boneName: string; tracks: Map<string, BoneTrack> } | undefined
): string[] {
  const details: string[] = []
  const channels = new Set<string>([
    ...(live?.tracks.keys() ?? []),
    ...(draft?.tracks.keys() ?? [])
  ])
  for (const ch of channels) {
    compareTrackPair(live?.tracks.get(ch), draft?.tracks.get(ch), details)
  }
  return details
}

function resolveDiffKind(liveCount: number, draftCount: number): 'added' | 'removed' | 'modified' {
  if (liveCount === 0) return 'added'
  return draftCount === 0 ? 'removed' : 'modified'
}

function diffBoneBucket(
  clipName: string,
  pair: {
    readonly live?: { boneName: string; tracks: Map<string, BoneTrack> }
    readonly draft?: { boneName: string; tracks: Map<string, BoneTrack> }
    readonly bothClipsPresent: boolean
  },
  out: DiffAccumulator
): void {
  const boneName = pair.draft?.boneName ?? pair.live?.boneName ?? 'unknown'
  const lc = countBucketKeyframes(pair.live)
  const dc = countBucketKeyframes(pair.draft)
  const details = collectBucketDetails(pair.live, pair.draft)
  if (lc === dc && details.length === 0 && pair.bothClipsPresent) return
  out.affectedBones.add(boneName)
  out.keyframeDelta += dc - lc
  out.diffs.push({
    clipName,
    boneName,
    kind: resolveDiffKind(lc, dc),
    liveKeyframes: lc,
    draftKeyframes: dc,
    details: details.length > 0 ? details : [`keyframes: ${lc} -> ${dc}`]
  })
}

function serializeEffects(effects: readonly EffectTrack[] | undefined): string {
  return JSON.stringify(
    (effects ?? []).map((e) => ({
      channel: e.channel,
      keyframes: e.keyframes.map((k) => ({
        t: Number(k.time.toFixed(4)),
        fx: k.effect,
        loc: k.locator,
        pre: k.preEffectScript
      }))
    }))
  )
}

function countEffects(effects: readonly EffectTrack[] | undefined): number {
  return (effects ?? []).reduce((s, e) => s + e.keyframes.length, 0)
}

function diffClipHeaderMeta(opts: {
  readonly clipName: string
  readonly live: AnimationClip
  readonly draft: AnimationClip
  readonly out: DiffAccumulator
}): void {
  const { clipName, live, draft, out } = opts
  const metaDetails: string[] = []
  if (Math.abs(live.length - draft.length) > 1e-4) {
    metaDetails.push(`length: ${live.length} -> ${draft.length}`)
  }
  if (live.loop !== draft.loop) {
    metaDetails.push(`loop: ${live.loop} -> ${draft.loop}`)
  }
  if (metaDetails.length === 0) return
  out.diffs.push({
    clipName,
    boneName: '(clip)',
    kind: 'modified',
    liveKeyframes: 0,
    draftKeyframes: 0,
    details: metaDetails
  })
}

function diffClipMetaAndEffects(
  clipName: string,
  pair: { readonly live?: AnimationClip; readonly draft?: AnimationClip },
  out: DiffAccumulator
): void {
  if (pair.live && pair.draft) {
    diffClipHeaderMeta({ clipName, live: pair.live, draft: pair.draft, out })
  }
  if (serializeEffects(pair.live?.effects) === serializeEffects(pair.draft?.effects)) return
  const lc = countEffects(pair.live?.effects)
  const dc = countEffects(pair.draft?.effects)
  out.diffs.push({
    clipName,
    boneName: '(effects)',
    kind: resolveDiffKind(lc, dc),
    liveKeyframes: lc,
    draftKeyframes: dc,
    details: [`effects: ${lc} -> ${dc}`]
  })
}

function diffSingleClip(
  clipName: string,
  pair: { readonly live?: AnimationClip; readonly draft?: AnimationClip },
  out: DiffAccumulator
): void {
  const liveBones = groupTracksByBone(pair.live)
  const draftBones = groupTracksByBone(pair.draft)
  const allKeys = new Set([...liveBones.keys(), ...draftBones.keys()])
  out.trackDelta += (pair.draft?.tracks.length ?? 0) - (pair.live?.tracks.length ?? 0)
  const bothClipsPresent = Boolean(pair.live && pair.draft)
  for (const key of allKeys) {
    diffBoneBucket(
      clipName,
      { live: liveBones.get(key), draft: draftBones.get(key), bothClipsPresent },
      out
    )
  }
  diffClipMetaAndEffects(clipName, pair, out)
}

function parseJsonObj(raw: string | null): Record<string, unknown> | null {
  if (!raw) return null
  try {
    const parsed: unknown = JSON.parse(raw)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null
  } catch {
    return null
  }
}

const SIDECAR_SECTIONS = [
  'rigMeta',
  'bendConfig',
  'stanceBasePose',
  'combatFramesByClip',
  'audioTrackByClip',
  'poseLibrary'
] as const

function diffSidecarKey(opts: {
  readonly key: string
  readonly baseObj: Record<string, unknown> | null
  readonly draftObj: Record<string, unknown> | null
  readonly out: DiffAccumulator
}): boolean {
  const { key, baseObj, draftObj, out } = opts
  const a = baseObj?.[key]
  const b = draftObj?.[key]
  if (JSON.stringify(a ?? null) === JSON.stringify(b ?? null)) return false
  out.diffs.push({
    clipName: '(rig)',
    boneName: key,
    kind: a === undefined ? 'added' : b === undefined ? 'removed' : 'modified',
    liveKeyframes: 0,
    draftKeyframes: 0,
    details: [`${key} updated`]
  })
  return true
}

function diffSidecarSections(
  baseSidecarJson: string | null,
  draftSidecarJson: string | null,
  out: DiffAccumulator
): void {
  if ((baseSidecarJson ?? null) === (draftSidecarJson ?? null)) return
  const baseObj = parseJsonObj(baseSidecarJson)
  const draftObj = parseJsonObj(draftSidecarJson)
  let pushed = 0
  for (const key of SIDECAR_SECTIONS) {
    if (diffSidecarKey({ key, baseObj, draftObj, out })) pushed += 1
  }
  if (pushed > 0) return
  out.diffs.push({
    clipName: '(rig)',
    boneName: 'sidecar',
    kind: 'modified',
    liveKeyframes: 0,
    draftKeyframes: 0,
    details: ['sidecar updated']
  })
}

/** 对比 Live 与 Draft 动画/Sidecar 内容，生成摘要与结构化差异清单。 */
export function computeModelAnimDraftDiff(opts: {
  readonly baseAnimText: string | null
  readonly draftAnimText: string | null
  readonly baseSidecarJson: string | null
  readonly draftSidecarJson: string | null
  readonly notes?: string
}): {
  readonly summary: ModelAnimDraftSummary
  readonly diffs: readonly ModelAnimDraftDiffEntry[]
} {
  const liveMap = new Map(
    opts.baseAnimText?.trim()
      ? decodeBedrockAnimation(opts.baseAnimText).animations.map((c) => [c.name, c])
      : []
  )
  const draftMap = new Map(
    opts.draftAnimText?.trim()
      ? decodeBedrockAnimation(opts.draftAnimText).animations.map((c) => [c.name, c])
      : []
  )
  const allClips = new Set([...liveMap.keys(), ...draftMap.keys()])
  const acc: DiffAccumulator = {
    diffs: [],
    affectedBones: new Set<string>(),
    keyframeDelta: 0,
    trackDelta: 0
  }
  const affectedClips: string[] = []
  for (const name of allClips) {
    const before = acc.diffs.length
    const [live, draft] = [liveMap.get(name), draftMap.get(name)]
    diffSingleClip(name, { live, draft }, acc)
    if (acc.diffs.length > before || !live || !draft) affectedClips.push(name)
  }
  diffSidecarSections(opts.baseSidecarJson, opts.draftSidecarJson, acc)
  return {
    diffs: acc.diffs,
    summary: {
      affectedClips,
      affectedBones: [...acc.affectedBones],
      keyframeDelta: acc.keyframeDelta,
      trackDelta: acc.trackDelta,
      hasSidecarChanges: (opts.baseSidecarJson ?? null) !== (opts.draftSidecarJson ?? null),
      ...(opts.notes ? { notes: opts.notes } : {})
    }
  }
}
