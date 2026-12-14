/** 编辑器 · 模型动作（会话、检查、Contact Sheet 渲染与草稿/检查点/校验保存）。 */
import { z } from 'zod'
import { fail, isOk, ok } from '@workbench/shared'
import type { ToolContent } from '@workbench/mcp-server'
import { defineTool, richResult } from '../define'

export const animTabIdSchema = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .describe('模型/动作编辑标签页 ID（由 studio_anim_sessions 或 studio_anim_open 返回）')

export const studioAnimSessions = defineTool({
  name: 'studio_anim_sessions',
  group: 'studio_anim',
  risk: 'read',
  title: '列出模型与动作会话',
  description:
    '列出当前打开的 model_anim 编辑器窗口与标签页会话（文件路径、资产子模式、挂载的 .animation.json、脏状态、是否有未应用 draft、预览人偶与剪辑列表概览）。',
  input: {
    projectId: z.string().trim().min(1).max(64).optional().describe('可选，按项目 ID 筛选')
  },
  run: async (args, { call }) =>
    call('studio-editor:anim-sessions', {
      ...(args.projectId ? { projectId: args.projectId } : {})
    })
})

export const studioAnimOpen = defineTool({
  name: 'studio_anim_open',
  group: 'studio_anim',
  risk: 'local',
  title: '打开或预览模型动作',
  description:
    '打开或聚焦模型/动作文件标签页（支持 .geo.json / .animation.json / .animation_controllers.json / .bbmodel），也可不传路径直接以内置 steve/alex 标准人偶开启预览会话，或为已打开的模型标签页挂载指定 .animation.json。',
  input: {
    projectId: z.string().trim().min(1).max(64).describe('本地项目 ID'),
    filePath: z
      .string()
      .trim()
      .min(1)
      .max(1024)
      .optional()
      .describe('相对或绝对资产路径；省略且传 builtinVariant 时以内置人偶开启'),
    animationPath: z
      .string()
      .trim()
      .min(1)
      .max(1024)
      .optional()
      .describe('打开模型时同步挂载的 .animation.json 路径'),
    builtinVariant: z
      .enum(['steve', 'alex'])
      .optional()
      .describe('内置人偶预览变体（steve / alex）'),
    clipName: z.string().trim().min(1).max(128).optional().describe('打开后默认激活的动画剪辑名'),
    focus: z.boolean().optional().describe('是否聚焦编辑器窗口')
  },
  run: async (args, { call }) => call('studio-editor:anim-open', args)
})

export const studioAnimInspect = defineTool({
  name: 'studio_anim_inspect',
  group: 'studio_anim',
  risk: 'read',
  title: '检查骨骼语义与姿态 FK',
  description:
    '检查模型骨骼语义结构（Auto-Rig 角色映射）、3 段 DQS 弯折配置、战斗姿态基准（stanceBasePose）、剪辑关键帧与战斗帧窗口摘要、附着道具与挂载音效，并计算指定时刻 timeSec 下全部骨骼世界 FK 坐标与局部姿态；可选只读执行导出兼容性校验（includeValidation）。',
  input: {
    tabId: animTabIdSchema,
    target: z
      .enum(['live', 'draft'])
      .optional()
      .describe('默认自动：存在 draft 时优先读取 draft，也可显式指定 live/draft'),
    clipName: z.string().trim().min(1).max(128).optional().describe('指定检查的剪辑名'),
    timeSec: z.number().finite().min(0).max(3600).optional().describe('采样时刻（秒），默认 0'),
    includeTracks: z
      .boolean()
      .optional()
      .describe('是否返回关键帧通道详情（默认 false 只返回摘要防 token 膨胀）'),
    includeAllCubes: z.boolean().optional().describe('默认 false 裁剪 cube 列表以保持紧凑'),
    includeValidation: z.boolean().optional().describe('是否附带 Bedrock/Java 只读兼容性校验诊断')
  },
  run: async (args, { call }) => call('studio-editor:anim-inspect', args)
})

