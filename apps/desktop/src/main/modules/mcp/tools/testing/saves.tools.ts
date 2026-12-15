/** 开发测试的存档：列出、启动（新建或再次启动）、停止、动态重载、快照与删除；都作用于工作台自己的测试存档。 */
import { z } from 'zod'
import { fail, isOk, mapOk, ok, type Result } from '@workbench/shared'
import type {
  TestingOverview,
  TestLaunchInput,
  TestSaveView
} from '../../../../../shared/dto/testing'
import { defaultWorldOptions, relaunchInput, uniqueName } from '../../../../../shared/test-save'
import { defineTool, type ToolContext } from '../define'
import { omit } from '../views'

const saveId = z
  .string()
  .regex(/^s[0-9a-f]{10}$/)
  .describe('测试存档 ID（testing_saves 返回的 id）')
const projectId = z.string().min(1).max(64).describe('项目 ID')

const saveOf = (s: TestSaveView) => ({
  ...omit(s, ['iconUrl', 'snapshots']),
  snapshots: s.snapshots.map((snap) => snap.id)
})

const overviewOf = (o: TestingOverview) => ({
  ...omit(o, ['saves']),
  saves: o.saves.map(saveOf)
})

export const testingSaves = defineTool({
  name: 'testing_saves',
  group: 'testing',
  risk: 'read',
  title: '测试存档',
  description:
    '列出工作台的测试存档：ID、名称、隔离方式、世界设置、一起装载的项目、上次启动失败的原因、运行中的实例（状态 starting / ready / unavailable / exited、进入存档次数、错误行数）与快照。给出 projectId 时还返回 mcdkProject（MCDK 命令行的 --project），每个存档的 mcdkSession 是 --session；本服务没有的 MCDK 能力（截图、模拟输入、等待条件）用 `mcdk call <工具> --project <mcdkProject> --session <mcdkSession>`。',
  input: { projectId: projectId.optional().describe('只看这个项目；省略时列出全部项目的存档') },
  run: async (args, { call }) =>
    mapOk(await call('testing:overview', { projectId: args.projectId ?? null }), overviewOf)
})

const launchInput = {
  projectId,
  saveId: saveId.optional().describe('再次启动已有存档（沿用它原来的设置）；省略时新建'),
  name: z.string().min(1).max(60).optional().describe('新建时的名称，重名时自动加序号'),
  isolation: z
    .enum(['full', 'worlds', 'none'])
    .optional()
    .describe('新建时的隔离方式：full 完全隔离（默认）、worlds 只隔离存档与包、none 不隔离'),
  gameMode: z.enum(['survival', 'creative', 'adventure']).optional().describe('新建时的游戏模式'),
  worldType: z.enum(['infinite', 'flat', 'old']).optional().describe('新建时的世界类型'),
  extraProjectIds: z
    .array(z.string().min(1).max(64))
    .max(20)
    .optional()
    .describe('新建时一起装载的其他项目；省略时带上项目的前置'),
  safeMode: z
    .boolean()
    .optional()
    .describe('无插件安全启动：跳过全部插件附加包、MCDK 动态库、窗口覆盖与生命周期钩子')
}

type LaunchArgs = z.infer<z.ZodObject<typeof launchInput>>

async function inputFor(ctx: ToolContext, args: LaunchArgs): Promise<Result<TestLaunchInput>> {
  const overview = await ctx.call('testing:overview', { projectId: args.projectId })
  if (!isOk(overview)) return overview
  const { saves } = overview.value
  if (args.saveId) {
    const save = saves.find((s) => s.id === args.saveId)
    return save
      ? ok({
          ...relaunchInput(save),
          ...(args.safeMode !== undefined ? { safeMode: args.safeMode } : {})
        })
      : fail('invalid', '这个项目没有这个测试存档', { code: 'unknown_save' })
  }
  const detail = await ctx.call('projects:peek', { id: args.projectId })
  if (!isOk(detail)) return detail
  const options = defaultWorldOptions()
  return ok({
    projectId: args.projectId,
    saveId: null,
    name: uniqueName(saves, args.name ?? 'Agent 测试'),
    isolation: args.isolation ?? 'full',
    options: {
      ...options,
      gameMode: args.gameMode ?? options.gameMode,
      worldType: args.worldType ?? options.worldType
    },
    resetWorld: false,
    extraProjectIds: args.extraProjectIds ?? [...detail.value.testWith],
    devpackPath: null,
    ...(args.safeMode !== undefined ? { safeMode: args.safeMode } : {})
  })
}

