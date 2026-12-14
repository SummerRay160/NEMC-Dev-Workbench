/** 战斗帧导出主进程单测：扩展名校验、帧区间校验、路径穿越与符号链接逃逸防护、IPC .strict() 校验。 */
import { mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createJsonUiEngineHost } from '@etrnex-studio/jsonui-engine'
import { isOk, ok } from '@workbench/shared'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { STUDIO_EDITOR_CHANNELS } from '../../../../shared/ipc/areas/studio-editor'
import type { FileWatcherPort } from '../../../infra/file-watcher'
import type { EditorWindowsPort } from '../../../windows/editor-windows'
import { studioEditorRoutes } from '../studio-editor.ipc'
import { createStudioEditorService } from '../studio-editor.service'

const tempRoots: string[] = []

function makeFixture() {
  const root = mkdtempSync(join(tmpdir(), 'nw-combat-exp-'))
  tempRoots.push(root)
  const dir = join(root, 'proj')
  const outside = join(root, 'outside')
  const rp = join(dir, 'resource_pack')
  const bp = join(dir, 'behavior_pack')
  mkdirSync(outside, { recursive: true })
  mkdirSync(join(rp, 'animations'), { recursive: true })
  mkdirSync(join(rp, 'ui'), { recursive: true })
  mkdirSync(join(bp, 'scripts'), { recursive: true })

  const animFile = join(rp, 'animations', 'slash.animation.json')
  writeFileSync(
    animFile,
    JSON.stringify({
      format_version: '1.8.0',
      animations: { 'animation.slash': { animation_length: 1.0 } }
    })
  )
  const uiFile = join(rp, 'ui', 'hud.json')
  writeFileSync(
    uiFile,
    JSON.stringify({ namespace: 'hud', main: { type: 'panel', size: [100, 100] } })
  )

  return { id: 'proj_combat', name: 'CombatProj', dir, outside, rp, bp, animFile, uiFile }
}

function makeHarness(fx: ReturnType<typeof makeFixture>) {
  const host = createJsonUiEngineHost()
  const selfWrites: string[] = []
  const windows: EditorWindowsPort = {
    open: () => undefined,
    focus: () => true,
    close: () => undefined,
    send: () => undefined,
    onClosed: () => () => undefined,
    setDirtyChecker: () => undefined,
    closeAll: () => undefined
  }
  const watcher: FileWatcherPort = {
    watchDir: () => () => undefined,
    markSelfWrite: (fp) => selfWrites.push(fp),
    dispose: () => undefined
  }
  const service = createStudioEditorService({
    windows,
    worker: {
      renderScene: async (opts) => host.renderScene(opts),
      invalidatePack: async (root) => host.invalidatePack(root),
      dispose: () => undefined
    },
    watcher,
    projectOf: async () =>
      ok({
        id: fx.id,
        name: fx.name,
        dir: fx.dir,
        packs: [
          { kind: 'resource' as const, path: fx.rp, name: 'RP' },
          { kind: 'behavior' as const, path: fx.bp, name: 'BP' }
        ]
      }),
    currentDevPackPath: async () => null,
    openPath: async () => undefined,
    revealPath: () => undefined,
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }
  })
  return { service, selfWrites }
}

afterEach(() => {
  while (tempRoots.length > 0) rmSync(tempRoots.pop()!, { recursive: true, force: true })
})