export const studioAnimRenderSheet = defineTool({
  name: 'studio_anim_render_sheet',
  group: 'studio_anim',
  risk: 'read',
  title: '渲染动作多视角预览图',
  description:
    '调度渲染器进程 WebGL2 离屏 FBO 多时刻 × 多视角（three_quarter / front / side / top）渲染当前动作 Contact Sheet PNG，并在 richResult 中同时回传图片块与数值化运动学诊断指标（双脚离地高度、关节限位越界、质心投影与支撑裕度）。',
  input: {
    tabId: animTabIdSchema,
    target: z
      .enum(['live', 'draft', 'overlay'])
      .optional()
      .describe(
        '默认 overlay（有草稿时同屏渲染 Live + 半透明 Draft 叠影），也可单独渲染 live 或 draft'
      ),
    clipName: z.string().trim().min(1).max(128).optional().describe('指定渲染的剪辑名'),
    timestamps: z
      .array(z.number().finite().min(0).max(3600))
      .min(1)
      .max(8)
      .optional()
      .describe('采样时刻列表（秒），默认按剪辑长度均分 4 帧'),
    views: z
      .array(z.enum(['three_quarter', 'front', 'side', 'top']))
      .min(1)
      .max(4)
      .optional()
      .describe('视角列表，默认 ["three_quarter", "front", "side"]'),
    cellWidth: z.number().int().min(128).max(512).optional().describe('单格宽（px），默认 256'),
    cellHeight: z.number().int().min(128).max(512).optional().describe('单格高（px），默认 256'),
    showGuides: z.boolean().optional().describe('是否显示地面网格与质心投影标记，默认 true')
  },
  async run(args, { call }) {
    const res = await call('studio-editor:anim-render-sheet', args)
    if (!isOk(res)) return res
    const { pngBase64, ...meta } = res.value
    const content: ToolContent[] = [
      { type: 'image', data: pngBase64, mimeType: 'image/png' },
      { type: 'text', text: JSON.stringify(meta, null, 2) }
    ]
    return ok(richResult(content))
  }
})

function summarizeAnimDraftCompare(val: {
  readonly baseAnimText: string | null
  readonly draftAnimText: string | null
  readonly baseSidecarJson: string | null
  readonly draftSidecarJson: string | null
}) {
  return {
    baseAnimChars: val.baseAnimText?.length ?? 0,
    draftAnimChars: val.draftAnimText?.length ?? 0,
    baseSidecarChars: val.baseSidecarJson?.length ?? 0,
    draftSidecarChars: val.draftSidecarJson?.length ?? 0
  }
}

export const studioAnimDraftOps = defineTool({
  name: 'studio_anim_draft_ops',
  group: 'studio_anim',
  risk: 'local',
  title: '管理动作草稿提案',
  description:
    '管理当前 model_anim 会话的独立草稿提案：compare（返回 Live vs Draft 逐骨骼关键帧/战斗帧/Sidecar 差异及 baseChanged 状态）、apply（原子提交到 Live 画布并入撤销栈）或 discard（丢弃草稿并清除视口叠影）。',
  input: {
    tabId: animTabIdSchema,
    action: z.enum(['compare', 'apply', 'discard']).describe('草稿操作：compare / apply / discard'),
    overwrite: z.boolean().optional().describe('当 baseChanged=true 时必须传 true 才覆盖应用')
  },
  async run(args, { call }) {
    if (args.action === 'discard') {
      return call('studio-editor:anim-draft-discard', { tabId: args.tabId, notifyRenderer: true })
    }
    if (args.action === 'apply') {
      const ov = args.overwrite !== undefined ? { overwrite: args.overwrite } : {}
      return call('studio-editor:anim-draft-apply', {
        tabId: args.tabId,
        ...ov,
        notifyRenderer: true
      })
    }
    const res = await call('studio-editor:anim-draft-preview', { tabId: args.tabId })
    if (!isOk(res)) return res
    const {
      baseAnimText: _b,
      draftAnimText: _d,
      baseSidecarJson: _bs,
      draftSidecarJson: _ds,
      ...rest
    } = res.value
    return ok({ ...rest, ...summarizeAnimDraftCompare(res.value) })
  }
})

