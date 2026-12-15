/** 开发测试扩展与 MCDK 设置工具：仅创建/编辑存档、复制存档、写回项目世界、VS Code 调试配置、历史日志与 MCDK 选项。 */
import { z } from 'zod'
import { fail, isOk, mapOk, ok, type Result } from '@workbench/shared'
import type { McdkOptions } from '../../../../../shared/dto/mcdk'
import type { TestLaunchInput, TestSaveView } from '../../../../../shared/dto/testing'
import { defaultWorldOptions, relaunchInput, uniqueName } from '../../../../../shared/test-save'
import { defineTool, type ToolContext } from '../define'
import { omit } from '../views'

const projectId = z.string().min(1).max(64).describe('项目 ID')
const saveId = z
  .string()
  .regex(/^s[0-9a-f]{10}$/)
  .describe('测试存档 ID（testing_saves 返回的 id）')

const saveSummary = (s: TestSaveView) => ({
  ...omit(s, ['iconUrl', 'snapshots']),
  snapshots: s.snapshots.map((snap) => snap.id)
})

const saveInputSchema = {
  projectId,
  saveId: saveId.optional().describe('编辑已有测试存档时填写；省略时仅创建新存档（不启动游戏）'),
  name: z.string().trim().min(1).max(60).optional().describe('存档名称'),
  isolation: z
    .enum(['full', 'worlds', 'none'])
    .optional()
    .describe('仅新建时生效：full 完全隔离（默认）、worlds 存档隔离、none 不隔离'),
  gameMode: z.enum(['survival', 'creative', 'adventure']).optional(),
  worldType: z.enum(['infinite', 'flat', 'old']).optional(),
  seed: z.number().int().nullable().optional(),
  cheats: z.boolean().optional(),
  keepInventory: z.boolean().optional(),
  daylightCycle: z.boolean().optional(),
  weatherCycle: z.boolean().optional(),
  resetWorld: z.boolean().optional().describe('地图项目每次启动是否重置世界'),
  extraProjectIds: z.array(z.string().min(1).max(64)).max(20).optional()
}

type SaveArgs = z.infer<z.ZodObject<typeof saveInputSchema>>

function mergeWorldOptions(
  base: TestLaunchInput['options'],
  args: SaveArgs
): TestLaunchInput['options'] {
  return {
    gameMode: args.gameMode ?? base.gameMode,
    worldType: args.worldType ?? base.worldType,
    seed: args.seed !== undefined ? args.seed : base.seed,
    cheats: args.cheats ?? base.cheats,
    keepInventory: args.keepInventory ?? base.keepInventory,
    daylightCycle: args.daylightCycle ?? base.daylightCycle,
    weatherCycle: args.weatherCycle ?? base.weatherCycle
  }
}

async function buildSaveInput(ctx: ToolContext, args: SaveArgs): Promise<Result<TestLaunchInput>> {
  const overview = await ctx.call('testing:overview', { projectId: args.projectId })
  if (!isOk(overview)) return overview
  const { saves } = overview.value
  if (args.saveId) {
    const existing = saves.find((s) => s.id === args.saveId)
    if (!existing) return fail('invalid', '这个项目没有这个测试存档', { code: 'unknown_save' })
    const base = relaunchInput(existing)
    return ok({
      ...base,
      name: args.name ?? base.name,
      resetWorld: args.resetWorld ?? base.resetWorld,
      extraProjectIds: args.extraProjectIds ?? base.extraProjectIds,
      options: mergeWorldOptions(base.options, args)
    })
  }
  const detail = await ctx.call('projects:peek', { id: args.projectId })
  if (!isOk(detail)) return detail
  return ok({
    projectId: args.projectId,
    saveId: null,
    name: uniqueName(saves, args.name ?? 'Agent 测试'),
    isolation: args.isolation ?? 'full',
    options: mergeWorldOptions(defaultWorldOptions(), args),
    resetWorld: args.resetWorld ?? false,
    extraProjectIds: args.extraProjectIds ?? [...detail.value.testWith],
    devpackPath: null
  })
}

export const testingSave = defineTool({
  name: 'testing_save',
  group: 'testing',
  risk: 'local',
  title: '创建或编辑测试存档',
  description:
    '仅创建新的测试存档，或修改已有非地图测试存档的名称、世界规则与一起装载的项目（不启动游戏）。编辑时隔离方式保持不变；世界已创建时不能改世界类型与种子。',
  input: saveInputSchema,
  async run(args, ctx) {
    const input = await buildSaveInput(ctx, args)
    if (!isOk(input)) return input
    return mapOk(await ctx.call('testing:save', input.value), saveSummary)
  }
})

