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

export function handleSetClipMeta(
  state: TimelineBatchState,
  step: AnimEditTimelineStep,
  idx: number
): Result<void> {
  if (step.clipLengthSec === undefined && step.loopMode === undefined) {
    return stepErr(idx, 'set_clip_meta 至少需要提供 clipLengthSec 或 loopMode')
  }
  state.clip = {
    ...state.clip,
    ...(step.clipLengthSec !== undefined ? { length: step.clipLengthSec } : {}),
    ...(step.loopMode !== undefined ? { loop: step.loopMode } : {})
  }
  return ok(undefined)
}
