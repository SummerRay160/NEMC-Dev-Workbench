/** 时间轴战斗帧窗口、事件轨与剪辑元信息步骤处理器。 */
import { randomBytes } from 'node:crypto'
import {
  validateCombatFrames,
  type AnimationClip,
  type EffectKeyframe,
  type EffectTrack,
  type RigCombatFrame,
  type RigSidecarDocument
} from '@workbench/mc-model-anim-engine'
import { fail, ok, type Result } from '@workbench/shared'
import type { AnimEditTimelineStep } from '../../../../shared/dto/studio-editor'

export interface TimelineBatchState {
  clip: AnimationClip
  sidecar: RigSidecarDocument
}

const TIME_EPS = 1e-4

const EFFECT_CHANNEL_MAP: Record<
  NonNullable<AnimEditTimelineStep['effectKind']>,
  EffectTrack['channel']
> = {
  sound_effects: 'sound',
  particle_effects: 'particle',
  timeline_events: 'timeline'
}

const stepErr = (idx: number, msg: string): Result<never> =>
  fail('invalid', `第 ${idx + 1} 步无效，已整体回滚：${msg}`, {
    code: 'studio_anim_timeline_step_invalid'
  })

export function handleSetCombatWindow(
  state: TimelineBatchState,
  step: AnimEditTimelineStep,
  idx: number
): Result<void> {
  if (
    !step.combatKind ||
    step.startTimeSec === undefined ||
    step.endTimeSec === undefined ||
    !step.label
  ) {
    return stepErr(idx, 'set_combat_window 缺少 combatKind/startTimeSec/endTimeSec/label')
  }
  const existingMap = state.sidecar.combatFramesByClip ?? {}
  const list = [...(existingMap[state.clip.name] ?? [])]
  const id = step.combatId ?? `cf_${randomBytes(4).toString('hex')}`
  const frame: RigCombatFrame = {
    id,
    kind: step.combatKind,
    startTime: step.startTimeSec,
    endTime: step.endTimeSec,
    label: step.label
  }
  const fIdx = list.findIndex((f) => f.id === id)
  if (fIdx >= 0) list[fIdx] = frame
  else list.push(frame)
  const issues = validateCombatFrames(list)
  if (issues.length > 0) return stepErr(idx, issues[0]?.message ?? '战斗帧窗口校验失败')
  state.sidecar = {
    ...state.sidecar,
    combatFramesByClip: { ...existingMap, [state.clip.name]: list }
  }
  return ok(undefined)
}

export function handleDeleteCombatWindow(
  state: TimelineBatchState,
  step: AnimEditTimelineStep,
  idx: number
): Result<void> {
  if (!step.combatId) return stepErr(idx, 'delete_combat_window 缺少 combatId')
  const existingMap = state.sidecar.combatFramesByClip ?? {}
  const list = existingMap[state.clip.name] ?? []
  const nextList = list.filter((f) => f.id !== step.combatId)
  if (nextList.length === list.length) return stepErr(idx, `未找到战斗帧 ${step.combatId}`)
  state.sidecar = {
    ...state.sidecar,
    combatFramesByClip: { ...existingMap, [state.clip.name]: nextList }
  }
  return ok(undefined)
}

export function handleSetEffectEvent(
  state: TimelineBatchState,
  step: AnimEditTimelineStep,
  idx: number
): Result<void> {
  const timeSec = step.timeSec
  if (!step.effectKind || timeSec === undefined || !step.effectName) {
    return stepErr(idx, 'set_effect_event 缺少 effectKind/timeSec/effectName')
  }
  const channel = EFFECT_CHANNEL_MAP[step.effectKind]
  const tIdx = state.clip.effects.findIndex((e) => e.channel === channel)
  const kfs = [...((tIdx >= 0 ? state.clip.effects[tIdx]?.keyframes : undefined) ?? [])]
  const nextKf: EffectKeyframe = {
    id: `fx_${channel}_${randomBytes(3).toString('hex')}`,
    time: Number(timeSec.toFixed(4)),
    effect: step.effectName,
    ...(step.effectLocator ? { locator: step.effectLocator } : {}),
    ...(step.effectPreEffectScript ? { preEffectScript: step.effectPreEffectScript } : {})
  }
  const kIdx = kfs.findIndex((k) => Math.abs(k.time - timeSec) <= TIME_EPS)
  if (kIdx >= 0) kfs[kIdx] = nextKf
  else kfs.push(nextKf)
  kfs.sort((a, b) => a.time - b.time)
  const nextTrack: EffectTrack = { channel, keyframes: kfs }
  const effects =
    tIdx >= 0
      ? state.clip.effects.map((e, i) => (i === tIdx ? nextTrack : e))
      : [...state.clip.effects, nextTrack]
  state.clip = { ...state.clip, effects }
  return ok(undefined)
}

