import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createJsonUiEngineHost } from '@etrnex-studio/jsonui-engine'
import { isOk, ok } from '@workbench/shared'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createStudioEditorService } from './studio-editor.service'
import type { EditorWindowsPort } from '../../windows/editor-windows'
import type { FileWatcherPort } from '../../infra/file-watcher'

const dirs: string[] = []
function makeProject(name: string): { id: string; name: string; dir: string; uiFile: string } {
  const dir = mkdtempSync(join(tmpdir(), `nw-se-${name}-`))
  dirs.push(dir)
  const uiDir = join(dir, 'resource_pack', 'ui')
  mkdirSync(uiDir, { recursive: true })
  const uiFile = join(uiDir, 'DemoUI.json')
  writeFileSync(
    uiFile,
    `{\n  // 注释保留测试\n  "namespace": "DemoUI",\n  "main": {\n    "type": "panel",\n    "size": [200, 120],\n    "controls": []\n  }\n}\n`
  )
  return { id: `proj_${name}`, name, dir, uiFile }
}

function makeFakeDeps(projects: Record<string, ReturnType<typeof makeProject>>) {
  const host = createJsonUiEngineHost()
  let onClosed: ((id: string) => void) | null = null
  const opened: string[] = []
  const sent: { readonly windowId: string; readonly channel: string; readonly payload: unknown }[] =
    []
  let watchHandler: ((filePath: string) => void) | null = null
  const windows: EditorWindowsPort = {
    open: (id) => opened.push(id),
    focus: () => true,
    close: (id) => onClosed?.(id),
    send: (windowId, channel, payload) => {
      sent.push({ windowId, channel, payload })
    },
    onClosed: (fn) => {
      onClosed = fn
      return () => {
        if (onClosed === fn) onClosed = null
      }
    },
    setDirtyChecker: () => undefined,
    closeAll: () => undefined
  }
  const watcher: FileWatcherPort = {
    watchDir: (_dir, onChange) => {
      watchHandler = onChange
      return () => undefined
    },
    markSelfWrite: () => undefined,
    dispose: () => undefined
  }
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn(), close: vi.fn() }
  return {
    opened,
    sent,
    triggerWatch: (filePath: string) => watchHandler?.(filePath),
    deps: {
      windows,
      worker: {
        renderScene: async (opts: Parameters<typeof host.renderScene>[0]) => host.renderScene(opts),
        invalidatePack: async (root?: string) => host.invalidatePack(root),
        dispose: () => undefined
      },
      watcher,
      projectOf: async (id: string) => {
        const p = projects[id]!
        return ok({
          id: p.id,
          name: p.name,
          dir: p.dir,
          packs: [{ kind: 'resource' as const, path: join(p.dir, 'resource_pack'), name: 'RP' }]
        })
      },
      currentDevPackPath: async () => null,
      openPath: async () => undefined,
      revealPath: () => undefined,
      logger
    }
  }
}

afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true })
})

