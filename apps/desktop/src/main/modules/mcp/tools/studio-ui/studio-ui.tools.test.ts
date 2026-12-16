/** studio_ui_inspect 分层节点树裁剪、skipRaster 透传与编辑工具参数校验单测。 */
import { describe, expect, it, vi } from 'vitest'
import { isOk, ok } from '@workbench/shared'
import type { JsonUiEditableNode, JsonUiSceneView } from '../../../../../shared/dto/studio-editor'
import { studioUiBatch, studioUiCheckpoint, studioUiMutate } from './studio-ui-edit.tools'
import {
  studioUiInspect,
  studioUiScreenshot,
  studioUiSessions,
  summarizeScene
} from './studio-ui.tools'

function makeNode(
  path: string,
  name: string,
  opts: {
    readonly type?: JsonUiEditableNode['type']
    readonly extendsRef?: string
    readonly props?: Record<string, unknown>
    readonly children?: readonly JsonUiEditableNode[]
  } = {}
): JsonUiEditableNode {
  return {
    id: path,
    path,
    key: opts.extendsRef ? `${name}@${opts.extendsRef}` : name,
    name,
    extendsRef: opts.extendsRef ?? '',
    type: opts.type ?? 'panel',
    visible: true,
    props: opts.props ?? {},
    children: opts.children ?? []
  }
}

function makeFixtureScene(): JsonUiSceneView {
  const leaf = makeNode('/content/root_panel/bg/main/title/title_text', 'title_text', {
    type: 'label',
    props: { text: '示例标题', font_scale_factor: 1.2 }
  })
  const title = makeNode('/content/root_panel/bg/main/title', 'title', {
    type: 'image',
    extendsRef: 'demo_common.title_bar',
    props: { size: [92, 16] },
    children: [leaf]
  })
  const main = makeNode('/content/root_panel/bg/main', 'main', {
    children: [title]
  })
  const bg = makeNode('/content/root_panel/bg', 'bg', {
    type: 'image',
    extendsRef: 'demo_common.panel_bg',
    children: [main]
  })
  const rootPanel = makeNode('/content/root_panel', 'root_panel', {
    type: 'input_panel',
    props: { size: [176, 200] },
    children: [bg]
  })
  const content = makeNode('/content', 'content', {
    children: [rootPanel]
  })

  const makeSceneNode = (path: string, parentPath: string | null, inheritedFrom = '') => ({
    id: path,
    path,
    parentPath,
    name: path.split('/').pop()!,
    type: 'panel' as const,
    rect: [0, 0, 100, 50] as const,
    clip: null,
    layer: 1,
    anchorFrom: 'top_left' as const,
    anchorTo: 'top_left' as const,
    offset: [0, 0] as const,
    visible: true,
    inheritedFrom
  })

  return {
    tabId: 'tab_1',
    rgba: new Uint8Array(4),
    width: 480,
    height: 270,
    scale: 2,
    namespace: 'demo_panel',
    ref: 'demo_panel.content',
    refs: ['demo_panel.content', 'demo_panel.settings_window'],
    scenarios: ['default'],
    selectedPath: '/content/root_panel',
    dirty: false,
    externalChanged: false,
    canUndo: false,
    canRedo: false,
    undoCount: 0,
    hasDraft: false,
    draftLabel: null,
    target: 'live',
    renderMs: 4,
    tree: [content],
    nodes: [
      makeSceneNode('/content', null),
      makeSceneNode('/content/root_panel', '/content'),
      makeSceneNode('/content/root_panel/bg', '/content/root_panel', 'demo_common.panel_bg'),
      makeSceneNode('/content/root_panel/bg/main', '/content/root_panel/bg'),
      makeSceneNode(
        '/content/root_panel/bg/main/title',
        '/content/root_panel/bg/main',
        'demo_common.title_bar'
      ),
      makeSceneNode(
        '/content/root_panel/bg/main/title/title_text',
        '/content/root_panel/bg/main/title'
      )
    ],
    labels: [
      {
        nodePath: '/content/root_panel/bg/main/title/title_text',
        text: '示例标题',
        x: 10,
        y: 8,
        w: 60,
        h: 12,
        color: [1, 1, 1, 1],
        align: 'left',
        shadow: false,
        fontScale: 1,
        fontType: 'default',
        linePadding: 0,
        clip: null,
        layer: 2
      }
    ],
    diagnostics: []
  }
}

