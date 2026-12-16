import { describe, expect, it } from 'vitest'
import type {
  JsonUiSceneDrawOp,
  JsonUiSceneNode
} from '../../../../../../../../shared/dto/studio-editor'
import type { TextureProvider } from '../../rendering'
import { collectHitStack, hitTestNextUnderCursor, hitTestSceneNode } from './canvas-hit-test'
import { LAYER_MENU_PAGE_SIZE, paginateLayerHits, toPreviewDisplayNode } from '../canvas-layer-menu'

type DecodedTexture = NonNullable<ReturnType<TextureProvider['getTexture']>>

function makeNode(
  path: string,
  rect: readonly [number, number, number, number],
  layer = 0,
  type: JsonUiSceneNode['type'] = 'image',
  extra: Partial<JsonUiSceneNode> = {}
): JsonUiSceneNode {
  return {
    id: path,
    path,
    parentPath: '/main',
    name: path.split('/').at(-1) ?? path,
    type,
    rect,
    clip: null,
    layer,
    anchorFrom: 'top_left',
    anchorTo: 'top_left',
    offset: [rect[0], rect[1]],
    visible: true,
    inheritedFrom: '',
    ...(type === 'image' ? { texture: 'textures/ui/sample' } : {}),
    ...(type === 'label' ? { text: 'Sample' } : {}),
    ...extra
  }
}

function makeTextureProvider(
  name: string,
  width: number,
  height: number,
  rgba: Uint8Array
): TextureProvider {
  const decoded: DecodedTexture = {
    id: 1,
    canvas: {} as HTMLCanvasElement,
    width,
    height,
    bytes: rgba.byteLength,
    getRgba: () => rgba
  }
  return {
    getTexture: (tex) => (tex === name ? decoded : null),
    hasAll: () => true
  }
}

