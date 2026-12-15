import { describe, expect, it } from 'vitest'
import { computeBaseGuiScale, resolveUiViewport } from './viewport-presets'

describe('Bedrock GUI scale & viewport presets', () => {
  it('matches Bedrock 2K window (2560x1372) UI units across modifiers 0, -1, -2', () => {
    expect(computeBaseGuiScale(2560, 1372)).toBe(5)
    const mod0 = resolveUiViewport('desktop_2k', 0)
    expect([mod0.uiWidth, mod0.uiHeight, mod0.guiScale]).toEqual([512, 274, 5])
    const modM1 = resolveUiViewport('desktop_2k', -1)
    expect([modM1.uiWidth, modM1.uiHeight, modM1.guiScale]).toEqual([640, 343, 4])
    const modM2 = resolveUiViewport('desktop_2k', -2)
    expect([modM2.uiWidth, modM2.uiHeight, modM2.guiScale]).toEqual([853, 457, 3])
  })

  it('keeps 1080p desktop and 19.5:9 mobile aligned in vertical UI height at modifier 0', () => {
    const desk = resolveUiViewport('desktop_1080p', 0)
    const phone = resolveUiViewport('mobile_19_5_9', 0)
    expect([desk.uiWidth, desk.uiHeight]).toEqual([480, 270])
    expect([phone.uiWidth, phone.uiHeight]).toEqual([585, 270])
    expect(phone.safeInsetX).toBe(28)
    expect(phone.safeInsetBottom).toBe(12)
  })
})
