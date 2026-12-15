import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ok } from '@workbench/shared'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createJsonStore } from '../../../infra/json-store'
import type { TestingDeps } from '../testing.ports'
import { emptySavesFile, savesFileSchema } from '../testing.schema'
import { adoptRunning } from './logs.adopt'
import { createRegistry } from './logs.registry'

const PROJECT = '01M8730XEW4C865XVQ1J197WHP'
const logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }

let root = ''
afterEach(async () => {
  if (root) await rm(root, { recursive: true, force: true })
  root = ''
})

describe('日志登记表与会话接回 gamePid', () => {
  it('update 在 state 与 readyCount 未变但 gamePid 变化时触发更新并推送变更', async () => {
    const cli = {
      run: vi.fn(),
      ps: vi.fn(async () =>
        ok([
          {
            name: 'nw-s1',
            state: 'process_started',
            readyCount: 0,
            gamePid: 4321,
            laneRoot: '',
            worldFolderName: ''
          }
        ])
      ),
      call: vi.fn(),
      stop: vi.fn(),
      laneRemove: vi.fn()
    }
    const publish = vi.fn()
    const registry = createRegistry({
      cli: async () => ok(cli),
      publish,
      logger,
      onEnded: vi.fn()
    })
    const source = registry.addLive({
      id: 'i1',
      kind: 'live',
      projectId: PROJECT,
      projectName: '项目',
      saveId: 's1111111111',
      saveName: '存档',
      startedAt: 1,
      target: { project: 'D:/p', session: 'nw-s1' },
      writer: null,
      gamePid: null
    })
    publish.mockClear()
    await registry.tick(true)
    expect(source.gamePid).toBe(4321)
    expect(publish).toHaveBeenCalledWith('testing:changed', { projectId: PROJECT })
  })

  it('adoptRunning 接回运行中会话时同步 gamePid 与隔离方式', async () => {
    root = await mkdtemp(join(tmpdir(), 'nw-adopt-pid-'))
    const storeRoot = join(root, 'store')
    const savesFile = join(storeRoot, 'testing', 'saves.json')
    const store = createJsonStore({
      file: savesFile,
      schema: savesFileSchema,
      defaults: emptySavesFile,
      logger
    })
    await store.write({
      version: 2,
      saves: [
        {
          id: 's0123456789',
          projectId: PROJECT,
          name: '接回存档',
          isolation: 'full',
          options: {
            gameMode: 'creative',
            worldType: 'flat',
            seed: 1,
            cheats: true,
            keepInventory: true,
            daylightCycle: true,
            weatherCycle: true
          },
          resetWorld: false,
          devpackVersion: '3.10',
          devpackPath: null,
          extraProjectIds: [],
          createdAt: 1,
          lastLaunchedAt: 2,
          lastError: null
        }
      ]
    })
    const cli = {
      run: vi.fn(),
      ps: vi.fn(async () =>
        ok([
          {
            name: 'nw-s0123456789',
            state: 'game_ready',
            readyCount: 1,
            gamePid: 9876,
            laneRoot: '',
            worldFolderName: ''
          }
        ])
      ),
      call: vi.fn(),
      stop: vi.fn(),
      laneRemove: vi.fn()
    }
    const projectDir = join(root, 'proj')
    await mkdir(projectDir, { recursive: true })
    await writeFile(join(projectDir, 'manifest.json'), '{}')
    const deps = {
      platform: 'win32',
      gameData: null,
      storage: { root: async () => ok(storeRoot), overrides: async () => ({}) },
      openStore: () => store,
      projects: {
        packsOf: async () => ok({ id: PROJECT, name: '项目', dir: projectDir, packs: [] })
      },
      mcdk: { cli: async () => ok(cli) }
    } as unknown as TestingDeps
    const registry = createRegistry({
      cli: async () => ok(cli),
      publish: vi.fn(),
      logger,
      onEnded: vi.fn()
    })
    await adoptRunning({ deps, registry })
    const adopted = registry.liveOf('s0123456789')
    expect(adopted?.gamePid).toBe(9876)
    expect(adopted?.isolation).toBe('full')
  })
})
