/** studio_anim 11 个高语义 MCP 工具 Schema 扁平性、权限分层、作用域路由、richResult 与工作流单测。 */
import { describe, expect, it, vi } from 'vitest'
import { createMcpServer } from '@workbench/mcp-server'
import { fail, isOk, ok } from '@workbench/shared'
import { createApprovals } from '../../mcp.approval'
import { buildScopedMcpUrl, isToolExposedDirectly, parseSessionExposure } from '../../mcp.exposure'
import { createToolHost } from '../../mcp.host'
import { MCP_TOOL_GROUPS } from '../../../../../shared/dto/mcp'
import { instructionsForSession, mcpServerInfo } from '../../mcp.instructions'
import { DISCOVER_TOOL_NAME, META_TOOL_DESCRIPTORS } from '../../mcp.meta-tools'
import { permissionOf, toolViewOf } from '../../mcp.permissions'
import { fakeCall, runTool as run } from '../__fixtures__/fake-call'
import { descriptorOf } from '../define'
import { MCP_TOOLS, renderOutput } from '../index'

const STUDIO_ANIM_NAMES = [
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
] as const

function hasForbiddenSchemaKey(node: unknown): boolean {
  if (!node || typeof node !== 'object') return false
  if (Array.isArray(node)) return node.some(hasForbiddenSchemaKey)
  const rec = node as Record<string, unknown>
  if ('oneOf' in rec || 'propertyNames' in rec) return true
  return Object.values(rec).some(hasForbiddenSchemaKey)
}

describe('studio_anim MCP 工具注册、Schema 扁平化、权限与作用域路由', () => {
  it('全部 11 个工具在 studio_anim 分组导出扁平 JSON Schema（无 oneOf/propertyNames）与合规 RE2/枚举', () => {
    const groupTools = MCP_TOOLS.filter((t) => t.group === 'studio_anim')
    expect(groupTools.map((t) => t.name)).toEqual([...STUDIO_ANIM_NAMES])

    for (const tool of groupTools) {
      const schema = descriptorOf(tool).inputSchema
      expect(hasForbiddenSchemaKey(schema), `${tool.name} has oneOf/propertyNames`).toBe(false)
      const json = JSON.stringify(schema)
      for (const m of json.matchAll(/\{(\d+)(?:,(\d*))?\}/g)) {
        const lo = Number(m[1])
        const hi = m[2] ? Number(m[2]) : lo
        expect(lo, `${tool.name} RE2 lower bound`).toBeLessThanOrEqual(1000)
        expect(hi, `${tool.name} RE2 upper bound`).toBeLessThanOrEqual(1000)
      }
    }
  })

  it('权限默认值严格匹配 read=allow / local=allow / write=ask，且仅 studio_anim_validate_save 为 write', () => {
    const groupTools = MCP_TOOLS.filter((t) => t.group === 'studio_anim')
    for (const tool of groupTools) {
      const view = toolViewOf(tool, {})
      if (tool.name === 'studio_anim_validate_save') {
        expect(tool.risk).toBe('write')
        expect(view.defaultPermission).toBe('ask')
        expect(permissionOf(tool, {})).toBe('ask')
      } else if (
        tool.name === 'studio_anim_sessions' ||
        tool.name === 'studio_anim_inspect' ||
        tool.name === 'studio_anim_render_sheet'
      ) {
        expect(tool.risk).toBe('read')
        expect(view.defaultPermission).toBe('allow')
      } else {
        expect(tool.risk).toBe('local')
        expect(view.defaultPermission).toBe('allow')
      }
    }
  })

  it('/mcp?mode=compact&scope=studio_anim 仅暴露 studio_anim 工具而不泄漏 studio_ui 或 platform', () => {
    const url = buildScopedMcpUrl('http://127.0.0.1:42619/mcp', {
      mode: 'compact',
      scopes: ['studio_anim']
    })
    expect(url).toBe('http://127.0.0.1:42619/mcp?mode=compact&scope=studio_anim')

    const exposure = parseSessionExposure({ mode: 'compact', scope: 'studio_anim' }, 'compact')
    expect(exposure).toEqual({ mode: 'compact', scopes: ['studio_anim'] })

    const exposedNames = MCP_TOOLS.filter((t) => isToolExposedDirectly(t, exposure)).map(
      (t) => t.name
    )
    expect(exposedNames).toEqual([...STUDIO_ANIM_NAMES])
    expect(exposedNames.some((n) => n.startsWith('studio_ui_'))).toBe(false)
    expect(exposedNames.some((n) => n.startsWith('platform_'))).toBe(false)
  })
})

