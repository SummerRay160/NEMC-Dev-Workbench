import { describe, expect, it } from 'vitest'
import { ok } from '@workbench/shared'
import type { CallRoute } from '../../../ipc/router'
import { fakeCall, runTool as run } from './__fixtures__/fake-call'
import { descriptorOf } from './define'
import { MCP_TOOLS, renderOutput } from './index'

const NAME = /^[a-z][a-z0-9_]{0,63}$/

describe('MCP 工具目录', () => {
  it('名称唯一且合规，说明不为空', () => {
    const names = MCP_TOOLS.map((t) => t.name)
    expect(new Set(names).size).toBe(names.length)
    for (const t of MCP_TOOLS) {
      expect(t.name).toMatch(NAME)
      expect(t.description.length).toBeGreaterThan(10)
    }
  })

  it('向平台写入的工具都标为 platform，高风险工具标为受限', () => {
    const writes = MCP_TOOLS.filter((t) => t.group === 'platform' && t.risk !== 'read')
    expect(writes.length).toBeGreaterThanOrEqual(14)
    expect(writes.every((t) => t.risk === 'platform')).toBe(true)
    expect(MCP_TOOLS.find((t) => t.name === 'mcdk_cli')?.restricted).toBe(true)
    expect(MCP_TOOLS.find((t) => t.name === 'project_delete')?.restricted).toBe(true)
  })

  it('编辑器 · UI 设计独立分组包含完整的会话、设计稿预览、批量编辑、检查点与截图工具', () => {
    const uiTools = MCP_TOOLS.filter((t) => t.group === 'studio_ui')
    expect(uiTools.map((t) => t.name)).toEqual([
      'studio_ui_sessions',
      'studio_ui_open',
      'studio_ui_inspect',
      'studio_ui_screenshot',
      'studio_ui_design_assets',
      'studio_ui_design_preview',
      'studio_ui_mutate',
      'studio_ui_batch',
      'studio_ui_checkpoint',
      'studio_ui_undo',
      'studio_ui_save'
    ])
    expect(uiTools.find((t) => t.name === 'studio_ui_save')?.risk).toBe('write')
  })

  it('编辑器 · 模型动作独立分组包含完整的 11 个高语义工具与风险分层', () => {
    const animTools = MCP_TOOLS.filter((t) => t.group === 'studio_anim')
    expect(animTools.map((t) => t.name)).toEqual([
      'studio_anim_sessions',
      'studio_anim_open',
      'studio_anim_inspect',
      'studio_anim_render_sheet',
      'studio_anim_pose_ik',
      'studio_anim_simulate_physics',
      'studio_anim_edit_timeline',
      'studio_anim_rig_config',
      'studio_anim_draft_ops',
      'studio_anim_checkpoint',
      'studio_anim_validate_save'
    ])
    expect(animTools.find((t) => t.name === 'studio_anim_validate_save')?.risk).toBe('write')
    expect(
      animTools
        .filter((t) =>
          ['studio_anim_sessions', 'studio_anim_inspect', 'studio_anim_render_sheet'].includes(
            t.name
          )
        )
        .every((t) => t.risk === 'read')
    ).toBe(true)
    expect(
      animTools
        .filter(
          (t) =>
            ![
              'studio_anim_sessions',
              'studio_anim_inspect',
              'studio_anim_render_sheet',
              'studio_anim_validate_save'
            ].includes(t.name)
        )
        .every((t) => t.risk === 'local')
    ).toBe(true)
  })

  it('所有 MCP 工具导出的 JSON Schema 满足 RE2 正则与非空枚举约束', () => {
    const visit = (node: unknown, patterns: string[], enums: unknown[][]): void => {
      if (!node || typeof node !== 'object') return
      if (Array.isArray(node)) {
        for (const item of node) visit(item, patterns, enums)
        return
      }
      const rec = node as Record<string, unknown>
      if (typeof rec['pattern'] === 'string') patterns.push(rec['pattern'])
      if (Array.isArray(rec['enum'])) enums.push(rec['enum'])
      for (const v of Object.values(rec)) visit(v, patterns, enums)
    }
    for (const t of MCP_TOOLS) {
      const schema = descriptorOf(t).inputSchema
      const patterns: string[] = []
      const enums: unknown[][] = []
      visit(schema, patterns, enums)
      for (const pat of patterns) {
        for (const match of pat.matchAll(/\{(\d+)(?:,(\d*))?\}/g)) {
          const lo = Number(match[1])
          const hi = match[2] ? Number(match[2]) : lo
          expect(lo, `${t.name} pattern ${pat}`).toBeLessThanOrEqual(1000)
          expect(hi, `${t.name} pattern ${pat}`).toBeLessThanOrEqual(1000)
        }
      }
      for (const values of enums) {
        expect(values.length, `${t.name} enum`).toBeGreaterThan(0)
        for (const v of values) {
          if (typeof v === 'string') expect(v.length, `${t.name} empty enum`).toBeGreaterThan(0)
        }
      }
    }
  })
})

