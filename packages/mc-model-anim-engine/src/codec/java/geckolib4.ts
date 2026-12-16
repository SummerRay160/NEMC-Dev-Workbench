/** GeckoLib 4 .geo.json 与 .animation.json（含规范时间戳、easing 与 bezier 保留）编解码器。 */
import { asObject, format, parseJsonc, readNumber, readString } from '@workbench/shared/jsonc'
import {
  CUBE_FACE_DIRS,
  type AnimationClip,
  type BoneTrack,
  type Keyframe,
  type SceneDiagnostic
} from '../../ir'
import { decodeBedrockAnimation } from '../bedrock/bedrock-animation'
import { encodeBedrockAnimation } from '../bedrock/bedrock-animation-encode'
import { decodeBedrockGeo, encodeBedrockGeo } from '../bedrock/bedrock-geo'
import type {
  AnimationCodecDecodeResult,
  CodecDecodeOptions,
  CodecDecodeResult,
  CodecEncodeOptions,
  CodecEncodeResult
} from '../types'

function formatGeckoTimeKey(t: number): string {
  const s = String(Number(t.toFixed(4)))
  return s.includes('.') ? s : `${s}.0`
}

function findTimeEntry(
  rawCh: Readonly<Record<string, unknown>>,
  time: number
): Record<string, unknown> | null {
  const direct =
    asObject(rawCh[formatGeckoTimeKey(time)]) ?? asObject(rawCh[String(Number(time.toFixed(4)))])
  if (direct) return direct
  for (const [k, v] of Object.entries(rawCh)) {
    const num = Number(k)
    if (Number.isFinite(num) && Math.abs(num - time) < 1e-6) return asObject(v)
  }
  return null
}

export function decodeGeckoLib4Geo(
  text: string,
  options: CodecDecodeOptions = {}
): CodecDecodeResult {
  const decoded = decodeBedrockGeo(text, { ...options, formatId: 'geckolib4' })
  return {
    document: { ...decoded.document, formatId: 'geckolib4' },
    diagnostics: decoded.diagnostics
  }
}

function collectGeckoLibGeoWarnings(doc: CodecDecodeResult['document']): SceneDiagnostic[] {
  const diagnostics: SceneDiagnostic[] = []
  const hasUvRotation = Object.values(doc.nodes).some(
    (n) =>
      n.kind === 'cube' &&
      CUBE_FACE_DIRS.some((d) => n.faces[d].enabled !== false && n.faces[d].rotation !== 0)
  )
  if (hasUvRotation) {
    diagnostics.push({
      severity: 'warning',
      code: 'geckolib_uv_rotation_unsupported',
      message: '目标 GeckoLib4 格式不支持面内 UV 旋转，相关面旋转角已忽略。'
    })
  }
  if (Object.keys(doc.displaySlots).length > 0) {
    diagnostics.push({
      severity: 'warning',
      code: 'geckolib_display_slots_not_in_geo',
      message: 'GeckoLib4 .geo.json 不包含展示槽位配置，请随附物品显示文件。'
    })
  }
  return diagnostics
}

export function encodeGeckoLib4Geo(
  doc: CodecDecodeResult['document'],
  options: CodecEncodeOptions = {}
): CodecEncodeResult {
  const res = encodeBedrockGeo(doc, {
    ...options,
    formatVersion: options.formatVersion ?? '1.12.0'
  })
  return { text: res.text, diagnostics: [...res.diagnostics, ...collectGeckoLibGeoWarnings(doc)] }
}

