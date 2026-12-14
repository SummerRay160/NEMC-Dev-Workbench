/** 战斗动作帧窗口校验与跨平台导出（ModSDK Python / Java ARPG JSON）。 */
import { format } from '@workbench/shared/jsonc'
import type { CombatFrameKind, RigCombatFrame } from '../ir'

export type CombatExportTarget = 'modsdk_python' | 'java_arpg'

export interface CombatFrameValidationIssue {
  readonly frameId: string
  readonly code: 'negative_duration' | 'inverted_range' | 'empty_label' | 'overlap'
  readonly message: string
}

export interface ModSdkCombatFrameRow {
  readonly id: string
  readonly kind: CombatFrameKind
  readonly label: string
  readonly start_sec: number
  readonly end_sec: number
  readonly start_tick: number
  readonly end_tick: number
  readonly duration_ticks: number
}

export interface ModSdkCombatExportPayload {
  readonly schema_version: 1
  readonly clip_name: string
  readonly tick_rate: number
  readonly total_ticks: number
  readonly frames: readonly ModSdkCombatFrameRow[]
  readonly windows: Readonly<Record<CombatFrameKind, readonly ModSdkCombatFrameRow[]>>
}

export interface JavaArpgCombatFrameEntry {
  readonly id: string
  readonly kind: CombatFrameKind
  readonly label: string
  readonly startTick: number
  readonly endTick: number
  readonly startTimeSec: number
  readonly endTimeSec: number
}

export interface JavaArpgCombatExportPayload {
  readonly schemaVersion: 1
  readonly clipName: string
  readonly tickRate: number
  readonly totalTicks: number
  readonly frames: readonly JavaArpgCombatFrameEntry[]
}

const COMBAT_KINDS: readonly CombatFrameKind[] = [
  'windup',
  'active',
  'hitstop',
  'cancel',
  'recovery'
]

function collectFrameBasicIssues(
  frame: RigCombatFrame,
  issues: CombatFrameValidationIssue[]
): void {
  if (frame.label.trim().length === 0) {
    issues.push({ frameId: frame.id, code: 'empty_label', message: '动作帧标签不能为空' })
  }
  if (frame.startTime < 0 || frame.endTime < 0) {
    issues.push({
      frameId: frame.id,
      code: 'negative_duration',
      message: '动作帧起止时间不能为负数'
    })
  } else if (frame.endTime < frame.startTime) {
    issues.push({
      frameId: frame.id,
      code: 'inverted_range',
      message: '动作帧结束时间不能早于开始时间'
    })
  }
}

function collectOverlapIssues(
  frames: readonly RigCombatFrame[],
  issues: CombatFrameValidationIssue[]
): void {
  const byKind = new Map<CombatFrameKind, RigCombatFrame[]>()
  for (const frame of frames) {
    if (frame.startTime < 0 || frame.endTime < frame.startTime) continue
    const list = byKind.get(frame.kind) ?? []
    list.push(frame)
    byKind.set(frame.kind, list)
  }
  for (const list of byKind.values()) {
    list.sort((a, b) => a.startTime - b.startTime || a.endTime - b.endTime)
    for (let i = 1; i < list.length; i++) {
      const prev = list[i - 1]
      const cur = list[i]
      if (prev && cur && cur.startTime < prev.endTime - 1e-6) {
        issues.push({
          frameId: cur.id,
          code: 'overlap',
          message: `动作帧 ${cur.label} 与同类型区间 ${prev.label} 存在时间重叠`
        })
      }
    }
  }
}

/** 校验战斗帧窗口列表：检测空标签、负时长、反转区间与同类型区间重叠。 */
export function validateCombatFrames(
  frames: readonly RigCombatFrame[]
): readonly CombatFrameValidationIssue[] {
  const issues: CombatFrameValidationIssue[] = []
  for (const frame of frames) collectFrameBasicIssues(frame, issues)
  collectOverlapIssues(frames, issues)
  return issues
}