describe('编辑器 · UI 设计 MCP 工具', () => {
  it('studio_ui_inspect 裁剪 rgba 像素数组，studio_ui_screenshot 输出 image/png 内容块', async () => {
    const { call, calls } = fakeCall({
      'studio-editor:jsonui-render': {
        tabId: 'et_1',
        rgba: new Uint8Array([1, 2, 3, 4]),
        width: 320,
        height: 180,
        scale: 1,
        namespace: 'demo',
        ref: 'demo.main',
        refs: ['demo.main'],
        scenarios: [],
        tree: [],
        nodes: [],
        labels: [],
        diagnostics: [],
        renderMs: 4,
        selectedPath: '/main',
        dirty: false,
        externalChanged: false,
        canUndo: false,
        canRedo: false,
        undoCount: 0
      },
      'studio-editor:jsonui-screenshot': {
        tabId: 'et_1',
        width: 320,
        height: 180,
        scale: 1,
        ref: 'demo.main',
        mimeType: 'image/png',
        base64: 'iVBORw0KGgo=',
        labels: [],
        diagnostics: [],
        nodeCount: 2
      }
    })
    const inspected = await run('studio_ui_inspect', { tabId: 'et_1' }, call)
    expect(inspected.kind).toBe('ok')
    expect(inspected.kind === 'ok' && 'rgba' in (inspected.value as object)).toBe(false)

    const shot = await run('studio_ui_screenshot', { tabId: 'et_1' }, call)
    const rendered = renderOutput(shot)
    expect(rendered.content).toHaveLength(2)
    expect(rendered.content[1]).toEqual({
      type: 'image',
      data: 'iVBORw0KGgo=',
      mimeType: 'image/png'
    })
    expect(calls.map(([c]) => c)).toEqual([
      'studio-editor:jsonui-render',
      'studio-editor:jsonui-screenshot'
    ])
  })

  it('studio_ui_mutate 与 studio_ui_batch 导出扁平 Schema（无 oneOf / propertyNames）且默认写入 draft', async () => {
    const hasForbiddenKey = (node: unknown): boolean => {
      if (!node || typeof node !== 'object') return false
      if (Array.isArray(node)) return node.some(hasForbiddenKey)
      const rec = node as Record<string, unknown>
      if ('oneOf' in rec || 'propertyNames' in rec) return true
      return Object.values(rec).some(hasForbiddenKey)
    }
    for (const name of [
      'studio_ui_mutate',
      'studio_ui_batch',
      'studio_ui_design_assets',
      'studio_ui_design_preview'
    ]) {
      const tool = MCP_TOOLS.find((t) => t.name === name)!
      expect(hasForbiddenKey(descriptorOf(tool).inputSchema), name).toBe(false)
    }

    const baseScene = {
      tabId: 'et_1',
      rgba: new Uint8Array([1, 2, 3, 4]),
      width: 320,
      height: 180,
      scale: 1,
      namespace: 'demo',
      ref: 'demo.main',
      refs: ['demo.main'],
      scenarios: [],
      tree: [],
      nodes: [],
      labels: [],
      diagnostics: [],
      renderMs: 2,
      selectedPath: '/main',
      dirty: false,
      externalChanged: false,
      canUndo: false,
      canRedo: false,
      undoCount: 0,
      hasDraft: true,
      target: 'draft'
    }
    const { call, calls } = fakeCall({
      'studio-editor:jsonui-mutate': baseScene,
      'studio-editor:jsonui-batch': { applied: 1, highlightPaths: ['/main'], scene: baseScene }
    })
    const res = await run(
      'studio_ui_mutate',
      {
        tabId: 'et_1',
        mutation: { kind: 'setProps', targetPath: '/main', patch: { offset: [4, 8] } }
      },
      call
    )
    expect(res.kind).toBe('ok')
    expect(calls[0]?.[1]).toMatchObject({ tabId: 'et_1', target: 'draft' })

    const missing = await run(
      'studio_ui_mutate',
      { tabId: 'et_1', mutation: { kind: 'setProps', targetPath: '/main' } },
      call
    )
    expect(missing.kind).toBe('invalid')
  })
})

describe('离箱 MCDK 工具', () => {
  it('testing_screenshot 带有图片块时输出 MCP image content', async () => {
    const { call } = fakeCall({
      'logs:sources': [
        { id: 'live1', kind: 'live', saveId: 's0123456789', state: 'ready', startedAt: 2 }
      ],
      'logs:screenshot': {
        ok: true,
        output: 'captured',
        text: 'captured',
        structured: { path: 'a.png' },
        images: [{ data: 'AQID', mimeType: 'image/png' }],
        durationMs: 12
      }
    })
    const output = await run('testing_screenshot', { saveId: 's0123456789' }, call)
    const rendered = renderOutput(output)
    expect(rendered.content).toHaveLength(2)
    expect(rendered.content[1]).toEqual({ type: 'image', data: 'AQID', mimeType: 'image/png' })
  })
})