export const studioAnimCheckpoint = defineTool({
  name: 'studio_anim_checkpoint',
  group: 'studio_anim',
  risk: 'local',
  title: '管理动作会话检查点',
  description:
    '创建、列出或一键回滚模型/动作会话检查点快照（含剪辑文本、mountedAnim 文本与 rigSidecar 状态）。',
  input: {
    tabId: animTabIdSchema,
    action: z.enum(['create', 'list', 'restore']).describe('操作类型：create / list / restore'),
    label: z.string().trim().min(1).max(80).optional().describe('create 时的检查点名称'),
    checkpointId: z.string().trim().min(1).max(64).optional().describe('restore 时的检查点 ID')
  },
  async run(args, { call }) {
    if (args.action === 'create') {
      return call('studio-editor:checkpoint-create', {
        tabId: args.tabId,
        ...(args.label ? { label: args.label } : {})
      })
    }
    if (args.action === 'list') {
      return call('studio-editor:checkpoint-list', { tabId: args.tabId })
    }
    if (!args.checkpointId) {
      return fail('invalid', 'action=restore 缺少必填字段 checkpointId', {
        code: 'invalid_request'
      })
    }
    return call('studio-editor:checkpoint-restore', {
      tabId: args.tabId,
      checkpointId: args.checkpointId,
      notifyRenderer: true
    })
  }
})

export const studioAnimValidateSave = defineTool({
  name: 'studio_anim_validate_save',
  group: 'studio_anim',
  risk: 'write',
  title: '校验并保存动作会话',
  description:
    '对当前动作与骨骼配置执行 Bedrock / Java（GeckoLib 4 / PlayerAnimator）规范兼容性校验；confirmSave=false（默认）仅返回校验报告与待写盘清单；confirmSave=true 执行原子写盘并可选触发 MCDK 热重载。',
  input: {
    tabId: animTabIdSchema,
    targetPlatform: z
      .enum(['bedrock', 'geckolib4', 'player_animator', 'all'])
      .optional()
      .describe('校验目标平台，默认 bedrock'),
    confirmSave: z
      .boolean()
      .default(false)
      .describe('false 仅做干跑校验并返回待落盘清单；true 执行原子写盘'),
    includeDraft: z
      .boolean()
      .optional()
      .describe('若存在未应用 draft，传 true 会先自动应用 draft 再保存；默认 false 拦截提醒'),
    overwrite: z
      .boolean()
      .optional()
      .describe('当草稿基准自预览后发生变更（baseChanged=true）时，传 true 确认覆盖保存'),
    mcdkSaveId: z
      .string()
      .regex(/^s[0-9a-f]{10}$/)
      .optional()
      .describe('保存成功后可选触发对应运行中 MCDK 测试存档的 resources 动态重载')
  },
  async run(args, { call }) {
    const res = await call('studio-editor:anim-validate-save', {
      tabId: args.tabId,
      ...(args.targetPlatform ? { targetPlatform: args.targetPlatform } : {}),
      confirmSave: args.confirmSave,
      ...(args.includeDraft !== undefined ? { includeDraft: args.includeDraft } : {}),
      ...(args.overwrite !== undefined ? { overwrite: args.overwrite } : {}),
      ...(args.mcdkSaveId ? { mcdkSaveId: args.mcdkSaveId } : {})
    })
    if (!isOk(res) || !res.value.saved || !args.mcdkSaveId) return res
    const reloaded = await call('testing:reload', { saveId: args.mcdkSaveId, kind: 'resources' })
    return ok({
      ...res.value,
      mcdkReloadTriggered: isOk(reloaded),
      ...(isOk(reloaded) ? {} : { mcdkReloadError: reloaded.message })
    })
  }
})