/** 解析 GeckoLib 4 动画 JSON，并保留各关键帧的 easing / easingArgs 缓动参数。 */
export function decodeGeckoLib4Animation(text: string): AnimationCodecDecodeResult {
  const base = decodeBedrockAnimation(text)
  const root = asObject(parseJsonc(text))
  const animsObj = root ? asObject(root['animations']) : null
  if (!animsObj) return base
  const enriched: AnimationClip[] = base.animations.map((clip) => {
    const rawClip = asObject(animsObj[clip.name])
    const rawBones = rawClip ? asObject(rawClip['bones']) : null
    if (!rawBones) return clip
    const tracks: BoneTrack[] = clip.tracks.map((tr) => {
      const rawBone = asObject(rawBones[tr.boneName])
      const rawCh = rawBone ? asObject(rawBone[tr.channel]) : null
      if (!rawCh) return tr
      const keyframes: Keyframe[] = tr.keyframes.map((kf) => {
        const entry = findTimeEntry(rawCh, kf.time)
        if (!entry || typeof entry['easing'] !== 'string') return kf
        const args = Array.isArray(entry['easingArgs'])
          ? entry['easingArgs'].map((n) => readNumber(n) ?? 0)
          : undefined
        return {
          ...kf,
          easing: readString(entry['easing']),
          ...(args ? { easingArgs: args } : {})
        }
      })
      return { ...tr, keyframes }
    })
    return { ...clip, tracks }
  })
  return { animations: enriched, diagnostics: base.diagnostics }
}

function normalizeChannelTimeKeys(
  chObj: Readonly<Record<string, unknown>>
): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(chObj)) {
    const num = Number(k)
    const canonKey = Number.isFinite(num) ? formatGeckoTimeKey(num) : k
    out[canonKey] = v
  }
  return out
}

function patchChannelEasing(
  chObj: Readonly<Record<string, unknown>>,
  keyframes: readonly Keyframe[]
): Record<string, unknown> {
  const patchedCh = normalizeChannelTimeKeys(chObj)
  for (const kf of keyframes) {
    if (!kf.easing) continue
    const key = formatGeckoTimeKey(kf.time)
    const curVal = patchedCh[key]
    const objVal = asObject(curVal)
    const extra = { easing: kf.easing, ...(kf.easingArgs ? { easingArgs: kf.easingArgs } : {}) }
    patchedCh[key] = objVal ? { ...objVal, ...extra } : { vector: curVal, ...extra }
  }
  return patchedCh
}

function patchClipBonesEasing(
  rawClip: Readonly<Record<string, unknown>>,
  tracks: readonly BoneTrack[]
): Record<string, unknown> {
  const rawBones = { ...(asObject(rawClip['bones']) ?? {}) }
  for (const tr of tracks) {
    const boneObj = { ...(asObject(rawBones[tr.boneName]) ?? {}) }
    const rawCh = boneObj[tr.channel]
    if (rawCh === undefined) continue
    const chObj =
      asObject(rawCh) ?? (tr.keyframes.some((k) => Boolean(k.easing)) ? { '0.0': rawCh } : null)
    if (!chObj) continue
    boneObj[tr.channel] = patchChannelEasing(chObj, tr.keyframes)
    rawBones[tr.boneName] = boneObj
  }
  return { ...rawClip, bones: rawBones }
}

/** 导出 GeckoLib 4 动画 JSON（规范化时间戳键并写入 easing / bezier 字段）。 */
export function encodeGeckoLib4Animation(
  clips: readonly AnimationClip[],
  options: CodecEncodeOptions = {}
): CodecEncodeResult {
  const base = encodeBedrockAnimation(clips, { ...options, preserveJsonc: false })
  const parsed = asObject(parseJsonc(base.text))
  const animsObj = parsed ? asObject(parsed['animations']) : null
  if (!parsed || !animsObj) return base
  const nextAnims: Record<string, unknown> = { ...animsObj }
  for (const clip of clips) {
    const rawClip = asObject(nextAnims[clip.name])
    if (rawClip) nextAnims[clip.name] = patchClipBonesEasing(rawClip, clip.tracks)
  }
  return {
    text: `${format({ format_version: '1.8.0', animations: nextAnims }, '')}\n`,
    diagnostics: base.diagnostics
  }
}