export function handleDeleteEffectEvent(
  state: TimelineBatchState,
  step: AnimEditTimelineStep,
  idx: number
): Result<void> {
  const timeSec = step.timeSec
  if (!step.effectKind || timeSec === undefined) {
    return stepErr(idx, 'delete_effect_event 缺少 effectKind/timeSec')
  }
  const channel = EFFECT_CHANNEL_MAP[step.effectKind]
  const tIdx = state.clip.effects.findIndex((e) => e.channel === channel)
  const existing = tIdx >= 0 ? state.clip.effects[tIdx] : undefined
  if (!existing) return stepErr(idx, `未找到事件轨道 ${step.effectKind}`)
  const kfs = existing.keyframes.filter((k) => Math.abs(k.time - timeSec) > TIME_EPS)
  if (kfs.length === existing.keyframes.length)
    return stepErr(idx, `在 ${step.timeSec}s 未找到事件`)
  const effects =
    kfs.length > 0
      ? state.clip.effects.map((e, i) => (i === tIdx ? { ...e, keyframes: kfs } : e))
      : state.clip.effects.filter((_, i) => i !== tIdx)
  state.clip = { ...state.clip, effects }
  return ok(undefined)
}

function mergeClipExtraFields(
  existing: Readonly<Record<string, unknown>> | undefined,
  patch: Readonly<Record<string, unknown>>
): Readonly<Record<string, unknown>> | undefined {
  const next: Record<string, unknown> = { ...(existing ?? {}) }
  for (const [k, v] of Object.entries(patch)) {
    if (v === null || v === undefined) delete next[k]
    else next[k] = v
  }
  return Object.keys(next).length > 0 ? next : undefined
}

function applyOptionalMetaString(
  current: string | undefined,
  patch: string | null | undefined
): string | undefined {
  if (patch === undefined) return current
  const trimmed = patch === null ? '' : patch.trim()
  return trimmed.length > 0 ? trimmed : undefined
}

const CLIP_META_STEP_KEYS: readonly (keyof AnimEditTimelineStep)[] = [
  'clipLengthSec',
  'loopMode',
  'overridePreviousAnimation',
  'animTimeUpdate',
  'blendWeight',
  'startDelay',
  'loopDelay',
  'extraFields'
]

function buildPatchedOptionalMeta(clip: AnimationClip, step: AnimEditTimelineStep) {
  const animTimeUpdate = applyOptionalMetaString(clip.animTimeUpdate, step.animTimeUpdate)
  const blendWeight = applyOptionalMetaString(clip.blendWeight, step.blendWeight)
  const startDelay = applyOptionalMetaString(clip.startDelay, step.startDelay)
  const loopDelay = applyOptionalMetaString(clip.loopDelay, step.loopDelay)
  const extraFields = step.extraFields
    ? mergeClipExtraFields(clip.extraFields, step.extraFields)
    : clip.extraFields
  return {
    ...(animTimeUpdate !== undefined ? { animTimeUpdate } : {}),
    ...(blendWeight !== undefined ? { blendWeight } : {}),
    ...(startDelay !== undefined ? { startDelay } : {}),
    ...(loopDelay !== undefined ? { loopDelay } : {}),
    ...(extraFields !== undefined ? { extraFields } : {})
  }
}

export function handleSetClipMeta(
  state: TimelineBatchState,
  step: AnimEditTimelineStep,
  idx: number
): Result<void> {
  if (!CLIP_META_STEP_KEYS.some((k) => step[k] !== undefined)) {
    return stepErr(
      idx,
      'set_clip_meta 至少需要提供一个元信息字段（clipLengthSec/loopMode/overridePreviousAnimation/animTimeUpdate/blendWeight/startDelay/loopDelay/extraFields）'
    )
  }
  const {
    animTimeUpdate: _a,
    blendWeight: _b,
    startDelay: _s,
    loopDelay: _l,
    extraFields: _e,
    ...baseClip
  } = state.clip
  state.clip = {
    ...baseClip,
    length: step.clipLengthSec ?? baseClip.length,
    loop: step.loopMode ?? baseClip.loop,
    override: step.overridePreviousAnimation ?? baseClip.override,
    ...buildPatchedOptionalMeta(state.clip, step)
  }
  return ok(undefined)
}