describe('canvas-hit-test two-tier priority & focus rules', () => {
  const back = makeNode('/main/back', [10, 10, 80, 40], 1)
  const front = makeNode('/main/front', [20, 15, 40, 20], 5)
  const nodes = [back, front]

  it('picks highest-layer visible control when nothing is focused', () => {
    expect(hitTestSceneNode(nodes, [30, 20])?.path).toBe('/main/front')
  })

  it('gives hit priority to a focused visible leaf inside its bounds for dragging behind siblings', () => {
    expect(hitTestSceneNode(nodes, [30, 20], '/main/back')?.path).toBe('/main/back')
    const outside = makeNode('/main/outside', [120, 10, 30, 30], 1)
    expect(hitTestSceneNode([...nodes, outside], [130, 20], '/main/back')?.path).toBe(
      '/main/outside'
    )
  })

  it('prevents high-layer transparent layout containers from stealing clicks from visible controls', () => {
    const btn = makeNode('/main/btn', [40, 40, 60, 24], 1, 'button')
    const overlayStack = makeNode('/main/hud_stack', [0, 0, 300, 200], 50, 'stack_panel')
    const overlayGrid = makeNode('/main/hud_grid', [0, 0, 300, 200], 40, 'grid')
    const overlayScroll = makeNode('/main/hud_scroll', [0, 0, 300, 200], 30, 'scroll_view')
    const overlayInput = makeNode('/main/hud_input', [0, 0, 300, 200], 20, 'input_panel')
    const all = [btn, overlayStack, overlayGrid, overlayScroll, overlayInput]

    expect(hitTestSceneNode(all, [60, 50])?.path).toBe('/main/btn')
    // Clicking empty area outside btn falls back to the highest-layer container
    expect(hitTestSceneNode(all, [220, 150])?.path).toBe('/main/hud_stack')
  })

  it('demotes textureless images and empty labels below real visible controls', () => {
    const realLabel = makeNode('/main/title', [20, 20, 80, 16], 1, 'label', { text: '标题' })
    const blankImage = makeNode('/main/empty_img', [0, 0, 200, 100], 10, 'image', {
      texture: undefined
    })
    const blankLabel = makeNode('/main/empty_lbl', [0, 0, 200, 100], 12, 'label', {
      text: ''
    })
    expect(hitTestSceneNode([realLabel, blankImage, blankLabel], [40, 28])?.path).toBe(
      '/main/title'
    )
  })

  it('filters out controls outside their clip rectangle', () => {
    const under = makeNode('/main/under_btn', [120, 40, 60, 24], 1, 'button')
    const clippedOut = makeNode('/main/scroll_item', [10, 10, 200, 100], 10, 'image', {
      clip: [10, 10, 100, 100]
    })
    // Point (140, 50) is inside scroll_item.rect but outside scroll_item.clip
    expect(hitTestSceneNode([under, clippedOut], [140, 50])?.path).toBe('/main/under_btn')
    // Point (50, 50) is inside scroll_item.clip so scroll_item wins
    expect(hitTestSceneNode([under, clippedOut], [50, 50])?.path).toBe('/main/scroll_item')
  })

  it('lets clicks pass through alpha=0 pixels of an upper image to visible controls below', () => {
    // 2x1 texture: left pixel (x=0) is transparent (alpha=0), right pixel (x=1) is opaque (alpha=255)
    const rgba = new Uint8Array([0, 0, 0, 0, 255, 255, 255, 255])
    const textures = makeTextureProvider('textures/ui/frame', 2, 1, rgba)
    const underBtn = makeNode('/main/under', [0, 0, 100, 40], 1, 'button')
    const upperFrame = makeNode('/main/frame', [0, 0, 100, 40], 10, 'image', {
      texture: 'textures/ui/frame'
    })
    const drawOps: JsonUiSceneDrawOp[] = [
      {
        kind: 'image',
        texture: 'textures/ui/frame',
        src: [0, 0, 2, 1],
        dst: [0, 0, 100, 40],
        tint: null,
        alpha: 1,
        clip: null
      }
    ]
    const opts = { drawOps, textures }
    // Left half hits transparent pixel -> demoted, selects /main/under
    expect(hitTestSceneNode([underBtn, upperFrame], [20, 20], opts)?.path).toBe('/main/under')
    const leftStack = collectHitStack([underBtn, upperFrame], [20, 20], opts)
    expect(leftStack.map((h) => [h.node.path, h.transparentPixel])).toEqual([
      ['/main/under', false],
      ['/main/frame', true]
    ])
    // Right half hits opaque pixel -> selects /main/frame
    expect(hitTestSceneNode([underBtn, upperFrame], [75, 20], opts)?.path).toBe('/main/frame')
  })

  it('does not let a focused container or parent block clicks on interior visible children, while keeping border drag', () => {
    const dialog = makeNode('/main/dialog', [0, 0, 200, 160], 2, 'panel')
    const childBtn = makeNode('/main/dialog/ok', [60, 60, 80, 24], 2, 'button', {
      parentPath: '/main/dialog'
    })
    const card = makeNode('/main/card', [0, 0, 200, 160], 2, 'image')
    const cardTitle = makeNode('/main/card/title', [60, 60, 80, 20], 2, 'label', {
      parentPath: '/main/card',
      text: 'Card'
    })

    // Clicking inside child button while container /main/dialog is focused selects child button
    expect(
      hitTestSceneNode([dialog, childBtn], [90, 70], { focusedPath: '/main/dialog' })?.path
    ).toBe('/main/dialog/ok')
    // Clicking near border of /main/dialog keeps /main/dialog focused for border dragging
    const edgeChild = makeNode('/main/dialog/bg', [0, 0, 200, 160], 2, 'image', {
      parentPath: '/main/dialog'
    })
    expect(
      hitTestSceneNode([dialog, edgeChild], [2, 80], { focusedPath: '/main/dialog', zoom: 1 })?.path
    ).toBe('/main/dialog')
    // Clicking interior visible child of focused image parent selects the child
    expect(hitTestSceneNode([card, cardTitle], [90, 70], { focusedPath: '/main/card' })?.path).toBe(
      '/main/card/title'
    )
  })

  it('cycles overlapping controls on double-click via hitTestNextUnderCursor', () => {
    expect(hitTestNextUnderCursor(nodes, [30, 20], '/main/front')?.path).toBe('/main/back')
    expect(hitTestNextUnderCursor(nodes, [30, 20], '/main/back')?.path).toBe('/main/front')
  })

  it('promotes editable composite top-level control when clicking its read-only inherited child', () => {
    const editBox: JsonUiSceneNode = {
      ...makeNode('/main/edit_box', [20, 20, 140, 24], 1, 'edit_box'),
      parentPath: '/main'
    }
    const innerBg: JsonUiSceneNode = {
      ...makeNode('/main/edit_box/default', [20, 20, 140, 24], 1, 'image'),
      parentPath: '/main/edit_box'
    }
    const placeholder: JsonUiSceneNode = {
      ...makeNode('/main/edit_box/placeholder', [24, 24, 100, 12], 2, 'label'),
      parentPath: '/main/edit_box'
    }
    const editablePaths = new Set(['/main', '/main/edit_box'])
    expect(
      hitTestSceneNode([editBox, innerBg, placeholder], [40, 30], { editablePaths })?.path
    ).toBe('/main/edit_box')
  })

  it('allows clicking a child control even when the root screen is currently focused', () => {
    const screen: JsonUiSceneNode = {
      ...makeNode('/main', [0, 0, 640, 360], 0, 'screen'),
      parentPath: null
    }
    const child = makeNode('/main/btn', [40, 40, 80, 24], 2, 'button')
    expect(hitTestSceneNode([screen, child], [60, 50], '/main')?.path).toBe('/main/btn')
  })
})

describe('canvas-layer-menu pagination and preview adapter', () => {
  it('paginates overlapping hit stacks with at most 10 items per page and clamps out-of-range pages', () => {
    const nodes = Array.from({ length: 23 }, (_, i) =>
      makeNode(`/main/item_${i}`, [0, 0, 100, 40], i + 1, 'button')
    )
    const stack = collectHitStack(nodes, [50, 20])
    expect(LAYER_MENU_PAGE_SIZE).toBe(10)

    const p1 = paginateLayerHits(stack, 1)
    expect(p1.page).toBe(1)
    expect(p1.totalPages).toBe(3)
    expect(p1.total).toBe(23)
    expect(p1.items).toHaveLength(10)
    expect(p1.items[0]?.node.path).toBe('/main/item_22')

    const p3 = paginateLayerHits(stack, 99)
    expect(p3.page).toBe(3)
    expect(p3.items).toHaveLength(3)
    expect(p3.items[2]?.node.path).toBe('/main/item_0')

    const empty = paginateLayerHits([], -2)
    expect(empty).toEqual({ page: 1, totalPages: 1, total: 0, items: [] })
  })

  it('converts hit scene node into TreeDisplayNode for shared JsonUiNodeHoverPreview', () => {
    const sn = makeNode('/main/dialog/confirm_btn', [10, 20, 80, 24], 5, 'button', {
      inheritedFrom: 'common_buttons.light_text_button'
    })
    const display = toPreviewDisplayNode(sn, false)
    expect(display).toMatchObject({
      id: sn.id,
      path: sn.path,
      name: 'confirm_btn',
      type: 'button',
      visible: true,
      editable: false,
      inheritedFrom: 'common_buttons.light_text_button',
      children: []
    })
  })
})