export const testingCopy = defineTool({
  name: 'testing_copy',
  group: 'testing',
  risk: 'local',
  title: '复制测试存档',
  description: '复制一个测试存档及其世界目录（游戏运行时不能做），生成新存档记录。',
  input: {
    saveId,
    suffix: z.string().trim().min(1).max(24).default('副本').describe('副本名称后缀')
  },
  run: async (args, { call }) =>
    mapOk(await call('testing:copy', { saveId: args.saveId, suffix: args.suffix }), saveSummary)
})

export const testingWriteBack = defineTool({
  name: 'testing_write_back',
  group: 'testing',
  risk: 'write',
  restricted: true,
  title: '测试世界写回项目',
  description:
    '把测试存档的运行时世界（db/、level.dat）写回地图或联机大厅项目的世界目录（游戏运行时不能做）。会覆盖项目内原世界，未开启“强制解禁权限”时不能设为允许；若存档使用过会修改世界状态的插件辅助包，需传 confirmMutating=true 确认。',
  input: {
    saveId,
    confirmMutating: z
      .boolean()
      .optional()
      .describe('存档曾使用会修改世界状态的插件辅助包时，传 true 确认写回')
  },
  run: async ({ saveId: id, confirmMutating }, { call }) =>
    call('testing:write-back', {
      saveId: id,
      ...(confirmMutating !== undefined ? { confirmMutating } : {})
    })
})

export const testingDebugConfig = defineTool({
  name: 'testing_debug_config',
  group: 'testing',
  risk: 'write',
  title: '写入 VS Code 调试配置',
  description:
    '按当前 MCDK 设置中的 ModPC 调试器端口，把 debugpy attach 配置写入项目的 .vscode/launch.json。',
  input: { projectId },
  run: async ({ projectId: id }, { call }) => call('testing:debug-config', { projectId: id })
})

export const testingLogHistory = defineTool({
  name: 'testing_log_history',
  group: 'testing',
  risk: 'read',
  title: '历史运行日志列表',
  description: '列出指定项目保存的历史测试日志文件（文件名、存档、启动时间与大小）。',
  input: { projectId },
  run: async ({ projectId: id }, { call }) => call('logs:history', { projectId: id })
})

export const mcdkOptions = defineTool({
  name: 'mcdk_options',
  group: 'testing',
  risk: 'read',
  title: '查看 MCDK 设置',
  description:
    '读取工作台全局 MCDK 启动设置（自动进服、后台模式、调试模组、热更新、窗口样式、实验性玩法、调试器与插件列表）。',
  input: {},
  run: async (_args, { call }) => call('mcdk:options', null)
})

const hotReloadPatch = z
  .object({
    mods: z.boolean().optional(),
    ui: z.boolean().optional(),
    shaders: z.boolean().optional(),
    materials: z.boolean().optional(),
    particles: z.boolean().optional()
  })
  .optional()

const debuggerPatch = z
  .object({
    modpc: z
      .object({
        enabled: z.boolean().optional(),
        port: z.number().int().min(1024).max(65535).optional()
      })
      .optional(),
    ptvsd: z
      .object({
        enabled: z.boolean().optional(),
        port: z.number().int().min(1024).max(65535).optional()
      })
      .optional()
  })
  .optional()

export const mcdkOptionsUpdate = defineTool({
  name: 'mcdk_options_update',
  group: 'testing',
  risk: 'write',
  title: '修改 MCDK 设置',
  description:
    '按字段局部修改工作台的全局 MCDK 启动设置（未传入的字段保持原值）。修改在下一次启动测试时生效。',
  input: {
    autoJoin: z.boolean().optional().describe('启动游戏后是否自动进入存档'),
    background: z.boolean().optional().describe('后台模式：游戏窗口不抢前台'),
    debugMod: z.boolean().optional().describe('是否附加 MCDK 调试模组'),
    hotReload: hotReloadPatch.describe('自动热更新各项开关'),
    playerName: z.string().trim().min(1).max(32).optional().describe('测试玩家名'),
    debuggers: debuggerPatch.describe('ModPC / ptvsd 调试器开关与端口')
  },
  async run(args, { call }) {
    const cur = await call('mcdk:options', null)
    if (!isOk(cur)) return cur
    const base = cur.value
    const next: McdkOptions = {
      ...base,
      autoJoin: args.autoJoin ?? base.autoJoin,
      background: args.background ?? base.background,
      debugMod: args.debugMod ?? base.debugMod,
      hotReload: { ...base.hotReload, ...args.hotReload },
      player: { ...base.player, name: args.playerName ?? base.player.name },
      debuggers: {
        modpc: { ...base.debuggers.modpc, ...args.debuggers?.modpc },
        ptvsd: { ...base.debuggers.ptvsd, ...args.debuggers?.ptvsd }
      }
    }
    return call('mcdk:options-update', next)
  }
})