describe('studio_anim 工具参数校验与 IPC 契约', () => {
  it('studio_anim_render_sheet 通过 richResult 回传 PNG 图片块与运动学诊断指标', async () => {
    const { call, calls } = fakeCall({
      'studio-editor:anim-render-sheet': {
        tabId: 'tab_ma_1',
        clipName: 'slash',
        target: 'overlay',
        timestamps: [0, 0.5],
        views: ['three_quarter', 'front'],
        pngBase64: 'iVBORw0KGgoAAAANSUhEUg==',
        width: 512,
        height: 512,
        cellCount: 4,
        diagnosticsByTime: [
          { timeSec: 0, footMinY: 0, supportMarginPx: 2.5, jointLimitViolations: [] }
        ],
        summaryIssues: []
      }
    })
    const res = await run(
      'studio_anim_render_sheet',
      { tabId: 'tab_ma_1', timestamps: [0, 0.5], views: ['three_quarter', 'front'] },
      call
    )
    expect(isOk(res)).toBe(true)
    const rendered = renderOutput(res)
    expect(rendered.content).toHaveLength(2)
    expect(rendered.content[0]).toEqual({
      type: 'image',
      data: 'iVBORw0KGgoAAAANSUhEUg==',
      mimeType: 'image/png'
    })
    expect(rendered.content[1]?.type).toBe('text')
    const meta = JSON.parse((rendered.content[1] as { readonly text: string }).text) as {
      readonly diagnosticsByTime: readonly unknown[]
      readonly pngBase64?: string
    }
    expect(meta.pngBase64).toBeUndefined()
    expect(meta.diagnosticsByTime).toHaveLength(1)
    expect(calls[0]?.[0]).toBe('studio-editor:anim-render-sheet')
  })

  it('studio_anim_edit_timeline 强制 1~64 步上限、strict 步骤校验并默认 target=draft', async () => {
    const { call, calls } = fakeCall({
      'studio-editor:anim-edit-timeline': {
        tabId: 'tab_ma_1',
        target: 'draft',
        clipName: 'slash',
        appliedSteps: 2,
        summary: { affectedClips: ['slash'], affectedBones: ['rightArm'], keyframeDelta: 1 }
      }
    })
    const okRes = await run(
      'studio_anim_edit_timeline',
      {
        tabId: 'tab_ma_1',
        steps: [
          {
            op: 'set_keyframe',
            boneName: 'rightArm',
            channel: 'rotation',
            timeSec: 0.25,
            value: [10, 0, 0]
          },
          { op: 'euler_filter', boneName: 'rightArm' }
        ]
      },
      call
    )
    expect(isOk(okRes)).toBe(true)
    expect(calls[0]?.[1]).toMatchObject({ tabId: 'tab_ma_1', target: 'draft' })

    const tooManySteps = Array.from({ length: 65 }, (_, i) => ({
      op: 'set_keyframe',
      boneName: 'rightArm',
      channel: 'rotation',
      timeSec: i * 0.01,
      value: [0, 0, 0]
    }))
    const editTool = MCP_TOOLS.find((t) => t.name === 'studio_anim_edit_timeline')!
    expect(editTool.schema.safeParse({ tabId: 'tab_ma_1', steps: tooManySteps }).success).toBe(
      false
    )
    expect(
      editTool.schema.safeParse({
        tabId: 'tab_ma_1',
        steps: [{ op: 'euler_filter', unexpectedKey: 1 }]
      }).success
    ).toBe(false)
  })

  it('studio_anim_pose_ik 与 studio_anim_simulate_physics 默认 target=draft 并透传 groundFeet/apex/bounce 参数', async () => {
    const { call, calls } = fakeCall({
      'studio-editor:anim-pose-ik': {
        tabId: 'tab_ma_1',
        target: 'draft',
        clipName: 'slash',
        timeSec: 0.3,
        solvedBones: ['body', 'rightArm'],
        clampingWarnings: [],
        pelvisDeltaY: -1.5,
        summary: null
      },
      'studio-editor:anim-simulate-physics': {
        tabId: 'tab_ma_1',
        target: 'draft',
        clipName: 'slash',
        mode: 'obb_bounce',
        boneName: 'blade',
        startTimeSec: 0,
        endTimeSec: 1.2,
        apexTimeSec: 0.42,
        apexPos: [4, 22, 0],
        bounceTimestampsSec: [0.88],
        keyframeCount: 9,
        posTolerance: 0.15,
        rotToleranceDeg: 1.0,
        draftSummary: null
      }
    })

    const poseRes = await run(
      'studio_anim_pose_ik',
      {
        tabId: 'tab_ma_1',
        timeSec: 0.3,
        chest: { mode: 'chest_move', targetWorld: [0, 18, 4] },
        limbs: [{ chain: 'arm_r', targetWorld: [8, 16, 10] }],
        groundFeet: true
      },
      call
    )
    expect(isOk(poseRes)).toBe(true)
    expect(calls[0]?.[1]).toMatchObject({ tabId: 'tab_ma_1', target: 'draft', groundFeet: true })

    const physRes = await run(
      'studio_anim_simulate_physics',
      {
        tabId: 'tab_ma_1',
        mode: 'obb_bounce',
        boneName: 'blade',
        startPos: [0, 12, 0],
        targetPos: [20, 0, 0],
        restitution: 0.55
      },
      call
    )
    expect(isOk(physRes)).toBe(true)
    if (isOk(physRes)) {
      expect(physRes.value).toMatchObject({
        apexTimeSec: 0.42,
        bounceTimestampsSec: [0.88],
        keyframeCount: 9
      })
    }
    expect(calls[1]?.[1]).toMatchObject({ tabId: 'tab_ma_1', target: 'draft', mode: 'obb_bounce' })
  })

  it('studio_anim_draft_ops / studio_anim_checkpoint / studio_anim_rig_config 正确路由与校验必填字段', async () => {
    const { call, calls } = fakeCall({
      'studio-editor:anim-draft-preview': { tabId: 'tab_ma_1', hasDraft: true },
      'studio-editor:anim-draft-apply': { tabId: 'tab_ma_1', applied: true },
      'studio-editor:anim-draft-discard': { tabId: 'tab_ma_1', discarded: true },
      'studio-editor:checkpoint-create': { id: 'cp_1', label: 'before_ik', createdAt: 1 },
      'studio-editor:checkpoint-list': [{ id: 'cp_1', label: 'before_ik', createdAt: 1 }],
      'studio-editor:checkpoint-restore': { tabId: 'tab_ma_1' },
      'studio-editor:anim-rig-config': { tabId: 'tab_ma_1', poses: [] }
    })

    await run('studio_anim_draft_ops', { tabId: 'tab_ma_1', action: 'compare' }, call)
    await run(
      'studio_anim_draft_ops',
      { tabId: 'tab_ma_1', action: 'apply', overwrite: true },
      call
    )
    await run('studio_anim_draft_ops', { tabId: 'tab_ma_1', action: 'discard' }, call)
    expect(calls.slice(0, 3)).toEqual([
      ['studio-editor:anim-draft-preview', { tabId: 'tab_ma_1' }],
      [
        'studio-editor:anim-draft-apply',
        { tabId: 'tab_ma_1', overwrite: true, notifyRenderer: true }
      ],
      ['studio-editor:anim-draft-discard', { tabId: 'tab_ma_1', notifyRenderer: true }]
    ])

    const missingCp = await run(
      'studio_anim_checkpoint',
      { tabId: 'tab_ma_1', action: 'restore' },
      call
    )
    expect(isOk(missingCp)).toBe(false)
    if (!isOk(missingCp)) expect(missingCp.code).toBe('invalid_request')

    await run('studio_anim_checkpoint', { tabId: 'tab_ma_1', action: 'create', label: 'kp1' }, call)
    await run('studio_anim_checkpoint', { tabId: 'tab_ma_1', action: 'list' }, call)
    await run(
      'studio_anim_checkpoint',
      { tabId: 'tab_ma_1', action: 'restore', checkpointId: 'cp_1' },
      call
    )
    expect(calls[5]).toEqual([
      'studio-editor:checkpoint-restore',
      { tabId: 'tab_ma_1', checkpointId: 'cp_1', notifyRenderer: true }
    ])

    await run(
      'studio_anim_rig_config',
      {
        tabId: 'tab_ma_1',
        action: 'set_dqs_bend',
        bendPatch: {
          enabled: true,
          deformationMode: 'flexible_dqs',
          splitTorso: true,
          torsoSplitMode: 'three_seg'
        }
      },
      call
    )
    expect(calls[6]?.[0]).toBe('studio-editor:anim-rig-config')
  })

  it('studio_anim_validate_save 强制 confirmSave 双闸门、mcdkSaveId RE2 校验与 MCDK 热重载衔接', async () => {
    const calls: [string, unknown][] = []
    const call = (async (channel: string, req: unknown) => {
      calls.push([channel, req])
      if (channel === 'studio-editor:anim-validate-save') {
        const input = req as { readonly confirmSave?: boolean }
        return ok({
          tabId: 'tab_ma_1',
          validated: true,
          readyToSave: true,
          saved: Boolean(input.confirmSave),
          pendingDraft: !input.confirmSave,
          filesToWrite: ['animations/hero.animation.json'],
          issues: [],
          mcdkReloadTriggered: false
        })
      }
      return ok({ reloaded: true })
    }) as never

    const dryRun = await run('studio_anim_validate_save', { tabId: 'tab_ma_1' }, call)
    expect(isOk(dryRun)).toBe(true)
    if (isOk(dryRun)) {
      expect(dryRun.value).toMatchObject({ saved: false, pendingDraft: true })
    }
    expect(calls).toHaveLength(1)

    const saveTool = MCP_TOOLS.find((t) => t.name === 'studio_anim_validate_save')!
    expect(
      saveTool.schema.safeParse({
        tabId: 'tab_ma_1',
        confirmSave: true,
        mcdkSaveId: 'invalid-id'
      }).success
    ).toBe(false)

    const saved = await run(
      'studio_anim_validate_save',
      { tabId: 'tab_ma_1', confirmSave: true, includeDraft: true, mcdkSaveId: 's0123456789' },
      call
    )
    expect(isOk(saved)).toBe(true)
    if (isOk(saved)) {
      expect(saved.value).toMatchObject({ saved: true, mcdkReloadTriggered: true })
    }
    expect(calls[2]).toEqual(['testing:reload', { saveId: 's0123456789', kind: 'resources' }])

    const reloadFailCall = async (ch: string) => {
      if (ch === 'studio-editor:anim-validate-save') {
        return ok({
          tabId: 'tab_ma_1',
          validated: true,
          readyToSave: true,
          saved: true,
          pendingDraft: false,
          filesToWrite: ['animations/hero.animation.json'],
          issues: [],
          mcdkReloadTriggered: false
        })
      }
      return fail('unknown', 'MCDK not running', { code: 'save_not_running' })
    }
    const partialOk = await run(
      'studio_anim_validate_save',
      { tabId: 'tab_ma_1', confirmSave: true, mcdkSaveId: 's0123456789' },
      reloadFailCall as never
    )
    expect(isOk(partialOk)).toBe(true)
    if (isOk(partialOk)) {
      expect(partialOk.value).toMatchObject({
        saved: true,
        mcdkReloadTriggered: false,
        mcdkReloadError: 'MCDK not running'
      })
    }
  })

  it('studio_anim_sessions 与 studio_anim_open 校验必填参数与 IPC 路由', async () => {
    const { call, calls } = fakeCall({
      'studio-editor:anim-sessions': { windows: [], tabs: [] },
      'studio-editor:anim-open': {
        windowId: 'ew_1',
        tabId: 'tab_steve',
        filePath: 'builtin://steve',
        virtualBuiltin: true,
        mountedAnimPath: 'animations/hero.animation.json',
        clipNames: ['animation.hero.slash']
      }
    })
    await run('studio_anim_sessions', { projectId: 'proj_1' }, call)
    await run(
      'studio_anim_open',
      {
        projectId: 'proj_1',
        builtinVariant: 'steve',
        animationPath: 'animations/hero.animation.json'
      },
      call
    )
    expect(calls[0]).toEqual(['studio-editor:anim-sessions', { projectId: 'proj_1' }])
    expect(calls[1]).toEqual([
      'studio-editor:anim-open',
      {
        projectId: 'proj_1',
        builtinVariant: 'steve',
        animationPath: 'animations/hero.animation.json'
      }
    ])
  })

  it('createMcpServer + createToolHost 在 compact&scope=studio_anim 下仅直出 11 个 studio_anim 工具与 2 个元工具', async () => {
    const approvals = createApprovals({
      changed: vi.fn(),
      focus: () => {},
      timeoutMs: 1000,
      limit: 2
    })
    const host = createToolHost({
      tools: MCP_TOOLS,
      permission: (tool) => permissionOf(tool, {}),
      exposureMode: () => 'compact',
      approvals,
      identity: async () => null,
      ctx: { call: vi.fn() as never },
      record: vi.fn(),
      logger: { debug() {}, info() {}, warn() {}, error() {} }
    })
    const server = createMcpServer({
      info: mcpServerInfo('0.2.1-beta'),
      instructions: (session) =>
        instructionsForSession(parseSessionExposure(session.query, 'compact')),
      tools: (session) => host.list(session),
      callTool: (req) => host.call(req)
    })
    const scopedSession = {
      client: null,
      protocolVersion: null,
      query: { mode: 'compact', scope: 'studio_anim' }
    }
    const initResp = await server.handle(
      {
        kind: 'request',
        message: {
          id: 1,
          method: 'initialize',
          params: {
            protocolVersion: '2025-03-26',
            capabilities: {},
            clientInfo: { name: 'probe', version: '1' }
          }
        }
      },
      scopedSession
    )
    expect(initResp && 'result' in initResp).toBe(true)
    const instructions = (initResp as { readonly result: { readonly instructions: string } }).result
      .instructions
    expect(instructions).toContain('studio_anim_')
    expect(instructions).not.toContain('studio_ui_inspect')

    const listResp = await server.handle(
      { kind: 'request', message: { id: 2, method: 'tools/list', params: {} } },
      scopedSession
    )
    expect(listResp && 'result' in listResp).toBe(true)
    const names = (
      listResp as { readonly result: { readonly tools: readonly { readonly name: string }[] } }
    ).result.tools.map((t) => t.name)
    expect(names).toEqual([
      ...STUDIO_ANIM_NAMES,
      'workbench_tools_discover',
      'workbench_tool_invoke'
    ])
  })

  it('studio_anim_edit_timeline 拒绝负数、NaN 与超范围数值输入', () => {
    const editTool = MCP_TOOLS.find((t) => t.name === 'studio_anim_edit_timeline')!
    const badInputs = [
      {
        tabId: 't1',
        steps: [
          {
            op: 'set_keyframe',
            boneName: 'head',
            channel: 'rotation',
            timeSec: -0.1,
            value: [0, 0, 0]
          }
        ]
      },
      {
        tabId: 't1',
        steps: [
          {
            op: 'set_keyframe',
            boneName: 'head',
            channel: 'rotation',
            timeSec: 0,
            value: [NaN, 0, 0]
          }
        ]
      },
      {
        tabId: 't1',
        steps: [
          {
            op: 'set_keyframe',
            boneName: 'head',
            channel: 'rotation',
            timeSec: 3601,
            value: [0, 0, 0]
          }
        ]
      },
      { tabId: 't1', steps: [{ op: 'scale_speed', speedScale: 0 }] },
      { tabId: 't1', steps: [{ op: 'scale_speed', speedScale: 25 }] },
      { tabId: 't1', steps: [{ op: 'set_clip_meta', clipLengthSec: -1 }] }
    ]
    for (const input of badInputs) {
      expect(editTool.schema.safeParse(input).success).toBe(false)
    }
  })

  it('discoverSchema.group 描述与 MCP_TOOL_GROUPS 对齐，且 studio_ui_sessions 按域过滤窗口标签', async () => {
    const discover = META_TOOL_DESCRIPTORS.find((t) => t.name === DISCOVER_TOOL_NAME)!
    const descJson = JSON.stringify(discover.inputSchema)
    for (const g of MCP_TOOL_GROUPS) {
      expect(descJson).toContain(g)
    }

    const { call } = fakeCall({
      'studio-editor:list-sessions': {
        windows: [
          {
            windowId: 'w1',
            projectId: 'proj_alpha',
            projectName: 'ProjAlpha',
            activeTabId: 't_anim',
            tabIds: ['t_ui', 't_anim']
          }
        ],
        sessions: [
          { tabId: 't_ui', projectId: 'proj_alpha', kind: 'jsonui' },
          { tabId: 't_anim', projectId: 'proj_alpha', kind: 'model_anim' }
        ]
      }
    })
    const uiRes = await run('studio_ui_sessions', {}, call)
    expect(isOk(uiRes)).toBe(true)
    if (isOk(uiRes)) {
      const val = uiRes.value as {
        windows: { tabIds: string[]; activeTabId: string | null }[]
        sessions: { tabId: string }[]
      }
      expect(val.sessions.map((s) => s.tabId)).toEqual(['t_ui'])
      expect(val.windows[0]?.tabIds).toEqual(['t_ui'])
      expect(val.windows[0]?.activeTabId).toBeNull()
    }
  })
})
