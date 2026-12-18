import { describe, expect, it } from 'vitest'
import { heightFrames, isWidthDrivenResize } from './use-height-tween'

describe('高度过渡', () => {
  it('变化很小时不过渡；过渡期间裁剪溢出', () => {
    expect(heightFrames(100, 101)).toBeNull()
    expect(heightFrames(56, 180)).toEqual([
      { height: '56px', overflow: 'clip' },
      { height: '180px', overflow: 'clip' }
    ])
  })

  it('宽度变化视为缩放折行，跳过高度过渡', () => {
    expect(isWidthDrivenResize(-1, 800)).toBe(false)
    expect(isWidthDrivenResize(800, 800)).toBe(false)
    expect(isWidthDrivenResize(800, 760)).toBe(true)
  })
})