describe('summarizeScene layered tree pruning', () => {
  it('defaults to depth=2 and includeProps=false, pruning deeper descendants and scoping layout nodes', () => {
    const scene = makeFixtureScene()
    const summary = summarizeScene(scene, { includeLayout: true })

    expect(summary.totalTreeNodes).toBe(6)
    expect(summary.inspectedDepth).toBe(2)

    const root = summary.tree[0]!
    expect(root.path).toBe('/content')
    expect(root.props).toBeUndefined()
    expect(root.children).toHaveLength(1)

    const rootPanel = root.children![0]!
    expect(rootPanel.path).toBe('/content/root_panel')
    expect(rootPanel.props).toBeUndefined()

    const bg = rootPanel.children![0]!
    expect(bg.path).toBe('/content/root_panel/bg')
    expect(bg.extendsRef).toBe('demo_common.panel_bg')
    expect(bg.childCount).toBe(1)
    expect(bg.hasMoreChildren).toBe(true)
    expect(bg.children).toBeUndefined()

    // 仅包含当前切片内已访问的 3 个节点坐标，不倾倒整棵树
    expect(summary.nodes?.map((n) => n.path)).toEqual([
      '/content',
      '/content/root_panel',
      '/content/root_panel/bg'
    ])
    expect(summary.reusableControls).toEqual({
      currentFileRefs: ['demo_panel.content', 'demo_panel.settings_window'],
      inheritedRefs: ['demo_common.panel_bg']
    })
  })

  it('drills into a target nodePath with includeProps=true and collects nested reusable refs', () => {
    const scene = makeFixtureScene()
    const summary = summarizeScene(scene, {
      nodePath: '/content/root_panel/bg/main',
      depth: 2,
      includeProps: true,
      includeLayout: true
    })

    expect(summary.tree).toHaveLength(1)
    const main = summary.tree[0]!
    expect(main.path).toBe('/content/root_panel/bg/main')
    const title = main.children![0]!
    expect(title.path).toBe('/content/root_panel/bg/main/title')
    expect(title.props).toEqual({ size: [92, 16] })
    const leaf = title.children![0]!
    expect(leaf.props).toEqual({ text: '示例标题', font_scale_factor: 1.2 })
    expect(leaf.hasMoreChildren).toBeUndefined()

    expect(summary.nodes?.map((n) => n.path)).toEqual([
      '/content/root_panel/bg/main',
      '/content/root_panel/bg/main/title',
      '/content/root_panel/bg/main/title/title_text'
    ])
    expect(summary.reusableControls.inheritedRefs).toEqual(['demo_common.title_bar'])
    expect(summary.labels).toHaveLength(1)
  })
})

describe('studio-ui MCP tool IPC contracts', () => {
  it('inspect / mutate / batch 透传 skipRaster=true，screenshot 保持完整光栅渲染', async () => {
    const scene = makeFixtureScene()
    const call = vi.fn(async (channel: string) => {
      if (channel === 'studio-editor:jsonui-batch') {
        return ok({ applied: 1, highlightPaths: ['/content'], scene })
      }
      if (channel === 'studio-editor:jsonui-screenshot') {
        return ok({
          tabId: 'tab_1',
          width: 480,
          height: 270,
          scale: 2,
          ref: 'demo_panel.content',
          mimeType: 'image/png' as const,
          base64: 'AAAA',
          labels: [],
          diagnostics: [],
          nodeCount: 1
        })
      }
      return ok(scene)
    })

    await studioUiInspect.run(
      { tabId: 'tab_1', depth: 2, includeProps: false, includeLayout: true },
      { call: call as never }
    )
    expect(call).toHaveBeenLastCalledWith(
      'studio-editor:jsonui-render',
      expect.objectContaining({ tabId: 'tab_1', skipRaster: true })
    )

    await studioUiMutate.run(
      {
        tabId: 'tab_1',
        target: 'draft',
        mutation: { kind: 'toggleVisible', targetPath: '/content' }
      },
      { call: call as never }
    )
    expect(call).toHaveBeenLastCalledWith(
      'studio-editor:jsonui-mutate',
      expect.objectContaining({ tabId: 'tab_1', skipRaster: true })
    )

    await studioUiBatch.run(
      {
        tabId: 'tab_1',
        target: 'draft',
        mutations: [{ kind: 'toggleVisible', targetPath: '/content' }]
      },
      { call: call as never }
    )
    expect(call).toHaveBeenLastCalledWith(
      'studio-editor:jsonui-batch',
      expect.objectContaining({ tabId: 'tab_1', skipRaster: true })
    )

    await studioUiScreenshot.run({ tabId: 'tab_1' }, { call: call as never })
    expect(call).toHaveBeenLastCalledWith('studio-editor:jsonui-screenshot', { tabId: 'tab_1' })
  })

  it('checkpoint action=restore 缺少 checkpointId 时在调用 IPC 前返回明确错误', async () => {
    const call = vi.fn()
    const res = await studioUiCheckpoint.run(
      { tabId: 'tab_1', action: 'restore' },
      { call: call as never }
    )
    expect(isOk(res)).toBe(false)
    if (!isOk(res)) {
      expect(res.code).toBe('invalid_request')
      expect(res.message).toContain('checkpointId')
    }
    expect(call).not.toHaveBeenCalled()
  })

  it('studio_ui_sessions 仅返回 kind === jsonui 的会话并过滤 model_anim 等其他域会话', async () => {
    const makeTab = (tabId: string, kind: 'jsonui' | 'model_anim', filePath: string) => ({
      tabId,
      kind,
      projectId: 'proj_1',
      projectName: 'demo',
      filePath,
      relativePath: filePath,
      title: tabId,
      dirty: false,
      externalChanged: false,
      canUndo: false,
      canRedo: false,
      undoCount: 0
    })
    const call = vi.fn(async () =>
      ok({
        windows: [
          {
            windowId: 'win_1',
            projectId: 'proj_1',
            projectName: 'demo',
            activeTabId: 'tab_ui',
            tabIds: ['tab_ui', 'tab_model']
          }
        ],
        sessions: [
          makeTab('tab_ui', 'jsonui', 'ui/main.json'),
          makeTab('tab_model', 'model_anim', 'models/entity/mob.geo.json')
        ]
      })
    )

    const res = await studioUiSessions.run({}, { call: call as never })
    expect(isOk(res)).toBe(true)
    if (isOk(res)) {
      const value = res.value as {
        readonly windows: readonly unknown[]
        readonly sessions: ReadonlyArray<{ readonly tabId: string; readonly kind: string }>
      }
      expect(value.windows).toHaveLength(1)
      expect(value.sessions).toHaveLength(1)
      expect(value.sessions[0]).toMatchObject({ tabId: 'tab_ui', kind: 'jsonui' })
    }
  })
})
