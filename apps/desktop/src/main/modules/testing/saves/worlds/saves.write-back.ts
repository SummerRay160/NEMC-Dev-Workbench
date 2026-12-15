/**
 * 把测试存档的世界写回项目（世界类项目）：替换项目世界的 db/、level.dat 与 level.dat_old；
 * 包、包列表、levelname.txt 与世界图标以项目为准，世界名称改回项目的（开发测试 §8.1）。
 */
import { copyFile, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { editLevelDat } from '@workbench/workspace-core'
import { fail, isOk, ok, type Result } from '@workbench/shared'
import { pathExists } from '../../../../infra/fs-probe'
import { copyTree, removeTree } from '../../../../infra/fs-tree'
import { worldDirOf } from '../../testing.isolation'
import type { TestingPaths } from '../../testing.paths'
import type { ProjectPacksPort, TestingPluginsPort } from '../../testing.ports'
import type { TestSave } from '../../testing.schema'
import { readRuntimePlugins } from '../saves.plugins'

const LEVEL_FILES = ['level.dat', 'level.dat_old'] as const

export interface WriteBackInput {
  readonly project: ProjectPacksPort
  readonly plugins?: TestingPluginsPort
  readonly confirmMutating?: boolean
}

async function checkMutatingPlugins(
  paths: TestingPaths,
  save: TestSave,
  input: { readonly plugins?: TestingPluginsPort; readonly confirmMutating?: boolean }
): Promise<Result<null>> {
  const ledger = await readRuntimePlugins(paths.saveDir(save.projectId, save.id))
  const ledgerMutating = (ledger?.mutatingPluginIds.length ?? 0) > 0
  let portMutating = false
  if (input.plugins) {
    const res = await input.plugins.notifyBeforeWriteBack({
      projectId: save.projectId,
      saveId: save.id,
      usedPluginIds: ledger?.injectedPlugins,
      confirmMutating: input.confirmMutating
    })
    if (!isOk(res)) return res
    portMutating = res.value.hasMutatingPlugin
  }
  if ((ledgerMutating || portMutating) && !input.confirmMutating) {
    return fail('invalid', '该测试存档使用过会修改世界状态的插件辅助包，请确认后再写回项目', {
      code: 'testing_write_back_mutating'
    })
  }
  return ok(null)
}

export async function writeBackWorld(
  paths: TestingPaths,
  save: TestSave,
  projectOrInput: ProjectPacksPort | WriteBackInput
): Promise<Result<null>> {
  const opts = 'dir' in projectOrInput ? { project: projectOrInput } : projectOrInput
  const { project } = opts
  if (!project.world) {
    return fail('invalid', '只有带世界的地图与联机大厅可以写回', { code: 'not_world_project' })
  }
  const source = worldDirOf(paths, save)
  if (!source || !(await pathExists(join(source, 'level.dat')))) {
    return fail('invalid', '游戏还没有创建这个测试世界', { code: 'world_missing' })
  }
  const mutating = await checkMutatingPlugins(paths, save, opts)
  if (!isOk(mutating)) return mutating
  const target = join(project.dir, ...project.world.split('/'))
  await removeTree(join(target, 'db'))
  await copyTree(join(source, 'db'), join(target, 'db'))
  for (const name of LEVEL_FILES) {
    if (await pathExists(join(source, name))) await copyFile(join(source, name), join(target, name))
  }
  // 世界名称以项目的 levelname.txt 为准
  const levelName = (await readFile(join(target, 'levelname.txt'), 'utf8').catch(() => '')).trim()
  if (levelName) {
    const bytes = await readFile(join(target, 'level.dat'))
    const renamed = editLevelDat(bytes, { name: levelName.split(/\r?\n/)[0] ?? levelName })
    if (renamed) {
      for (const name of LEVEL_FILES) await writeFile(join(target, name), renamed)
    }
  }
  return ok(null)
}
