import { describe, expect, it } from 'vitest'
import {
  clampBezierSegmentHandles,
  evaluateClampedBezier,
  evaluateClampedBezierVec3,
  solveBezierHandlesFromPoint
} from './clamped-bezier'

describe('clamped-bezier', () => {
  it('enforces Fritsch-Carlson monotonicity by default and preserves parabolic extrema when clampOvershoot is false', () => {
    const flatEndpointsSeg = {
      dt: 1.0,
      v0: 0,
      v1: 0,
      rightTime: 1 / 3,
      rightValue: 16,
      leftTime: -1 / 3,
      leftValue: 16
    }

    // 默认单调模式（clampOvershoot=true）：v0===v1 时手柄斜率归零，曲线保持平直
    const clamped = clampBezierSegmentHandles(flatEndpointsSeg)
    expect(clamped.rightValue).toBe(0)
    expect(clamped.leftValue).toBe(0)
    expect(evaluateClampedBezier(flatEndpointsSeg, 0.5)).toBe(0)

    // 抛物线/非单调模式（clampOvershoot=false）：即使 |dv| <= 1e-12 也保留弧顶手柄并求值出光滑拱形
    const parabolic = clampBezierSegmentHandles(flatEndpointsSeg, { clampOvershoot: false })
    expect(parabolic.rightValue).toBe(16)
    expect(parabolic.leftValue).toBe(16)
    const apexVal = evaluateClampedBezier(flatEndpointsSeg, 0.5, { clampOvershoot: false })
    expect(apexVal).toBeCloseTo(12, 4)

    // 普通单调段过冲手柄被 Fritsch-Carlson 圆盘约束压缩至单调区间内
    const overshootSeg = {
      dt: 1.0,
      v0: 0,
      v1: 10,
      rightTime: 0.3,
      rightValue: 25,
      leftTime: -0.3,
      leftValue: -25
    }
    for (let i = 0; i <= 20; i++) {
      const y = evaluateClampedBezier(overshootSeg, i / 20)
      expect(y).toBeGreaterThanOrEqual(0)
      expect(y).toBeLessThanOrEqual(10)
    }
  })

  it('supports clampTime, vec3 batch evaluation, and handle back-solving', () => {
    const outOfRangeTime = clampBezierSegmentHandles(
      { dt: 1, v0: 0, v1: 5, rightTime: 2.5, rightValue: 2, leftTime: -2.5, leftValue: -2 },
      { clampTime: true }
    )
    expect(outOfRangeTime.rightTime).toBe(1)
    expect(outOfRangeTime.leftTime).toBe(-1)

    const v3 = evaluateClampedBezierVec3(
      [
        { dt: 1, v0: 0, v1: 0, rightTime: 0.3, rightValue: 8, leftTime: -0.3, leftValue: 8 },
        { dt: 1, v0: 0, v1: 10, rightTime: 0.3, rightValue: 3, leftTime: -0.3, leftValue: -3 },
        { dt: 1, v0: 4, v1: 4, rightTime: 0.3, rightValue: 0, leftTime: -0.3, leftValue: 0 }
      ],
      0.5,
      { clampOvershoot: false }
    )
    expect(v3[0]).toBeGreaterThan(4)
    expect(v3[1]).toBeCloseTo(5, 1)
    expect(v3[2]).toBe(4)

    const solved = solveBezierHandlesFromPoint({
      dt: 2,
      v0: 0,
      v1: 10,
      tNorm: 0.25,
      targetValue: 4,
      side: 'right',
      currentSegment: {
        dt: 2,
        v0: 0,
        v1: 10,
        rightTime: 0.5,
        rightValue: 2,
        leftTime: -0.5,
        leftValue: -2
      },
      locked: true
    })
    expect(solved.rightTime).toBeCloseTo(0.5, 6)
    expect(solved.rightValue).toBeCloseTo(4, 6)
    expect(solved.leftTime).toBeCloseTo(-0.5, 6)
    expect(solved.leftValue).toBeCloseTo(-4, 6)
  })
})
