/** 应用重启后接回仍在运行的测试：按存档所属的项目查询 MCDK 会话，把还在运行的重新登记为实例。 */
import { isOk } from '@workbench/shared'
import { SHARED_SESSION, sessionOf } from '../testing.isolation'
import { openLogWriter } from './logs.files'
import { mcdkProjectOf } from '../testing.paths'
import type { McdkCliPort, SessionPort } from '../testing.ports'
import type { TestSave } from '../testing.schema'
import { openSaves, type TestingCtx } from '../testing.ctx'

const ALIVE = new Set(['process_started', 'game_ready', 'game_unavailable'])

/** 会话对应的存档：default 会话属于这个项目最近启动的不隔离存档。 */
function saveOf(saves: readonly TestSave[], name: string): TestSave | undefined {
  if (name !== SHARED_SESSION) return saves.find((s) => sessionOf(s) === name)
  return saves
    .filter((s) => s.isolation === 'none')
    .sort((a, b) => (b.lastLaunchedAt ?? 0) - (a.lastLaunchedAt ?? 0))[0]
}

interface ProjectSaves {
  readonly cli: McdkCliPort
  /** 同一项目的存档。 */
  readonly saves: readonly TestSave[]
  readonly logsOf: (projectId: string, saveId: string) => string
}

async function adoptProject(ctx: TestingCtx, { cli, saves, logsOf }: ProjectSaves): Promise<void> {
  const projectId = saves[0]?.projectId ?? ''
  const packs = await ctx.deps.projects.packsOf(projectId)
  if (!isOk(packs)) return
  const project = mcdkProjectOf(packs.value.dir)
  const listed = await cli.ps(project)
  if (!isOk(listed)) return
  for (const session of listed.value.filter((s: SessionPort) => ALIVE.has(s.state))) {
    const save = saveOf(saves, session.name)
    if (!save || ctx.registry.liveOf(save.id)) continue
    const startedAt = Date.now()
    ctx.registry.addLive({
      id: `${save.id}-${startedAt}`,
      kind: 'live',
      projectId,
      projectName: packs.value.name,
      saveId: save.id,
      saveName: save.name,
      startedAt,
      target: { project, session: session.name },
      writer: await openLogWriter(logsOf(projectId, save.id), startedAt),
      devpackPath: save.devpackPath,
      devpackVersion: save.devpackVersion,
      isolation: save.isolation,
      gamePid: session.gamePid ?? null
    })
  }
}

export async function adoptRunning(ctx: TestingCtx): Promise<void> {
  if (ctx.deps.platform !== 'win32') return
  const opened = await openSaves(ctx)
  if (!isOk(opened)) return
  const cli = await ctx.deps.mcdk.cli()
  if (!isOk(cli)) return
  const saves = (await opened.value.store.read()).saves
  for (const projectId of new Set(saves.map((s) => s.projectId))) {
    const group = saves.filter((s) => s.projectId === projectId)
    await adoptProject(ctx, { cli: cli.value, saves: group, logsOf: opened.value.paths.logs })
  }
}
