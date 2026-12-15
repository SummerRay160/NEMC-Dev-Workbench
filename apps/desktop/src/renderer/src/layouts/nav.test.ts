import { describe, expect, it } from 'vitest'
import { accountFallback, isSidebarPluginActive, navOwner } from './nav'

describe('navOwner', () => {
  it('子页面归属到侧栏入口', () => {
    expect(navOwner('listingGoodsEdit')).toBe('listing')
    expect(navOwner('analyticsItem')).toBe('analytics')
    expect(navOwner('support')).toBe('messages')
    expect(navOwner('home')).toBe('home')
  })

  it('插件侧栏页面不归属到内置 plugins 市场入口', () => {
    expect(navOwner('pluginSidebarPage')).toBe('pluginSidebarPage')
    expect(accountFallback('pluginSidebarPage')).toBeNull()
  })
})

describe('isSidebarPluginActive', () => {
  it('仅当路由名与 pluginId/viewId 完全匹配时高亮对应插件侧栏项', () => {
    const itemA = { pluginId: 'alpha-plugin', viewId: 'main' }
    const itemB = { pluginId: 'alpha-plugin', viewId: 'secondary' }
    const itemC = { pluginId: 'beta-plugin', viewId: 'main' }
    const activeRoute = {
      name: 'pluginSidebarPage',
      params: { pluginId: 'alpha-plugin', viewId: 'main' }
    }

    expect(isSidebarPluginActive(activeRoute, itemA)).toBe(true)
    expect(isSidebarPluginActive(activeRoute, itemB)).toBe(false)
    expect(isSidebarPluginActive(activeRoute, itemC)).toBe(false)
    expect(
      isSidebarPluginActive(
        { name: 'plugins', params: { pluginId: 'alpha-plugin', viewId: 'main' } },
        itemA
      )
    ).toBe(false)
  })
})

describe('accountFallback', () => {
  it('网页端功能的子页面回到所属的列表页；上架与资源管理回到所在的三级标签', () => {
    expect(accountFallback('listingEdit', 'listing')).toBe('listing')
    expect(accountFallback('listingPush', 'listing')).toBe('listing')
    expect(accountFallback('listingComboDetail', 'listingCombos')).toBe('listingCombos')
    expect(accountFallback('listingLobbyGoods', 'listingLobby')).toBe('listingLobby')
    expect(accountFallback('analyticsItem')).toBe('analytics')
    expect(accountFallback('incentiveDetail')).toBe('incentive')
  })

  it('列表页本身与本地功能的子页面不离开', () => {
    expect(accountFallback('listing', 'listing')).toBeNull()
    expect(accountFallback('listingPersona', 'listingPersona')).toBeNull()
    expect(accountFallback('analytics')).toBeNull()
    expect(accountFallback('projectDetail')).toBeNull()
    expect(accountFallback('support')).toBeNull()
    expect(accountFallback('settings')).toBeNull()
  })
})