describe('testing_launch', () => {
  const save = {
    id: 's0123456789',
    projectId: 'p',
    name: 'Agent 测试',
    isolation: 'worlds',
    options: { gameMode: 'survival' },
    resetWorld: true,
    extraProjectIds: ['q']
  }

  it('新建时名称不重复，默认带上前置', async () => {
    const { call, calls } = fakeCall({
      'testing:overview': { saves: [save] },
      'projects:peek': { testWith: ['dep'] },
      'testing:launch': { ...save, iconUrl: 'data:', snapshots: [] }
    })
    await run('testing_launch', { projectId: 'p', gameMode: 'adventure' }, call)
    const [, input] = calls.find(([c]) => c === 'testing:launch') ?? []
    expect(input).toMatchObject({
      saveId: null,
      name: 'Agent 测试 2',
      isolation: 'full',
      extraProjectIds: ['dep'],
      options: { gameMode: 'adventure', worldType: 'infinite' }
    })
  })

  it('再次启动已有存档时沿用它的设置', async () => {
    const { call, calls } = fakeCall({
      'testing:overview': { saves: [save] },
      'testing:launch': { ...save, iconUrl: '', snapshots: [] }
    })
    const result = await run('testing_launch', { projectId: 'p', saveId: save.id }, call)
    expect(calls.find(([c]) => c === 'testing:launch')?.[1]).toMatchObject({
      saveId: save.id,
      isolation: 'worlds',
      resetWorld: true,
      extraProjectIds: ['q']
    })
    expect(result).toMatchObject({ kind: 'ok', value: { snapshots: [] } })
    expect(result.kind === 'ok' && 'iconUrl' in (result.value as object)).toBe(false)
  })
})

describe('testing_logs', () => {
  it('只看错误时带上 Traceback 的后续行，并只取最后几行', async () => {
    const lines = [
      '[INFO] a',
      'Traceback (most recent call last):',
      '  File "x.py", line 1',
      '[INFO] b'
    ]
    const { call } = fakeCall({
      'logs:sources': [
        { id: 'old', kind: 'live', saveId: 's0123456789', state: 'exited', startedAt: 1 },
        { id: 'new', kind: 'live', saveId: 's0123456789', state: 'ready', startedAt: 2 }
      ],
      'logs:read': {
        sourceId: 'new',
        lines: lines.map((text, seq) => ({ seq, text, at: 0 })),
        next: 4,
        dropped: 0
      }
    })
    const result = await run(
      'testing_logs',
      { saveId: 's0123456789', errorsOnly: true, limit: 1 },
      call
    )
    expect(result).toMatchObject({
      kind: 'ok',
      value: { lines: [{ seq: 2, text: '  File "x.py", line 1' }], omitted: 1, next: 4 }
    })
  })

  it('没有运行中的实例时执行代码失败', async () => {
    const { call } = fakeCall({ 'logs:sources': [] })
    expect(
      await run('testing_execute', { saveId: 's0123456789', code: 'print 1' }, call)
    ).toMatchObject({ code: 'save_not_running' })
  })
})

describe('docs_search', () => {
  it('每个词都要命中，标题命中排在前面', async () => {
    const catalog = (section: string) => ({
      section,
      stale: section === 'mconline',
      pages: [
        { path: '/a', title: '实体事件', headers: [{ level: 2, title: 'OnEntityHurt' }] },
        { path: '/b', title: 'OnEntityHurt 说明', headers: [] },
        { path: '/c', title: '方块', headers: [] }
      ]
    })
    const call = (async (_channel: string, request: { section: string }) =>
      ok(catalog(request.section))) as unknown as CallRoute
    const result = await run('docs_search', { query: 'onentityhurt' }, call)
    const value = (result.kind === 'ok' ? result.value : null) as {
      total: number
      offlineSections: string[]
      results: { path: string; headers: string[] }[]
    }
    expect(value).toMatchObject({ total: 6, offlineSections: ['mconline'] })
    expect(value.results.map((r) => r.path)).toEqual(['/b', '/b', '/b', '/a', '/a', '/a'])
    expect(value.results[3]?.headers).toEqual(['OnEntityHurt'])
  })
})

describe('docs_search_text', () => {
  const result = (path: string) => ({
    section: 'mcdocs',
    path,
    title: '实体类型',
    trail: ['ModAPI', '接口'],
    hitCount: 4,
    hits: [{ snippet: 'comp.GetEngineType()', marks: [[5, 18]], occurrence: 2, heading: false }]
  })

  it('省略部分时三部分都搜，输出片段与目录位置并按 limit 截取', async () => {
    const { call, calls } = fakeCall({
      'devdocs:search': {
        keyword: 'GetEngineType',
        section: null,
        results: [result('/a'), result('/b')],
        total: 2
      }
    })
    const output = await run('docs_search_text', { keyword: ' GetEngineType ', limit: 1 }, call)
    expect(calls).toEqual([['devdocs:search', { keyword: 'GetEngineType', section: null }]])
    expect(output).toEqual({
      kind: 'ok',
      value: {
        total: 2,
        results: [
          {
            section: 'mcdocs',
            path: '/a',
            title: '实体类型',
            location: 'ModAPI / 接口',
            hitCount: 4,
            snippets: ['comp.GetEngineType()']
          }
        ]
      }
    })
  })
})
