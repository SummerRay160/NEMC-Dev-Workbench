/** studio-editor 会话安全、草稿无头文字渲染、跨项目合页隔离与跨文件防死锁单测。 */
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createJsonUiEngineHost, type RenderSceneOptions } from '@etrnex-studio/jsonui-engine'
import { isOk, ok } from '@workbench/shared'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { FileWatcherPort } from '../../infra/file-watcher'
import type { EditorWindowsPort } from './studio-editor.ports'
import { createStudioEditorService } from './studio-editor.service'

const dirs: string[] = []

function makeProject(name: string) {
  const dir = mkdtempSync(join(tmpdir(), `nw-sess-${name}-`))
  dirs.push(dir)
  const uiDir = join(dir, 'resource_pack', 'ui')
  mkdirSync(uiDir, { recursive: true })
  const uiFile = join(uiDir, 'DemoUI.json')
  writeFileSync(
    uiFile,
    JSON.stringify(
      {
        namespace: 'DemoUI',
        main: {
          type: 'panel',
          size: [200, 120],
          controls: [{ title: { type: 'label', text: 'Hello World', size: [120, 20] } }]
        }
      },
      null,
      2
    )
  )
  const commonFile = join(uiDir, 'Common.json')
  writeFileSync(
    commonFile,
    JSON.stringify(
      {
        namespace: 'Common',
        btn: { type: 'panel', size: [80, 24], controls: [] }
      },
      null,
      2
    )
  )
  return { id: `proj_${name}`, name, dir, uiFile, commonFile }
}

function makeService(projects: Record<string, ReturnType<typeof makeProject>>) {
  const host = createJsonUiEngineHost()
  const renderCalls: RenderSceneOptions[] = []
  const openExternalCalls: string[] = []
  const closedWindows: string[] = []
  const windows: EditorWindowsPort = {
    open: () => undefined,
    focus: () => true,
    close: (id) => closedWindows.push(id),
    send: () => undefined,
    onClosed: () => () => undefined,
    setDirtyChecker: () => undefined,
    closeAll: () => undefined
  }
  const watcher: FileWatcherPort = {
    watchDir: () => () => undefined,
    markSelfWrite: () => undefined,
    dispose: () => undefined
  }
  const service = createStudioEditorService({
    windows,
    worker: {
      renderScene: async (opts) => {
        renderCalls.push(opts)
        return host.renderScene(opts)
      },
      invalidatePack: async (root) => host.invalidatePack(root),
      dispose: () => undefined
    },
    watcher,
    projectOf: async (id) => {
      const p = projects[id]!
      return ok({
        id: p.id,
        name: p.name,
        dir: p.dir,
        packs: [{ kind: 'resource' as const, path: join(p.dir, 'resource_pack'), name: 'RP' }]
      })
    },
    currentDevPackPath: async () => null,
    openPath: async (fp) => {
      openExternalCalls.push(fp)
    },
    revealPath: () => undefined,
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }
  })
  return { service, renderCalls, openExternalCalls, closedWindows }
}

afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true })
})

