import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ok } from '@workbench/shared'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createLevelDat, parseLevelDat } from '@workbench/workspace-core'
import { worldDirOf } from '../../testing.isolation'
import type { TestingPaths } from '../../testing.paths'
import type { TestSave } from '../../testing.schema'
import { writeBackWorld } from './saves.write-back'

let root = ''
afterEach(async () => {
  if (root) await rm(root, { recursive: true, force: true })
  root = ''
})

const level = (name: string) =>
  createLevelDat({ name, gameType: 1, difficulty: 2, generator: 1, seed: 1n, now: 0, cheats: true })

function pathsIn(dir: string): TestingPaths {
  const lane = (projectId: string, saveId: string) =>
    join(dir, 'testing', projectId, saveId, 'lane')
  return {
    testingRoot: join(dir, 'testing'),
    savesFile: join(dir, 'saves.json'),
    gameData: null,
    projectDir: (projectId) => join(dir, 'testing', projectId),
    isCustom: () => false,
    saveDir: (projectId, saveId) => join(dir, 'testing', projectId, saveId),
    lane,
    logs: (projectId, saveId) => join(dir, 'logs', projectId, saveId),
    snapshots: (projectId, saveId) => join(dir, 'snap', projectId, saveId)
  }
}

describe('writeBackWorld', () => {
  it('用测试世界替换项目世界的 db/ 与 level.dat，世界名称保持项目的', async () => {
    root = await mkdtemp(join(tmpdir(), 'write-back-'))
    const paths = pathsIn(root)
    const save = { id: 's1', projectId: 'p1', isolation: 'full' } as TestSave
    const source = worldDirOf(paths, save) as string
    await mkdir(join(source, 'db'), { recursive: true })
    await writeFile(join(source, 'db', 'CURRENT'), 'new')
    await writeFile(join(source, 'level.dat'), level('测试世界'))
    const project = join(root, 'project')
    await mkdir(join(project, 'db'), { recursive: true })
    await writeFile(join(project, 'db', 'OLD'), 'old')
    await writeFile(join(project, 'level.dat'), level('项目世界'))
    await writeFile(join(project, 'levelname.txt'), '项目世界')
    const port = { id: 'p1', name: 'p', dir: project, packs: [], world: '.' }
    expect(await writeBackWorld(paths, save, port)).toMatchObject({ kind: 'ok' })
    expect(await readFile(join(project, 'db', 'CURRENT'), 'utf8')).toBe('new')
    await expect(readFile(join(project, 'db', 'OLD'))).rejects.toThrow()
    expect(parseLevelDat(await readFile(join(project, 'level.dat')))?.name).toBe('项目世界')
    expect(await writeBackWorld(paths, save, { ...port, world: null })).toMatchObject({
      code: 'not_world_project'
    })
  })

  it('使用过 mutating 辅助包且未确认时返回 testing_write_back_mutating，确认后放行', async () => {
    root = await mkdtemp(join(tmpdir(), 'write-back-mutating-'))
    const paths = pathsIn(root)
    const save = { id: 's1', projectId: 'p1', isolation: 'full' } as TestSave
    const source = worldDirOf(paths, save) as string
    await mkdir(join(source, 'db'), { recursive: true })
    await writeFile(join(source, 'db', 'CURRENT'), 'new')
    await writeFile(join(source, 'level.dat'), level('测试世界'))
    const project = join(root, 'project')
    await mkdir(join(project, 'db'), { recursive: true })
    await writeFile(join(project, 'level.dat'), level('项目世界'))
    const saveDir = paths.saveDir('p1', 's1')
    await mkdir(saveDir, { recursive: true })
    await writeFile(
      join(saveDir, 'runtime-plugins.json'),
      JSON.stringify({
        injectedPlugins: ['cinema-cap'],
        mutatingPluginIds: ['cinema-cap'],
        auxPacks: [],
        optionsTxtMarker: null
      })
    )
    const port = { id: 'p1', name: 'p', dir: project, packs: [], world: '.' }
    const notifyBeforeWriteBack = vi.fn(async () =>
      ok({ hasMutatingPlugin: true, mutatingPluginIds: ['cinema-cap'] })
    )
    const plugins = {
      getLaunchContributions: vi.fn(),
      notifyTestEnded: vi.fn(),
      notifyBeforeWriteBack
    }

    const blocked = await writeBackWorld(paths, save, { project: port, plugins })
    expect(blocked).toMatchObject({ kind: 'invalid', code: 'testing_write_back_mutating' })
    expect(notifyBeforeWriteBack).toHaveBeenCalledWith({
      projectId: 'p1',
      saveId: 's1',
      usedPluginIds: ['cinema-cap'],
      confirmMutating: undefined
    })

    const confirmed = await writeBackWorld(paths, save, {
      project: port,
      plugins,
      confirmMutating: true
    })
    expect(confirmed).toMatchObject({ kind: 'ok' })
    expect(await readFile(join(project, 'db', 'CURRENT'), 'utf8')).toBe('new')
  })
})