describe('studio-editor service: multi-window detach/merge & multi-project isolation', () => {
  it('preserves undo history and dirty state across tab detach and merge', async () => {
    const p1 = makeProject('alpha')
    const { deps } = makeFakeDeps({ [p1.id]: p1 })
    const service = createStudioEditorService(deps)

    const opened = await service.openProject({ projectId: p1.id })
    expect(isOk(opened)).toBe(true)
    if (!isOk(opened)) return
    const tabId = opened.value.tabId!

    const added = await service.mutateJsonUi({
      tabId,
      mutation: { kind: 'add', parentPath: '/main', controlType: 'label' }
    })
    expect(isOk(added)).toBe(true)
    if (!isOk(added)) return
    expect(added.value.dirty).toBe(true)
    expect(added.value.canUndo).toBe(true)

    const detached = await service.detachTab(opened.value.windowId, tabId)
    expect(isOk(detached)).toBe(true)
    if (!isOk(detached)) return
    expect(detached.value.newWindowId).not.toBe(opened.value.windowId)

    const undone = await service.undo({ tabId })
    expect(isOk(undone)).toBe(true)
    if (!isOk(undone)) return
    expect(undone.value.dirty).toBe(false)
    expect(undone.value.canRedo).toBe(true)

    const redone = await service.redo({ tabId })
    expect(isOk(redone)).toBe(true)
    if (!isOk(redone)) return
    expect(redone.value.dirty).toBe(true)

    const merged = await service.mergeTab({
      fromWindowId: detached.value.newWindowId,
      toWindowId: opened.value.windowId,
      tabId
    })
    expect(isOk(merged)).toBe(true)

    const saved = await service.saveSession(tabId)
    expect(isOk(saved)).toBe(true)
    const disk = readFileSync(p1.uiFile, 'utf8')
    expect(disk).toContain('// 注释保留测试')
    expect(disk).toContain('"label"')
  })

  it('edits two projects concurrently without cross-contamination', async () => {
    const p1 = makeProject('one')
    const p2 = makeProject('two')
    const { deps } = makeFakeDeps({ [p1.id]: p1, [p2.id]: p2 })
    const service = createStudioEditorService(deps)

    const [r1, r2] = await Promise.all([
      service.openProject({ projectId: p1.id }),
      service.openProject({ projectId: p2.id })
    ])
    expect(isOk(r1) && isOk(r2)).toBe(true)
    if (!isOk(r1) || !isOk(r2)) return

    await Promise.all([
      service.mutateJsonUi({
        tabId: r1.value.tabId!,
        mutation: { kind: 'add', parentPath: '/main', controlType: 'button' }
      }),
      service.mutateJsonUi({
        tabId: r2.value.tabId!,
        mutation: { kind: 'add', parentPath: '/main', controlType: 'image' }
      })
    ])
    await Promise.all([service.saveSession(r1.value.tabId!), service.saveSession(r2.value.tabId!)])

    expect(readFileSync(p1.uiFile, 'utf8')).toContain('"button@common_buttons.light_text_button"')
    expect(readFileSync(p1.uiFile, 'utf8')).not.toContain('"image"')
    expect(readFileSync(p2.uiFile, 'utf8')).toContain('"image"')
    expect(readFileSync(p2.uiFile, 'utf8')).not.toContain('"button"')
  })

  it('serializes rapid concurrent mutations on the same tab without losing edits', async () => {
    const p1 = makeProject('burst')
    const { deps } = makeFakeDeps({ [p1.id]: p1 })
    const service = createStudioEditorService(deps)
    const opened = await service.openProject({ projectId: p1.id })
    expect(isOk(opened)).toBe(true)
    if (!isOk(opened)) return
    const tabId = opened.value.tabId!

    const results = await Promise.all([
      service.mutateJsonUi({
        tabId,
        mutation: { kind: 'add', parentPath: '/main', controlType: 'panel' }
      }),
      service.mutateJsonUi({
        tabId,
        mutation: { kind: 'add', parentPath: '/main', controlType: 'label' }
      }),
      service.mutateJsonUi({
        tabId,
        mutation: { kind: 'add', parentPath: '/main', controlType: 'button' }
      })
    ])
    expect(results.every(isOk)).toBe(true)
    const last = results[2]
    if (last && isOk(last)) {
      expect(last.value.tree[0]?.children).toHaveLength(3)
      expect(last.value.undoCount).toBe(3)
    }
  })

  it('reuses workspace-core file collection and suppresses spurious external-change events', async () => {
    const p1 = makeProject('watch')
    mkdirSync(join(p1.dir, '.git'), { recursive: true })
    writeFileSync(join(p1.dir, '.git', 'HEAD'), 'ref: refs/heads/main\n')
    mkdirSync(join(p1.dir, 'resource_pack', 'textures', 'demo_mod', 'ui'), { recursive: true })
    writeFileSync(
      join(p1.dir, 'resource_pack', 'textures', 'demo_mod', 'ui', 'bg.json'),
      JSON.stringify({ nineslice_size: 4, base_size: [16, 16] })
    )
    mkdirSync(join(p1.dir, 'resource_pack', 'font'), { recursive: true })
    writeFileSync(join(p1.dir, 'resource_pack', 'font', 'custom.ttf'), Buffer.from('fake-ttf'))
    writeFileSync(
      join(p1.dir, 'resource_pack', 'font', 'default8.png'),
      Buffer.from('png-default8')
    )
    writeFileSync(join(p1.dir, 'resource_pack', 'font', 'glyph_4E.png'), Buffer.from('png-4e'))
    writeFileSync(
      join(p1.dir, 'resource_pack', 'font', 'font_metadata.json'),
      JSON.stringify({
        version: 1,
        fonts: [{ font_format: 'ttf', font_name: 'DemoFont', font_file: 'font/custom.ttf' }],
        font_aliases: [{ alias: 'default', fonts: ['DemoFont'] }]
      })
    )
    const { deps, sent, triggerWatch } = makeFakeDeps({ [p1.id]: p1 })
    const service = createStudioEditorService(deps)

    const opened = await service.openProject({ projectId: p1.id })
    expect(isOk(opened)).toBe(true)
    if (!isOk(opened)) return

    const st = await service.windowState(opened.value.windowId)
    expect(isOk(st)).toBe(true)
    if (isOk(st)) {
      const uiFile = st.value.projectFiles.find((f) => f.name === 'DemoUI.json')
      const texMeta = st.value.projectFiles.find((f) => f.name === 'bg.json')
      expect(uiFile?.category).toBe('ui')
      expect(texMeta?.category).toBe('json')
      expect(st.value.projectFiles.some((f) => f.relativePath.includes('.git'))).toBe(false)
    }

    const fontIndex = await service.projectFonts({ projectId: p1.id, names: [] })
    expect(isOk(fontIndex)).toBe(true)
    if (isOk(fontIndex)) {
      expect(fontIndex.value.faces).toHaveLength(0)
      expect(fontIndex.value.aliases['default']).toEqual(['DemoFont'])
    }

    const fonts = await service.projectFonts({ projectId: p1.id, names: ['DemoFont'] })
    expect(isOk(fonts)).toBe(true)
    if (isOk(fonts)) {
      expect(fonts.value.faces.some((f) => f.name === 'DemoFont')).toBe(true)
      expect(fonts.value.aliases['default']).toEqual(['DemoFont'])
    }

    const sheets = await service.glyphSheets({
      projectId: p1.id,
      pages: ['default8', '4e', 'invalid_page']
    })
    expect(isOk(sheets)).toBe(true)
    if (isOk(sheets)) {
      expect(sheets.value.map((s) => s.page)).toEqual(['default8', '4E'])
    }

    // 磁盘内容未变化时（例如打开项目或只读扫描触发 fs.watch），不应误报 externalChanged
    triggerWatch(p1.uiFile)
    await new Promise((r) => setTimeout(r, 30))
    expect(sent.some((m) => m.channel === 'studio-editor:external-change')).toBe(false)

    // 真实外部改写磁盘内容后，应准确上报 externalChanged
    writeFileSync(p1.uiFile, readFileSync(p1.uiFile, 'utf8') + '\n')
    triggerWatch(p1.uiFile)
    await new Promise((r) => setTimeout(r, 30))
    expect(sent.some((m) => m.channel === 'studio-editor:external-change')).toBe(true)
  })

  it('supports atomic batch mutations, checkpoints, rollback, PNG screenshots and live broadcast', async () => {
    const p1 = makeProject('agentops')
    const { deps, sent } = makeFakeDeps({ [p1.id]: p1 })
    const service = createStudioEditorService(deps)

    const opened = await service.openProject({ projectId: p1.id })
    expect(isOk(opened)).toBe(true)
    if (!isOk(opened)) return
    const tabId = opened.value.tabId!

    const overview = service.listSessions()
    expect(overview.sessions).toHaveLength(1)
    expect(overview.windows[0]?.activeTabId).toBe(tabId)

    const cp = await service.createCheckpoint({ tabId, label: 'before-edit' })
    expect(isOk(cp)).toBe(true)
    if (!isOk(cp)) return

    // 原子批量事务：其中一步失败时整体回滚，不修改内存文档与撤销栈
    const failedBatch = await service.batchMutateJsonUi({
      tabId,
      mutations: [
        { kind: 'add', parentPath: '/main', controlType: 'label' },
        { kind: 'delete', targetPath: '/main/non_existent_node' }
      ]
    })
    expect(isOk(failedBatch)).toBe(false)
    const afterFail = await service.renderJsonUi({ tabId })
    expect(isOk(afterFail) && afterFail.value.tree[0]?.children).toHaveLength(0)

    // 成功批量事务仅记入 1 步撤销，并广播 studio-editor:scene-changed
    const okBatch = await service.batchMutateJsonUi({
      tabId,
      mutations: [
        { kind: 'add', parentPath: '/main', controlType: 'label' },
        { kind: 'add', parentPath: '/main', controlType: 'image' }
      ]
    })
    expect(isOk(okBatch)).toBe(true)
    if (!isOk(okBatch)) return
    expect(okBatch.value.applied).toBe(2)
    expect(okBatch.value.scene.tree[0]?.children).toHaveLength(2)
    expect(okBatch.value.scene.undoCount).toBe(1)
    expect(sent.some((m) => m.channel === 'studio-editor:scene-changed')).toBe(true)

    // 离线 PNG 截图返回合法 PNG 签名
    const shot = await service.screenshotJsonUi({ tabId, width: 320, height: 180 })
    expect(isOk(shot)).toBe(true)
    if (isOk(shot)) {
      const bytes = Buffer.from(shot.value.base64, 'base64')
      expect([...bytes.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10])
      expect(shot.value.mimeType).toBe('image/png')
    }

    // 回滚到检查点后清空新增控件，且回滚本身可撤销
    const listed = await service.listCheckpoints(tabId)
    expect(isOk(listed) && listed.value.map((c) => c.id)).toContain(cp.value.id)
    const restored = await service.restoreCheckpoint({ tabId, checkpointId: cp.value.id })
    expect(isOk(restored)).toBe(true)
    if (isOk(restored)) {
      expect(restored.value.tree[0]?.children).toHaveLength(0)
      expect(restored.value.canUndo).toBe(true)
    }
  })

  it('isolates draft mutations from live canvas until applied (single undo) or discarded', async () => {
    const p1 = makeProject('draft')
    const { deps } = makeFakeDeps({ [p1.id]: p1 })
    const service = createStudioEditorService(deps)

    const opened = await service.openProject({ projectId: p1.id })
    expect(isOk(opened)).toBe(true)
    if (!isOk(opened)) return
    const tabId = opened.value.tabId!

    // 草稿修改不污染当前画布与磁盘
    const draftBatch = await service.batchMutateJsonUi({
      tabId,
      target: 'draft',
      mutations: [
        { kind: 'add', parentPath: '/main', controlType: 'label' },
        { kind: 'add', parentPath: '/main', controlType: 'image' }
      ]
    })
    expect(isOk(draftBatch)).toBe(true)
    if (!isOk(draftBatch)) return
    expect(draftBatch.value.scene.target).toBe('draft')
    expect(draftBatch.value.scene.hasDraft).toBe(true)
    expect(draftBatch.value.scene.dirty).toBe(false)
    expect(draftBatch.value.scene.tree[0]?.children).toHaveLength(2)

    // 当前画布仍保持原状
    const liveScene = await service.renderJsonUi({ tabId, target: 'live' })
    expect(isOk(liveScene)).toBe(true)
    if (isOk(liveScene)) {
      expect(liveScene.value.tree[0]?.children).toHaveLength(0)
      expect(liveScene.value.hasDraft).toBe(true)
      expect(liveScene.value.undoCount).toBe(0)
    }

    // 预览返回 live 与 draft 双边截图与树
    const preview = await service.draftPreview({ tabId, width: 320, height: 180 })
    expect(isOk(preview)).toBe(true)
    if (isOk(preview)) {
      expect(preview.value.hasDraft).toBe(true)
      expect(preview.value.live?.tree[0]?.children).toHaveLength(0)
      expect(preview.value.draft?.tree[0]?.children).toHaveLength(2)
      expect(preview.value.live?.dataUrl.startsWith('data:image/png;base64,')).toBe(true)
      expect(preview.value.draft?.dataUrl.startsWith('data:image/png;base64,')).toBe(true)
    }

    // 应用草稿后记入 1 步撤销并清空草稿槽位
    const applied = await service.draftApply({ tabId })
    expect(isOk(applied)).toBe(true)
    if (isOk(applied)) {
      expect(applied.value.hasDraft).toBe(false)
      expect(applied.value.dirty).toBe(true)
      expect(applied.value.undoCount).toBe(1)
      expect(applied.value.tree[0]?.children).toHaveLength(2)
    }

    // 再次写入草稿并丢弃，画布保持应用后的状态
    await service.mutateJsonUi({
      tabId,
      target: 'draft',
      mutation: { kind: 'add', parentPath: '/main', controlType: 'button' }
    })
    const discarded = await service.draftDiscard({ tabId })
    expect(isOk(discarded) && discarded.value.discarded).toBe(true)
    const afterDiscard = await service.renderJsonUi({ tabId })
    expect(isOk(afterDiscard) && afterDiscard.value.hasDraft).toBe(false)
    expect(isOk(afterDiscard) && afterDiscard.value.tree[0]?.children).toHaveLength(2)
  })

  it('sendToWindow 返回投递结果且 closeTab 取消挂起中的渲染器 RPC', async () => {
    const p1 = makeProject('rpc_cancel')
    const { deps } = makeFakeDeps({ [p1.id]: p1 })
    const cancelTab = vi.fn()
    const service = createStudioEditorService({
      ...deps,
      windows: {
        ...deps.windows,
        send: () => false
      },
      rendererRpc: {
        request: vi.fn(),
        reply: () => false,
        cancelTab,
        dispose: vi.fn()
      }
    })
    const opened = await service.openProject({ projectId: p1.id })
    expect(isOk(opened)).toBe(true)
    if (!isOk(opened)) return
    expect(service.sendToWindow(opened.value.windowId, 'ch', {})).toBe(false)

    const closed = await service.closeTab({
      windowId: opened.value.windowId,
      tabId: opened.value.tabId!,
      force: true
    })
    expect(isOk(closed)).toBe(true)
    expect(cancelTab).toHaveBeenCalledWith(opened.value.tabId!)
  })
})