function toPythonLiteral(val: unknown, level: number): string {
  if (val === null || val === undefined) return 'None'
  if (typeof val === 'boolean') return val ? 'True' : 'False'
  if (typeof val === 'number') return Number.isFinite(val) ? String(val) : '0'
  if (typeof val === 'string') return JSON.stringify(val)
  const indent = '  '.repeat(level)
  const childIndent = '  '.repeat(level + 1)
  if (Array.isArray(val)) {
    if (val.length === 0) return '[]'
    const items = val.map((item) => `${childIndent}${toPythonLiteral(item, level + 1)}`)
    return `[\n${items.join(',\n')}\n${indent}]`
  }
  const entries = Object.entries(val as Record<string, unknown>)
  if (entries.length === 0) return '{}'
  const lines = entries.map(
    ([k, v]) => `${childIndent}${JSON.stringify(k)}: ${toPythonLiteral(v, level + 1)}`
  )
  return `{\n${lines.join(',\n')}\n${indent}}`
}

function roundSec(sec: number): number {
  return Number(sec.toFixed(6))
}

function buildModSdkPayload(opts: {
  readonly clipName: string
  readonly tickRate: number
  readonly totalTicks: number
  readonly sortedFrames: readonly RigCombatFrame[]
}): ModSdkCombatExportPayload {
  const rows: ModSdkCombatFrameRow[] = opts.sortedFrames.map((f) => {
    const startTick = Math.round(f.startTime * opts.tickRate)
    const endTick = Math.round(f.endTime * opts.tickRate)
    return {
      id: f.id,
      kind: f.kind,
      label: f.label.trim(),
      start_sec: roundSec(f.startTime),
      end_sec: roundSec(f.endTime),
      start_tick: startTick,
      end_tick: endTick,
      duration_ticks: Math.max(0, endTick - startTick)
    }
  })
  const windows: Record<CombatFrameKind, ModSdkCombatFrameRow[]> = {
    windup: [],
    active: [],
    hitstop: [],
    cancel: [],
    recovery: []
  }
  for (const kind of COMBAT_KINDS) windows[kind] = []
  for (const row of rows) windows[row.kind].push(row)
  return {
    schema_version: 1,
    clip_name: opts.clipName,
    tick_rate: opts.tickRate,
    total_ticks: opts.totalTicks,
    frames: rows,
    windows
  }
}

function buildJavaArpgPayload(opts: {
  readonly clipName: string
  readonly tickRate: number
  readonly totalTicks: number
  readonly sortedFrames: readonly RigCombatFrame[]
}): JavaArpgCombatExportPayload {
  return {
    schemaVersion: 1,
    clipName: opts.clipName,
    tickRate: opts.tickRate,
    totalTicks: opts.totalTicks,
    frames: opts.sortedFrames.map((f) => ({
      id: f.id,
      kind: f.kind,
      label: f.label.trim(),
      startTick: Math.round(f.startTime * opts.tickRate),
      endTick: Math.round(f.endTime * opts.tickRate),
      startTimeSec: roundSec(f.startTime),
      endTimeSec: roundSec(f.endTime)
    }))
  }
}

/** 生成 ModSDK Python 或 Java ARPG JSON 格式的结构化战斗帧导出文本与载荷。 */
export function buildCombatFrameExport(opts: {
  readonly clipName: string
  readonly clipLengthSec: number
  readonly frames: readonly RigCombatFrame[]
  readonly target: CombatExportTarget
  readonly tickRate?: number
}): {
  readonly text: string
  readonly format: 'python' | 'json'
  readonly payload: ModSdkCombatExportPayload | JavaArpgCombatExportPayload
  readonly issues: readonly CombatFrameValidationIssue[]
} {
  const tickRate = opts.tickRate && opts.tickRate > 0 ? opts.tickRate : 20
  const totalTicks = Math.max(0, Math.round(opts.clipLengthSec * tickRate))
  const issues = validateCombatFrames(opts.frames)
  const sortedFrames = [...opts.frames].sort(
    (a, b) => a.startTime - b.startTime || a.endTime - b.endTime
  )
  if (opts.target === 'modsdk_python') {
    const payload = buildModSdkPayload({
      clipName: opts.clipName,
      tickRate,
      totalTicks,
      sortedFrames
    })
    const text = `# -*- coding: utf-8 -*-\n\nCOMBAT_TIMELINE = ${toPythonLiteral(payload, 0)}\n`
    return { text, format: 'python', payload, issues }
  }
  const payload = buildJavaArpgPayload({
    clipName: opts.clipName,
    tickRate,
    totalTicks,
    sortedFrames
  })
  return { text: `${format(payload, '')}\n`, format: 'json', payload, issues }
}
