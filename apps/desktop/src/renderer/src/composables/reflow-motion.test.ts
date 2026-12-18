import { describe, expect, it } from 'vitest'
import { computeReflowDelta, countGridTracks, parseTransformTranslate } from './reflow-motion'

describe('reflow-motion', () => {
  it('缺少前置坐标时不触发重排补间', () => {
    expect(computeReflowDelta(undefined, { x: 120, y: 40 })).toBeNull()
  })

  it('连续缩放引起的水平列宽微调低于阈值时不触发补间', () => {
    expect(computeReflowDelta({ x: 100, y: 20 }, { x: 132, y: 24 })).toBeNull()
  })

  it('跨行或跨列跳变超过阈值时返回反向 FLIP 位移', () => {
    expect(computeReflowDelta({ x: 480, y: 0 }, { x: 0, y: 260 })).toEqual({
      dx: 480,
      dy: -260
    })
  })

  it('能够解析 matrix 与 matrix3d 中的平移分量', () => {
    expect(parseTransformTranslate('none')).toEqual({ x: 0, y: 0 })
    expect(parseTransformTranslate('matrix(1, 0, 0, 1, 42.5, -18)')).toEqual({ x: 42.5, y: -18 })
    expect(
      parseTransformTranslate('matrix3d(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -120, 64.2, 0, 1)')
    ).toEqual({ x: -120, y: 64.2 })
  })

  it('能够统计已解析的网格列数用于折行门控', () => {
    expect(countGridTracks('none')).toBe(0)
    expect(countGridTracks('240px 240px 240px')).toBe(3)
    expect(countGridTracks('312.5px 312.5px 312.5px 312.5px')).toBe(4)
  })
})
