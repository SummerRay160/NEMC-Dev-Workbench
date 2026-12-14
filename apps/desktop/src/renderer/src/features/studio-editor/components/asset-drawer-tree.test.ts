/** 资源抽屉虚拟网格窗口、包对象语义路由与右键菜单纯函数测试。 */
import { describe, expect, it } from 'vitest'
import type { ProjectAssetEntry } from '../../../../../shared/dto/studio-editor'
import {
  buildFileMenuOptions,
  computeVirtualGridWindow,
  matchesCategoryFilter,
  openHintKeyForAsset,
  packLabelKey
} from './asset-drawer-tree'

function makeEntry(overrides: Partial<ProjectAssetEntry>): ProjectAssetEntry {
  return {
    filePath: '/proj/rp/textures/item/sword.png',
    relativePath: 'rp/textures/item/sword.png',
    dir: 'rp/textures/item',
    name: 'sword.png',
    category: 'texture',
    packKind: 'resource',
    packRoot: '/proj/rp',
    packName: 'rp',
    assetKind: 'texture',
    openableInStudio: true,
    ...overrides
  }
}

describe('computeVirtualGridWindow', () => {
  it('computes bounded visible slice and vertical spacers for large file lists', () => {
    const top = computeVirtualGridWindow({ total: 1583, width: 920, height: 320, scrollTop: 0 })
    expect(top.cols).toBe(3)
    expect(top.startIndex).toBe(0)
    expect(top.endIndex).toBeLessThan(80)
    expect(top.topPad).toBe(0)
    expect(top.bottomPad).toBeGreaterThan(0)

    const mid = computeVirtualGridWindow({ total: 1583, width: 920, height: 320, scrollTop: 5000 })
    expect(mid.startIndex).toBeGreaterThan(0)
    expect(mid.endIndex - mid.startIndex).toBeLessThan(80)
    expect(mid.topPad).toBeGreaterThan(0)
    expect(mid.bottomPad).toBeGreaterThan(0)
  })
})

describe('asset semantic routing & drawer helpers', () => {
  it('routes openEditor menu option and hints by openableInStudio and assetKind', () => {
    const t = (k: string) => k
    const model = makeEntry({ assetKind: 'model', category: 'json', openableInStudio: true })
    const tex = makeEntry({ assetKind: 'texture', category: 'texture', openableInStudio: true })
    const py = makeEntry({ assetKind: 'script', category: 'script', openableInStudio: false })

    expect(buildFileMenuOptions(model, t).some((o) => o.key === 'openEditor')).toBe(true)
    expect(buildFileMenuOptions(tex, t).some((o) => o.key === 'copyTex')).toBe(true)
    expect(buildFileMenuOptions(py, t).some((o) => o.key === 'openEditor')).toBe(false)

    expect(openHintKeyForAsset(model)).toBe('studioEditor.drawer.openModelHint')
    expect(openHintKeyForAsset(tex)).toBe('studioEditor.drawer.openTextureHint')
    expect(openHintKeyForAsset(py)).toBeNull()
    expect(matchesCategoryFilter(model, 'model_anim')).toBe(true)
    expect(matchesCategoryFilter(tex, 'texture')).toBe(true)
    expect(packLabelKey('behavior')).toBe('studioEditor.drawer.packBehavior')
  })
})