describe('combatFramesExportOp & IPC 路由', () => {
  it('导出 ModSDK Python 与 Java ARPG JSON 并标记 watcher selfWrite', async () => {
    const fx = makeFixture()
    const { service, selfWrites } = makeHarness(fx)
    const opened = await service.openProject({ projectId: fx.id, filePath: fx.animFile })
    expect(isOk(opened)).toBe(true)
    if (!isOk(opened) || !opened.value.tabId) return
    const tabId = opened.value.tabId

    const frames = [
      { id: 'f1', kind: 'windup' as const, startTime: 0, endTime: 0.25, label: '起手' },
      { id: 'f2', kind: 'active' as const, startTime: 0.25, endTime: 0.5, label: '判定' },
      { id: 'f3', kind: 'recovery' as const, startTime: 0.5, endTime: 0.9, label: '收招' }
    ]

    const pyRes = await service.combatFramesExport({
      tabId,
      clipName: 'animation.slash',
      clipLengthSec: 1.0,
      target: 'modsdk_python',
      outputRelativePath: 'behavior_pack/scripts/combat/slash_frames.py',
      frames
    })
    expect(isOk(pyRes)).toBe(true)
    if (isOk(pyRes)) {
      expect(pyRes.value.relativePath).toBe('behavior_pack/scripts/combat/slash_frames.py')
      expect(pyRes.value.frameCount).toBe(3)
      expect(selfWrites).toContain(pyRes.value.filePath)
      const content = readFileSync(pyRes.value.filePath, 'utf8')
      expect(content).toContain('# -*- coding: utf-8 -*-')
      expect(content).toContain('COMBAT_TIMELINE =')
      expect(content).toContain('"schema_version": 1')
    }

    const jsonRes = await service.combatFramesExport({
      tabId,
      clipName: 'animation.slash',
      clipLengthSec: 1.0,
      target: 'java_arpg',
      outputRelativePath: 'resource_pack/combat/slash_frames.json',
      frames
    })
    expect(isOk(jsonRes)).toBe(true)
    if (isOk(jsonRes)) {
      const parsed = JSON.parse(readFileSync(jsonRes.value.filePath, 'utf8')) as Record<
        string,
        unknown
      >
      expect(parsed['schemaVersion']).toBe(1)
      expect(parsed['clipName']).toBe('animation.slash')
      expect(Array.isArray(parsed['frames'])).toBe(true)
    }
  })

  it('拦截非 model_anim 会话、扩展名不匹配、无效帧区间、路径穿越与符号链接逃逸', async () => {
    const fx = makeFixture()
    const { service } = makeHarness(fx)
    const openedUi = await service.openProject({ projectId: fx.id, filePath: fx.uiFile })
    expect(isOk(openedUi)).toBe(true)
    if (!isOk(openedUi) || !openedUi.value.tabId) return
    const uiTabId = openedUi.value.tabId

    const animOpen = await service.openFile({
      windowId: openedUi.value.windowId,
      projectId: fx.id,
      filePath: fx.animFile
    })
    expect(isOk(animOpen)).toBe(true)
    if (!isOk(animOpen)) return
    const animTabId = animOpen.value.tabId

    const kindRes = await service.combatFramesExport({
      tabId: uiTabId,
      clipName: 'anim',
      clipLengthSec: 1,
      target: 'modsdk_python',
      outputRelativePath: 'behavior_pack/scripts/a.py',
      frames: []
    })
    expect(isOk(kindRes)).toBe(false)
    if (!isOk(kindRes)) expect(kindRes.code).toBe('editor_session_kind_mismatch')

    const extMismatch = await service.combatFramesExport({
      tabId: animTabId,
      clipName: 'anim',
      clipLengthSec: 1,
      target: 'modsdk_python',
      outputRelativePath: 'behavior_pack/scripts/a.json',
      frames: []
    })
    expect(isOk(extMismatch)).toBe(false)
    if (!isOk(extMismatch)) expect(extMismatch.code).toBe('editor_combat_export_ext_mismatch')

    const inverted = await service.combatFramesExport({
      tabId: animTabId,
      clipName: 'anim',
      clipLengthSec: 1,
      target: 'java_arpg',
      outputRelativePath: 'resource_pack/a.json',
      frames: [{ id: 'bad', kind: 'active', startTime: 0.6, endTime: 0.2, label: 'hit' }]
    })
    expect(isOk(inverted)).toBe(false)
    if (!isOk(inverted)) expect(inverted.code).toBe('editor_combat_frame_invalid')

    const traversal = await service.combatFramesExport({
      tabId: animTabId,
      clipName: 'anim',
      clipLengthSec: 1,
      target: 'java_arpg',
      outputRelativePath: '../outside/escape.json',
      frames: []
    })
    expect(isOk(traversal)).toBe(false)
    if (!isOk(traversal)) expect(traversal.code).toBe('editor_file_outside_project')

    const junction = join(fx.rp, 'escape_link')
    symlinkSync(fx.outside, junction, process.platform === 'win32' ? 'junction' : 'dir')
    const viaLink = await service.combatFramesExport({
      tabId: animTabId,
      clipName: 'anim',
      clipLengthSec: 1,
      target: 'java_arpg',
      outputRelativePath: 'resource_pack/escape_link/nested/out.json',
      frames: []
    })
    expect(isOk(viaLink)).toBe(false)
    if (!isOk(viaLink)) expect(viaLink.code).toBe('editor_file_outside_project')
  })

  it('校验 IPC .strict() schema 并注册通道', () => {
    expect(STUDIO_EDITOR_CHANNELS).toContain('studio-editor:combat-frames-export')
    const fx = makeFixture()
    const { service } = makeHarness(fx)
    const route = studioEditorRoutes(service).find(
      (r) => r.channel === 'studio-editor:combat-frames-export'
    )
    expect(route).toBeDefined()
    const badExtra = route!.schema.safeParse({
      tabId: 'tab_1',
      clipName: 'clip',
      clipLengthSec: 1,
      target: 'java_arpg',
      outputRelativePath: 'a.json',
      frames: [],
      extraField: true
    })
    expect(badExtra.success).toBe(false)
  })
})
