import { describe, expect, it } from 'vitest'
import {
  DECLARATIVE_NODE_TYPES,
  PLUGIN_PROJECT_ASSET_CATEGORIES,
  validateDeclarativeNode,
  type DeclarativeNode
} from './index'

describe('validateDeclarativeNode', () => {
  it('支持全部 19 种受控声明式节点类型', () => {
    const root: DeclarativeNode = {
      type: 'column',
      gap: 'md',
      children: [
        {
          type: 'row',
          gap: 'sm',
          align: 'center',
          wrap: true,
          children: [
            { type: 'stat', label: '帧率', value: 60, tone: 'success' },
            { type: 'badge', label: '运行中', tone: 'info' },
            { type: 'button', label: '开始录制', action: 'record:start', variant: 'primary' }
          ]
        },
        {
          type: 'card',
          title: '详情',
          children: [
            { type: 'alert', variant: 'info', message: '提示文本' },
            { type: 'infoRows', items: [{ label: '路径', value: 'packs/demo', mono: true }] },
            { type: 'progress', label: '进度', percent: 50, status: 'default' },
            {
              type: 'table',
              columns: [{ key: 'name', title: '名称' }],
              rows: [{ name: 'camera-1' }]
            },
            {
              type: 'form',
              action: 'config:save',
              fields: [{ name: 'fps', label: '帧率', kind: 'number', required: true }]
            },
            { type: 'logTail', title: '日志', lines: ['[info] ok'] },
            {
              type: 'mediaPreview',
              title: '回放',
              mediaType: 'video',
              artifactUrl: 'nw-media://artifact/tok123'
            },
            {
              type: 'tabs',
              items: [{ key: 't1', label: '空态', children: [{ type: 'empty', title: '暂无' }] }]
            },
            { type: 'divider', label: '分割' },
            {
              type: 'projectPicker',
              label: '目标项目',
              action: 'project:select',
              selectedProjectId: null,
              filterKinds: ['addon'],
              allowClear: true
            },
            {
              type: 'projectCard',
              projectId: 'proj-1',
              showPacks: true,
              showPath: true,
              action: 'project:open',
              actionLabel: '打开'
            },
            {
              type: 'assetGrid',
              projectId: 'proj-1',
              categories: ['textures', 'models'],
              selectedPath: null,
              action: 'asset:pick',
              columns: 4,
              showFilter: true,
              showPreview: true,
              maxItems: 200
            }
          ]
        }
      ]
    }
    expect(DECLARATIVE_NODE_TYPES.length).toBe(19)
    expect(PLUGIN_PROJECT_ASSET_CATEGORIES).toHaveLength(10)
    expect(validateDeclarativeNode(root).ok).toBe(true)
  })

  it('校验 projectPicker/projectCard/assetGrid 的边界约束', () => {
    expect(
      validateDeclarativeNode({
        type: 'projectPicker',
        action: 'pick',
        selectedProjectId: 'p1',
        filterKinds: ['']
      }).ok
    ).toBe(false)
    expect(
      validateDeclarativeNode({
        type: 'projectCard',
        projectId: 'p1',
        action: ''
      }).ok
    ).toBe(false)
    expect(
      validateDeclarativeNode({
        type: 'assetGrid',
        projectId: 'p1',
        categories: ['invalid_cat']
      }).ok
    ).toBe(false)
    expect(
      validateDeclarativeNode({
        type: 'assetGrid',
        projectId: 'p1',
        columns: 9
      }).ok
    ).toBe(false)
    expect(
      validateDeclarativeNode({
        type: 'assetGrid',
        projectId: 'p1',
        maxItems: 501
      }).ok
    ).toBe(false)
    expect(
      validateDeclarativeNode({
        type: 'assetGrid',
        projectId: 'p1',
        selectedPath: 'textures/a.png',
        columns: 1,
        maxItems: 500
      }).ok
    ).toBe(true)
  })

  it('阻断任意 HTML、脚本事件属性与未知节点或字段', () => {
    expect(validateDeclarativeNode({ type: 'badge', label: 'x', html: '<script>' }).ok).toBe(false)
    expect(
      validateDeclarativeNode({ type: 'button', label: 'x', action: 'a', onClick: 'alert(1)' }).ok
    ).toBe(false)
    expect(validateDeclarativeNode({ type: 'rawHtml', content: '<b>1</b>' }).ok).toBe(false)
    expect(validateDeclarativeNode({ type: 'progress', percent: 105 }).ok).toBe(false)
    expect(
      validateDeclarativeNode({
        type: 'mediaPreview',
        mediaType: 'video',
        artifactUrl: 'https://example.com/a.mp4'
      }).ok
    ).toBe(false)
  })

  it('拒绝超深嵌套结构防止栈溢出', () => {
    let node: Record<string, unknown> = { type: 'empty', title: 'leaf' }
    for (let i = 0; i < 30; i += 1) {
      node = { type: 'column', children: [node] }
    }
    expect(validateDeclarativeNode(node).ok).toBe(false)
  })
})