export const testingLaunch = defineTool({
  name: 'testing_launch',
  group: 'testing',
  risk: 'local',
  title: '启动测试',
  description:
    '用默认开发包启动一个测试存档（由 MCDK 以隔离会话运行，项目与前置的包会装进去）。同一个存档已在运行时直接返回。启动是异步的：之后用 testing_saves 看实例状态，ready 表示已进入存档，此时才能执行代码与重载；用 testing_logs 看日志。一轮修改与验证中复用同一个存档，不要每次都新建或重启。',
  input: launchInput,
  async run(args, ctx) {
    const input = await inputFor(ctx, args)
    if (!isOk(input)) return input
    return mapOk(await ctx.call('testing:launch', input.value), saveOf)
  }
})

export const testingStop = defineTool({
  name: 'testing_stop',
  group: 'testing',
  risk: 'local',
  title: '停止测试',
  description:
    '结束测试存档正在运行的游戏（直接结束进程，不走游戏的正常保存）。整轮工作完成后再停，不要每次小改动都重启。',
  input: { saveId },
  run: async ({ saveId: id }, { call }) => call('testing:stop', { saveId: id })
})

export const testingReload = defineTool({
  name: 'testing_reload',
  group: 'testing',
  risk: 'local',
  title: '动态重载',
  description:
    '在运行中的测试里重载：scripts 重载改过的 Python 脚本（返回重载与失败的模块）；resources 重新进入存档以重载 JSON、贴图等资源（之后用 testing_saves 确认 readyCount 增加）；shaders、materials、particles 按文件重载资源包里的着色器、材质与粒子。',
  input: {
    saveId,
    kind: z.enum(['scripts', 'resources', 'shaders', 'materials', 'particles']).describe('重载什么')
  },
  run: async (args, { call }) => call('testing:reload', { saveId: args.saveId, kind: args.kind })
})

export const testingSnapshot = defineTool({
  name: 'testing_snapshot',
  group: 'testing',
  risk: 'local',
  title: '创建快照',
  description:
    '把测试存档的世界复制一份快照（游戏运行时不能做，先 testing_stop）。快照用来在破坏性测试前保存现场。',
  input: { saveId },
  run: async ({ saveId: id }, { call }) => call('testing:snapshot', { saveId: id })
})

export const testingRestore = defineTool({
  name: 'testing_restore',
  group: 'testing',
  risk: 'write',
  restricted: true,
  title: '恢复快照',
  description:
    '用快照整体替换测试存档的世界（当前世界的改动会丢失；游戏运行时不能做）。只在用户要求时使用。',
  input: {
    saveId,
    snapshotId: z
      .string()
      .regex(/^\d{8}-\d{6}$/)
      .describe('快照 ID（testing_saves 中存档的 snapshots）')
  },
  run: async (args, { call }) =>
    call('testing:restore', { saveId: args.saveId, snapshotId: args.snapshotId })
})

export const testingDelete = defineTool({
  name: 'testing_delete',
  group: 'testing',
  risk: 'write',
  restricted: true,
  title: '删除测试存档',
  description:
    '删除测试存档：世界、隔离目录与它的运行日志一起删除，不能撤销（项目源码不受影响）。只在用户明确要求时使用。',
  input: { saveId },
  run: async ({ saveId: id }, { call }) => call('testing:remove', { saveId: id })
})
