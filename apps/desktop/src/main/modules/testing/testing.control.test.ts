import { fail, ok } from '@workbench/shared'
import { describe, expect, it, vi } from 'vitest'
import { createRegistry } from './logs/logs.registry'
import { createTestingControl } from './testing.control'
import type { TestingCtx } from './testing.ctx'
import type { McdkCliPort, SessionPort } from './testing.ports'

const logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }

function createFixture() {
  const sessions = new Map<string, SessionPort[]>()
  const cli: McdkCliPort = {
    run: vi.fn(),
    ps: vi.fn(async (project) => ok(sessions.get(project) ?? [])),
    call: vi.fn(),
    stop: vi.fn(async (target) => {
      const list = sessions.get(target.project) ?? []
      sessions.set(
        target.project,
        list.map((s) => (s.name === target.session ? { ...s, state: 'exited', exitCode: 0 } : s))
      )
      return ok(null)
    }),
    laneRemove: vi.fn()
  }
  const registry = createRegistry({
    cli: async () => ok(cli),
    publish: vi.fn(),
    logger,
    onEnded: vi.fn()
  })
  const ctx = {
    deps: { mcdk: { cli: async () => ok(cli) } },
    registry
  } as unknown as TestingCtx
  return {
    sessions,
    cli,
    registry,
    control: createTestingControl(ctx, { waitStepMs: 5, waitRounds: 3 })
  }
}

function addInstance(
  fixture: ReturnType<typeof createFixture>,
  input: {
    readonly id: string
    readonly projectId: string
    readonly session: string
    readonly devpackPath?: string | null
    readonly devpackVersion?: string | null
  }
) {
  const project = `D:/p/${input.projectId}`
  fixture.sessions.set(project, [
    ...(fixture.sessions.get(project) ?? []),
    { name: input.session, state: 'game_ready', readyCount: 1, laneRoot: '', worldFolderName: '' }
  ])
  fixture.registry.addLive({
    id: input.id,
    kind: 'live',
    projectId: input.projectId,
    projectName: input.projectId,
    saveId: `s-${input.id}`,
    saveName: input.id,
    startedAt: 1,
    target: { project, session: input.session },
    writer: null,
    devpackPath: input.devpackPath,
    devpackVersion: input.devpackVersion
  })
}

describe('测试运行控制', () => {
  it('按项目或全局统计运行中的实例，无运行时 stopAll 直接成功', async () => {
    const fixture = createFixture()
    expect(fixture.control.hasRunning()).toBe(false)
    expect(fixture.control.runningCount()).toBe(0)
    expect(await fixture.control.stopAll()).toEqual(ok(null))
    expect(fixture.cli.stop).not.toHaveBeenCalled()

    addInstance(fixture, { id: 'i1', projectId: 'p1', session: 'nw-s1' })
    addInstance(fixture, { id: 'i2', projectId: 'p1', session: 'nw-s2' })
    addInstance(fixture, { id: 'i3', projectId: 'p2', session: 'nw-s3' })
    expect(fixture.control.hasRunning('p1')).toBe(true)
    expect(fixture.control.runningCount('p1')).toBe(2)
    expect(fixture.control.runningCount('p2')).toBe(1)
    expect(fixture.control.runningCount()).toBe(3)
    expect(fixture.control.hasRunning('p3')).toBe(false)
  })

  it('stopAll(projectId) 只停止该项目的实例并等待退出', async () => {
    const fixture = createFixture()
    addInstance(fixture, { id: 'i1', projectId: 'p1', session: 'nw-s1' })
    addInstance(fixture, { id: 'i2', projectId: 'p2', session: 'nw-s2' })

    const stopped = await fixture.control.stopAll('p1')
    expect(stopped.kind).toBe('ok')
    expect(fixture.cli.stop).toHaveBeenCalledOnce()
    expect(fixture.cli.stop).toHaveBeenCalledWith({ project: 'D:/p/p1', session: 'nw-s1' })
    expect(fixture.control.hasRunning('p1')).toBe(false)
    expect(fixture.control.hasRunning('p2')).toBe(true)

    const allStopped = await fixture.control.stopAll()
    expect(allStopped.kind).toBe('ok')
    expect(fixture.control.runningCount()).toBe(0)
  })

  it('实例未能按时退出时返回失败', async () => {
    const fixture = createFixture()
    addInstance(fixture, { id: 'i1', projectId: 'p1', session: 'nw-s1' })
    vi.mocked(fixture.cli.stop).mockResolvedValueOnce(
      fail('invalid', '停止失败', { code: 'mcdk_failed', params: { exitCode: '1', detail: '' } })
    )

    const result = await fixture.control.stopAll('p1')
    expect(result.kind).toBe('invalid')
    if (result.kind !== 'ok') expect(result.code).toBe('mcdk_failed')
  })

  it('runningDevpacks 返回运行中实例占用的开发包路径与版本，停止后清空', async () => {
    const fixture = createFixture()
    addInstance(fixture, {
      id: 'i1',
      projectId: 'p1',
      session: 'nw-s1',
      devpackPath: 'D:/devpacks/3.10.0.1',
      devpackVersion: '3.10.0.1'
    })
    addInstance(fixture, {
      id: 'i2',
      projectId: 'p2',
      session: 'nw-s2',
      devpackPath: null,
      devpackVersion: '3.9.0.1'
    })
    expect(fixture.control.runningDevpacks()).toEqual([
      { path: 'D:/devpacks/3.10.0.1', version: '3.10.0.1' },
      { path: null, version: '3.9.0.1' }
    ])
    await fixture.control.stopAll('p1')
    expect(fixture.control.runningDevpacks()).toEqual([{ path: null, version: '3.9.0.1' }])
  })
})
