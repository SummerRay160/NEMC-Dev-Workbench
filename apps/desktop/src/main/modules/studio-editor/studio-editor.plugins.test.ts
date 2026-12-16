import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createJsonUiEngineHost } from '@etrnex-studio/jsonui-engine'
import { isOk, ok } from '@workbench/shared'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type {
  EditorWindowState,
  StudioEditorPluginDockSpec,
  StudioEditorPluginDomainSpec
} from '../../../shared/dto/studio-editor'
import type { FileWatcherPort } from '../../infra/file-watcher'
import type { EditorWindowsPort } from '../../windows/editor-windows'
import { createStudioEditorService } from './studio-editor.service'

const dirs: string[] = []

function makeProject() {
  const dir = mkdtempSync(join(tmpdir(), 'nw-se-plugins-'))
  dirs.push(dir)
  const uiDir = join(dir, 'resource_pack', 'ui')
  mkdirSync(uiDir, { recursive: true })
  const uiFile = join(uiDir, 'DemoUI.json')
  writeFileSync(
    uiFile,
    '{\n  "namespace": "DemoUI",\n  "main": { "type": "panel", "controls": [] }\n}\n'
  )
  return { id: 'proj_plugin_slots', name: 'Demo', dir }
}

afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true })
})

describe('studio-editor pluginSlots & refreshPluginSlots', () => {
  it('在窗口快照中注入 pluginDomains 与 pluginDockPanels，并在 refreshPluginSlots 时广播刷新', async () => {
    const proj = makeProject()
    const host = createJsonUiEngineHost()
    const sent: {
      readonly windowId: string
      readonly channel: string
      readonly payload: unknown
    }[] = []
    const windows: EditorWindowsPort = {
      open: () => undefined,
      focus: () => true,
      close: () => undefined,
      send: (windowId, channel, payload) => {
        sent.push({ windowId, channel, payload })
      },
      onClosed: () => () => undefined,
      setDirtyChecker: () => undefined,
      closeAll: () => undefined
    }
    const watcher: FileWatcherPort = {
      watchDir: () => () => undefined,
      markSelfWrite: () => undefined,
      dispose: () => undefined
    }
    let domains: StudioEditorPluginDomainSpec[] = [
      {
        id: 'cinema',
        pluginId: 'nemc-cinema',
        title: 'Cinema',
        viewId: 'director',
        renderer: 'declarative'
      }
    ]
    let dockPanels: StudioEditorPluginDockSpec[] = [
      {
        id: 'timeline',
        pluginId: 'nemc-cinema',
        title: 'Timeline',
        dockSlot: 'bottom',
        domains: ['*'],
        viewId: 'timeline',
        renderer: 'iframe'
      }
    ]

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
          id: proj.id,
          name: proj.name,
          dir: proj.dir,
          packs: [{ kind: 'resource', path: join(proj.dir, 'resource_pack'), name: 'RP' }]
        }),
      currentDevPackPath: async () => null,
      openPath: async () => undefined,
      revealPath: () => undefined,
      pluginSlots: () => ({ domains, dockPanels }),
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }
    })

    const opened = await service.openProject({ projectId: proj.id })
    expect(isOk(opened)).toBe(true)
    if (!isOk(opened)) return

    const initial = await service.windowState(opened.value.windowId)
    expect(isOk(initial)).toBe(true)
    if (isOk(initial)) {
      expect(initial.value.pluginDomains).toEqual(domains)
      expect(initial.value.pluginDockPanels).toEqual(dockPanels)
    }

    sent.length = 0
    domains = []
    dockPanels = []
    await service.refreshPluginSlots()
    const pushed = sent.find((m) => m.channel === 'studio-editor:window-changed')
    expect(pushed).toBeDefined()
    const pushedState = (pushed?.payload as { state: EditorWindowState }).state
    expect(pushedState.pluginDomains).toEqual([])
    expect(pushedState.pluginDockPanels).toEqual([])
  })
})
