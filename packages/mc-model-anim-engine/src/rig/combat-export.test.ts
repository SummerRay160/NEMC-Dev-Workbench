import { describe, expect, it } from 'vitest'
import {
  buildCombatFrameExport,
  validateCombatFrames,
  type CombatExportTarget,
  type CombatFrameValidationIssue,
  type JavaArpgCombatExportPayload,
  type JavaArpgCombatFrameEntry,
  type ModSdkCombatExportPayload,
  type ModSdkCombatFrameRow,
  type RigCombatFrame
} from '../index'

const SAMPLE_FRAMES: readonly RigCombatFrame[] = [
  { id: 'f_windup', kind: 'windup', startTime: 0, endTime: 0.25, label: '起手蓄力' },
  { id: 'f_active', kind: 'active', startTime: 0.25, endTime: 0.5, label: '斩击"判定"\\帧' },
  { id: 'f_hitstop', kind: 'hitstop', startTime: 0.3, endTime: 0.4, label: '命中顿帧' },
  { id: 'f_cancel', kind: 'cancel', startTime: 0.45, endTime: 0.7, label: '可取消窗口' },
  { id: 'f_recovery', kind: 'recovery', startTime: 0.5, endTime: 0.85, label: '收招硬直' }
]

describe('combat-export', () => {
  it('validates empty labels, negative durations, inverted ranges, and same-kind overlaps', () => {
    const bad: readonly RigCombatFrame[] = [
      { id: 'a', kind: 'windup', startTime: -0.1, endTime: 0.2, label: '' },
      { id: 'b', kind: 'active', startTime: 0.4, endTime: 0.2, label: 'inverted' },
      { id: 'c1', kind: 'recovery', startTime: 0.5, endTime: 0.8, label: 'rec1' },
      { id: 'c2', kind: 'recovery', startTime: 0.7, endTime: 0.9, label: 'rec2' }
    ]
    const issues: readonly CombatFrameValidationIssue[] = validateCombatFrames(bad)
    const codes = issues.map((i) => i.code)
    expect(codes).toContain('empty_label')
    expect(codes).toContain('negative_duration')
    expect(codes).toContain('inverted_range')
    expect(codes).toContain('overlap')

    // Valid non-overlapping same-kind frames (cross-kind overlap like hitstop in active is allowed)
    expect(validateCombatFrames(SAMPLE_FRAMES)).toEqual([])
  })

  it('builds ModSDK Python timeline module with escaped strings and 5-state windows', () => {
    const target: CombatExportTarget = 'modsdk_python'
    const res = buildCombatFrameExport({
      clipName: 'slash_combo_1',
      clipLengthSec: 1.0,
      frames: SAMPLE_FRAMES,
      target,
      tickRate: 20
    })
    expect(res.format).toBe('python')
    expect(res.issues).toEqual([])
    expect(res.text.startsWith('# -*- coding: utf-8 -*-')).toBe(true)
    expect(res.text).toContain('COMBAT_TIMELINE = {')
    expect(res.text).toContain('"slash_combo_1"')
    expect(res.text).toContain('\\"判定\\"\\\\帧')

    const payload = res.payload as ModSdkCombatExportPayload
    expect(payload.schema_version).toBe(1)
    expect(payload.tick_rate).toBe(20)
    expect(payload.total_ticks).toBe(20)
    const activeRow: ModSdkCombatFrameRow | undefined = payload.windows.active[0]
    expect(activeRow?.start_tick).toBe(5)
    expect(activeRow?.end_tick).toBe(10)
    expect(activeRow?.duration_ticks).toBe(5)
  })

  it('builds Java ARPG formatted JSON payload matching schemaVersion 1 contract', () => {
    const res = buildCombatFrameExport({
      clipName: 'heavy_cleave',
      clipLengthSec: 1.2,
      frames: SAMPLE_FRAMES,
      target: 'java_arpg',
      tickRate: 20
    })
    expect(res.format).toBe('json')
    expect(res.issues).toEqual([])

    const parsed = JSON.parse(res.text) as JavaArpgCombatExportPayload
    expect(parsed.schemaVersion).toBe(1)
    expect(parsed.clipName).toBe('heavy_cleave')
    expect(parsed.tickRate).toBe(20)
    expect(parsed.totalTicks).toBe(24)
    expect(parsed.frames).toHaveLength(5)
    const first: JavaArpgCombatFrameEntry | undefined = parsed.frames[0]
    expect(first?.startTick).toBe(0)
    expect(first?.endTick).toBe(5)
  })
})