describe('studio-editor sessions safety & draft preview regressions', () => {
  it('passes includeHeadlessLabels=true to both live and draft preview renders and tracks baseChanged', async () => {
    const p1 = makeProject('draft-labels')
    const { service, renderCalls } = makeService({ [p1.id]: p1 })
    const opened = await service.openProject({ projectId: p1.id, filePath: p1.uiFile })
    expect(isOk(opened)).toBe(true)
    if (!isOk(opened)) return
    const tabId = opened.value.tabId!

    await service.mutateJsonUi({
      tabId,
      target: 'draft',
      mutation: { kind: 'add', parentPath: '/main', controlType: 'label' }
    })

    renderCalls.length = 0
    const preview1 = await service.draftPreview({ tabId, width: 320, height: 180 })
    expect(isOk(preview1)).toBe(true)
    if (!isOk(preview1)) return
    expect(preview1.value.hasDraft).toBe(true)
    expect(preview1.value.baseChanged).toBe(false)
    expect(renderCalls).toHaveLength(2)
    expect(renderCalls.every((c) => c.includeHeadlessLabels === true)).toBe(true)

    // 修改 live 画布后，草稿预览应标记 baseChanged=true
    await service.mutateJsonUi({
      tabId,
      target: 'live',
      mutation: { kind: 'add', parentPath: '/main', controlType: 'image' }
    })
    const preview2 = await service.draftPreview({ tabId, width: 320, height: 180 })
    expect(isOk(preview2)).toBe(true)
    if (isOk(preview2)) expect(preview2.value.baseChanged).toBe(true)
  })

  it('filters peers to same project and rejects cross-project mergeTab', async () => {
    const p1 = makeProject('p1')
    const p2 = makeProject('p2')
    const { service } = makeService({ [p1.id]: p1, [p2.id]: p2 })

    const w1 = await service.openProject({ projectId: p1.id, filePath: p1.uiFile })
    const w2 = await service.openProject({ projectId: p2.id, filePath: p2.uiFile })
    expect(isOk(w1) && isOk(w2)).toBe(true)
    if (!isOk(w1) || !isOk(w2)) return

    const st1 = await service.windowState(w1.value.windowId)
    expect(isOk(st1)).toBe(true)
    if (isOk(st1)) expect(st1.value.peers).toHaveLength(0)

    const crossMerge = await service.mergeTab({
      fromWindowId: w1.value.windowId,
      toWindowId: w2.value.windowId,
      tabId: w1.value.tabId!
    })
    expect(isOk(crossMerge)).toBe(false)
  })

  it('handles case-variant targetFile on Windows and cross-file targetFile without deadlock', async () => {
    const p1 = makeProject('target-file')
    const { service } = makeService({ [p1.id]: p1 })
    const opened = await service.openProject({ projectId: p1.id, filePath: p1.uiFile })
    expect(isOk(opened)).toBe(true)
    if (!isOk(opened)) return
    const tabId = opened.value.tabId!

    // 同文件仅大小写不同（Windows 常见），不应自锁
    const sameFileCased = process.platform === 'win32' ? p1.uiFile.toUpperCase() : p1.uiFile
    const sameRes = await service.mutateJsonUi({
      tabId,
      targetFile: sameFileCased,
      mutation: { kind: 'add', parentPath: '/main', controlType: 'panel' }
    })
    expect(isOk(sameRes)).toBe(true)

    // 跨文件并发修改不发生 AB-BA 死锁
    const otherTab = await service.openFile({
      windowId: opened.value.windowId,
      projectId: p1.id,
      filePath: p1.commonFile
    })
    expect(isOk(otherTab)).toBe(true)
    if (!isOk(otherTab)) return

    const [m1, m2] = await Promise.all([
      service.mutateJsonUi({
        tabId,
        targetFile: p1.commonFile,
        mutation: { kind: 'add', parentPath: '/btn', controlType: 'label' }
      }),
      service.mutateJsonUi({
        tabId: otherTab.value.tabId,
        targetFile: p1.uiFile,
        mutation: { kind: 'add', parentPath: '/main', controlType: 'image' }
      })
    ])
    expect(isOk(m1) && isOk(m2)).toBe(true)
  })

  it('rejects dangerous executable extensions in openExternal', async () => {
    const p1 = makeProject('ext-guard')
    const scriptFile = join(p1.dir, 'run.ps1')
    const jsonFile = join(p1.dir, 'config.json')
    writeFileSync(scriptFile, 'Write-Host hi')
    writeFileSync(jsonFile, '{}')
    const { service, openExternalCalls } = makeService({ [p1.id]: p1 })

    const blocked = await service.openExternal({ projectId: p1.id, filePath: scriptFile })
    expect(isOk(blocked)).toBe(false)
    expect(openExternalCalls).toHaveLength(0)

    const allowed = await service.openExternal({ projectId: p1.id, filePath: jsonFile })
    expect(isOk(allowed)).toBe(true)
    expect(openExternalCalls).toHaveLength(1)
  })
})
