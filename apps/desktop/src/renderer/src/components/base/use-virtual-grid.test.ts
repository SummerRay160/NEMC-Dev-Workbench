/** use-virtual-grid 单元测试：验证窄视口下 fixedCols 夹紧与基础窗口计算。 */
import { describe, expect, it } from 'vitest'
import { computeVirtualGridWindow } from './use-virtual-grid'

describe('computeVirtualGridWindow', () => {
  it('窄视口下将 fixedCols 夹紧至 responsiveMaxCols，避免列被压碎', () => {
    const narrow = computeVirtualGridWindow({
      total: 40,
      width: 520,
      height: 360,
      scrollTop: 0,
      options: { tileMinWidth: 240, tileGap: 8, tilePad: 20, fixedCols: 4 }
    })
    expect(narrow.cols).toBe(2)

    const veryNarrow = computeVirtualGridWindow({
      total: 40,
      width: 300,
      height: 360,
      scrollTop: 0,
      options: { tileMinWidth: 240, tileGap: 8, tilePad: 20, fixedCols: 4 }
    })
    expect(veryNarrow.cols).toBe(1)

    const wide = computeVirtualGridWindow({
      total: 40,
      width: 1400,
      height: 360,
      scrollTop: 0,
      options: { tileMinWidth: 240, tileGap: 8, tilePad: 20, fixedCols: 4 }
    })
    expect(wide.cols).toBe(4)
  })
})
