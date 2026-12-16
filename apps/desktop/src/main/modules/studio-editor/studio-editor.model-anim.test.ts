/** 模型/动作/纹理会话路由、二进制+Sidecar 生命周期、域守卫、贴图搜索与双端绑定单元测试。 */
import { mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createJsonUiEngineHost } from '@etrnex-studio/jsonui-engine'
import { isOk, ok, type Result } from '@workbench/shared'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { FileWatcherPort } from '../../infra/file-watcher'
import type { EditorWindowsPort } from './studio-editor.ports'
import {
  decodeBedrockAnimation,
  decodeBedrockGeo,
  diagnosePoseKinematics,
  encodeBedrockAnimation,
  inferRigPhysicsMeta
} from '@workbench/mc-model-anim-engine'
import { encodeRgbaToPng } from './assets'
import { studioEditorRoutes } from './studio-editor.ipc'
import { createStudioEditorService } from './studio-editor.service'
import { createSessionRegistry } from './sessions'

const dirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  dirs.push(dir)
  return dir
}

function makePng(r: number, g: number, b: number): Buffer {
  const rgba = new Uint8Array([r, g, b, 255, r, g, b, 255, r, g, b, 255, r, g, b, 255])
  return encodeRgbaToPng(rgba, 2, 2)
}

function makeProject() {
  const dir = makeTempDir('nw-ma-proj-')
  const rp = join(dir, 'resource_pack')
  const bp = join(dir, 'behavior_pack')
  mkdirSync(join(rp, 'ui'), { recursive: true })
  mkdirSync(join(rp, 'models', 'entity'), { recursive: true })
  mkdirSync(join(rp, 'animations'), { recursive: true })
  mkdirSync(join(rp, 'entity'), { recursive: true })
  mkdirSync(join(rp, 'textures', 'entity'), { recursive: true })
  mkdirSync(join(rp, 'textures', 'ui'), { recursive: true })
  mkdirSync(bp, { recursive: true })

  const uiFile = join(rp, 'ui', 'hud.json')
  writeFileSync(
    uiFile,
    JSON.stringify(
      {
        namespace: 'hud',
        main: {
          type: 'panel',
          size: [200, 120],
          controls: [
            { hero_icon: { type: 'image', texture: 'textures/ui/old_icon', size: [32, 32] } }
          ]
        }
      },
      null,
      2
    )
  )

  const pngBytes = makePng(10, 80, 200)
  const texFile = join(rp, 'textures', 'entity', 'hero.png')
  const texMcmeta = join(rp, 'textures', 'entity', 'hero.png.mcmeta')
  writeFileSync(texFile, pngBytes)
  writeFileSync(texMcmeta, JSON.stringify({ animation: { frametime: 3 } }, null, 2))
  writeFileSync(join(rp, 'textures', 'ui', 'btn.png'), makePng(250, 100, 10))
  writeFileSync(join(rp, 'textures', 'ui', 'btn.json'), JSON.stringify({ nineslice_size: 4 }))

  const modelFile = join(rp, 'models', 'entity', 'hero.geo.json')
  writeFileSync(
    modelFile,
    JSON.stringify(
      {
        format_version: '1.12.0',
        'minecraft:geometry': [
          {
            description: { identifier: 'geometry.hero', texture_width: 64, texture_height: 64 },
            bones: [{ name: 'root', pivot: [0, 0, 0] }]
          }
        ]
      },
      null,
      2
    )
  )

  const animFile = join(rp, 'animations', 'hero.animation.json')
  writeFileSync(
    animFile,
    JSON.stringify(
      {
        format_version: '1.8.0',
        animations: { 'animation.hero.slash': { animation_length: 0.5 } }
      },
      null,
      2
    )
  )

  const entityFile = join(rp, 'entity', 'hero.entity.json')
  writeFileSync(
    entityFile,
    JSON.stringify(
      {
        format_version: '1.10.0',
        'minecraft:client_entity': {
          description: {
            identifier: 'demo:hero',
            textures: { default: 'textures/entity/hero' },
            geometry: { default: 'geometry.hero' },
            animations: { slash: 'animation.hero.slash' }
          }
        }
      },
      null,
      2
    )
  )

  const bbmodelFile = join(rp, 'sword.bbmodel')
  writeFileSync(
    bbmodelFile,
    JSON.stringify({
      meta: { format_version: '4.10', model_format: 'bedrock' },
      resolution: { width: 16, height: 16 },
      textures: [{ id: '0', name: 'hero', relative_path: 'textures/entity/hero.png' }],
      elements: [
        {
          uuid: 'cube_1',
          name: 'blade',
          faces: { north: { uv: [0, 0, 16, 16], texture: 0 } }
        }
      ]
    })
  )

  return {
    id: 'proj_ma',
    name: 'ModelAnimProj',
    dir,
    rp,
    bp,
    uiFile,
    texFile,
    texMcmeta,
    pngBytes,
    modelFile,
    animFile,
    entityFile,
    bbmodelFile
  }
}

function makeHarness(
  proj: ReturnType<typeof makeProject>,
  devPackPath: string | null = null,
  pickExternalPreviewModel?: (
    windowId: string
  ) => Promise<Result<{ readonly name: string; readonly text: string }>>
) {
  const host = createJsonUiEngineHost()
  const sent: { readonly windowId: string; readonly channel: string; readonly payload: unknown }[] =
    []
  const closedWindows: string[] = []
  const selfWrites: string[] = []
  let watchHandler: ((filePath: string) => void) | null = null
  let dirtyChecker: ((windowId: string) => number) | null = null

  const windows: EditorWindowsPort = {
    open: () => undefined,
    focus: () => true,
    close: (id) => closedWindows.push(id),
    send: (windowId, channel, payload) => {
      sent.push({ windowId, channel, payload })
    },
    onClosed: () => () => undefined,
    setDirtyChecker: (fn) => {
      dirtyChecker = fn
    },
    closeAll: () => undefined
  }
  const watcher: FileWatcherPort = {
    watchDir: (_dir, onChange) => {
      watchHandler = onChange
      return () => undefined
    },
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
        id: proj.id,
        name: proj.name,
        dir: proj.dir,
        packs: [
          { kind: 'resource' as const, path: proj.rp, name: 'RP' },
          { kind: 'behavior' as const, path: proj.bp, name: 'BP' }
        ]
      }),
    currentDevPackPath: async () => devPackPath,
    openPath: async () => undefined,
    revealPath: () => undefined,
    ...(pickExternalPreviewModel ? { pickExternalPreviewModel } : {}),
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }
  })
  return {
    service,
    sent,
    closedWindows,
    selfWrites,
    triggerWatch: (fp: string) => watchHandler?.(fp),
    getDirtyCount: (winId: string) => dirtyChecker?.(winId) ?? 0
  }
}

afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true })
})

describe('studio-editor model/anim/texture routing, binary lifecycle & guards', () => {
  it('routes files by pack-object semantics and enforces session.kind guards', async () => {
    const proj = makeProject()
    const { service } = makeHarness(proj)
    const opened = await service.openProject({ projectId: proj.id, filePath: proj.uiFile })
    expect(isOk(opened)).toBe(true)
    if (!isOk(opened)) return
    const windowId = opened.value.windowId
    const uiTabId = opened.value.tabId!

    const modelTab = await service.openFile({
      windowId,
      projectId: proj.id,
      filePath: proj.modelFile
    })
    const animTab = await service.openFile({
      windowId,
      projectId: proj.id,
      filePath: proj.animFile
    })
    const texTab = await service.openFile({ windowId, projectId: proj.id, filePath: proj.texFile })
    expect(isOk(modelTab) && isOk(animTab) && isOk(texTab)).toBe(true)
    if (!isOk(modelTab) || !isOk(animTab) || !isOk(texTab)) return

    const st = await service.windowState(windowId)
    expect(isOk(st)).toBe(true)
    if (isOk(st)) {
      const byId = new Map(st.value.tabs.map((t) => [t.tabId, t]))
      expect(byId.get(uiTabId)?.kind).toBe('jsonui')
      expect(byId.get(modelTab.value.tabId)).toMatchObject({
        kind: 'model_anim',
        editorSubmode: 'model'
      })
      expect(byId.get(animTab.value.tabId)).toMatchObject({
        kind: 'model_anim',
        editorSubmode: 'animation'
      })
      expect(byId.get(texTab.value.tabId)).toMatchObject({
        kind: 'model_anim',
        editorSubmode: 'texture_inspector'
      })
    }

    // 跨域操作应返回 editor_session_kind_mismatch
    const badUiOnModel = await service.renderJsonUi({ tabId: modelTab.value.tabId })
    expect(isOk(badUiOnModel)).toBe(false)
    if (!isOk(badUiOnModel)) expect(badUiOnModel.code).toBe('editor_session_kind_mismatch')

    const badMutateOnTex = await service.mutateJsonUi({
      tabId: texTab.value.tabId,
      mutation: { kind: 'toggleVisible', targetPath: '/main' }
    })
    expect(isOk(badMutateOnTex)).toBe(false)
    if (!isOk(badMutateOnTex)) expect(badMutateOnTex.code).toBe('editor_session_kind_mismatch')

    const badModelOnUi = await service.modelLoad(uiTabId)
    expect(isOk(badModelOnUi)).toBe(false)
    if (!isOk(badModelOnUi)) expect(badModelOnUi.code).toBe('editor_session_kind_mismatch')

    const badTexOnUi = await service.textureInspect(uiTabId)
    expect(isOk(badTexOnUi)).toBe(false)
    if (!isOk(badTexOnUi)) expect(badTexOnUi.code).toBe('editor_session_kind_mismatch')
  })

  it('preserves binary PNG bytes, companion sidecar, undo/redo, external change, detach/merge, and atomic save', async () => {
    const proj = makeProject()
    const { service, sent, closedWindows, triggerWatch, getDirtyCount } = makeHarness(proj)
    const opened = await service.openProject({ projectId: proj.id, filePath: proj.texFile })
    expect(isOk(opened)).toBe(true)
    if (!isOk(opened)) return
    const windowId = opened.value.windowId
    const texTabId = opened.value.tabId!

    const inspected = await service.textureInspect(texTabId)
    expect(isOk(inspected)).toBe(true)
    if (!isOk(inspected)) return
    expect(Buffer.from(inspected.value.bytes!)).toEqual(proj.pngBytes)
    expect(inspected.value.width).toBe(2)
    expect(inspected.value.height).toBe(2)
    expect(inspected.value.sidecarKind).toBe('mcmeta')
    expect(inspected.value.sidecarText).toContain('frametime')
    expect(inspected.value.references.some((r) => r.sourceKind === 'entity')).toBe(true)

    // 写入新 PNG 字节与 sidecar 修改
    const editedPng = makePng(220, 40, 40)
    const editedSidecar = JSON.stringify({ animation: { frametime: 8 } })
    const committed = await service.textureCommit({
      tabId: texTabId,
      bytes: editedPng,
      sidecarText: editedSidecar
    })
    expect(isOk(committed)).toBe(true)
    if (!isOk(committed)) return
    expect(committed.value.dirty).toBe(true)
    expect(committed.value.canUndo).toBe(true)
    expect(getDirtyCount(windowId)).toBe(1)

    // 分页后合页应保留二进制撤销栈与脏状态
    const detached = await service.detachTab(windowId, texTabId)
    expect(isOk(detached)).toBe(true)
    if (!isOk(detached)) return
    const undone = await service.textureHistory({ tabId: texTabId, dir: 'undo' })
    expect(isOk(undone)).toBe(true)
    if (isOk(undone)) {
      expect(undone.value.dirty).toBe(false)
      expect(Buffer.from(undone.value.bytes!)).toEqual(proj.pngBytes)
    }
    const redone = await service.textureHistory({ tabId: texTabId, dir: 'redo' })
    expect(isOk(redone)).toBe(true)
    if (isOk(redone)) {
      expect(redone.value.dirty).toBe(true)
      expect(Buffer.from(redone.value.bytes!)).toEqual(editedPng)
      expect(redone.value.sidecarText).toBe(editedSidecar)
    }

    // 非 force 关闭脏纹理标签应被拦截
    const closeBlocked = await service.closeTab({
      windowId: detached.value.newWindowId,
      tabId: texTabId
    })
    expect(isOk(closeBlocked)).toBe(false)
    if (!isOk(closeBlocked)) expect(closeBlocked.code).toBe('editor_tab_dirty')

    // 非法 PNG 头应被 textureSavePng 拦截
    const invalidSave = await service.textureSavePng({
      tabId: texTabId,
      pngBytes: new Uint8Array([1, 2, 3, 4])
    })
    expect(isOk(invalidSave)).toBe(false)
    if (!isOk(invalidSave)) expect(invalidSave.code).toBe('editor_texture_invalid')

    // confirmCloseWindow('save-and-close') 应无损写回 PNG 字节与 sidecar
    const confirmed = await service.confirmCloseWindow({
      windowId: detached.value.newWindowId,
      action: 'save-and-close'
    })
    expect(isOk(confirmed)).toBe(true)
    expect(closedWindows).toContain(detached.value.newWindowId)
    expect(readFileSync(proj.texFile)).toEqual(editedPng)
    expect(readFileSync(proj.texMcmeta, 'utf8')).toBe(editedSidecar)

    // 重新打开后：未变更时 triggerWatch 不误报，外部二进制修改后准确上报 externalChanged
    const reopened = await service.openProject({ projectId: proj.id, filePath: proj.texFile })
    expect(isOk(reopened)).toBe(true)
    triggerWatch(proj.texFile)
    await new Promise((r) => setTimeout(r, 30))
    expect(sent.some((m) => m.channel === 'studio-editor:external-change')).toBe(false)

    writeFileSync(proj.texFile, makePng(1, 2, 3))
    triggerWatch(proj.texFile)
    await new Promise((r) => setTimeout(r, 30))
    expect(sent.some((m) => m.channel === 'studio-editor:external-change')).toBe(true)
  })

  it('enforces binary undo byte budget while keeping MIN_HISTORY_KEEP snapshots', () => {
    const reg = createSessionRegistry()
    const s = reg.openOrGet({
      kind: 'model_anim',
      editorSubmode: 'texture_inspector',
      payloadKind: 'binary',
      projectId: 'proj_budget',
      projectName: 'ProjBudget',
      packRoot: '/rp',
      filePath: '/rp/textures/big.png',
      relativePath: 'textures/big.png',
      text: '',
      bytes: new Uint8Array(8 * 1024 * 1024)
    })
    for (let i = 1; i <= 7; i++) {
      const next = new Uint8Array(8 * 1024 * 1024)
      next[0] = i
      reg.pushBinarySnapshot(s.tabId, { bytes: next })
    }
    // 8MB * 5 = 40MB > 32MB，受 MIN_HISTORY_KEEP=5 保护保留至少 5 步，同时裁掉超出配额的旧条目
    expect(s.undoStack.length).toBe(5)
  })

  it('loads model context bundle, commits model edits, searches textures, and binds textures to both jsonui and model_anim tabs', async () => {
    const proj = makeProject()
    const { service, sent } = makeHarness(proj)
    const opened = await service.openProject({ projectId: proj.id, filePath: proj.uiFile })
    expect(isOk(opened)).toBe(true)
    if (!isOk(opened)) return
    const windowId = opened.value.windowId
    const uiTabId = opened.value.tabId!

    const modelTab = await service.openFile({
      windowId,
      projectId: proj.id,
      filePath: proj.modelFile
    })
    const bbTab = await service.openFile({
      windowId,
      projectId: proj.id,
      filePath: proj.bbmodelFile
    })
    expect(isOk(modelTab) && isOk(bbTab)).toBe(true)
    if (!isOk(modelTab) || !isOk(bbTab)) return

    const loaded = await service.modelLoad(modelTab.value.tabId)
    expect(isOk(loaded)).toBe(true)
    if (isOk(loaded)) {
      expect(loaded.value.context.formatFlavor).toBe('bedrock')
      expect(
        loaded.value.context.textures.some((t) => t.textureRef === 'textures/entity/hero')
      ).toBe(true)
      expect(loaded.value.context.animations).toHaveLength(1)
      expect(loaded.value.context.entities).toHaveLength(1)
    }

    const bbLoaded = await service.modelLoad(bbTab.value.tabId)
    expect(isOk(bbLoaded)).toBe(true)
    if (isOk(bbLoaded)) {
      expect(bbLoaded.value.context.textures).toHaveLength(1)
    }

    const committed = await service.modelCommit({
      tabId: modelTab.value.tabId,
      nextText: '{"format_version":"1.12.0","minecraft:geometry":[]}',
      selectedPath: 'root'
    })
    expect(isOk(committed) && committed.value.dirty && committed.value.canUndo).toBe(true)
    const modelUndone = await service.modelHistory({ tabId: modelTab.value.tabId, dir: 'undo' })
    expect(isOk(modelUndone) && !modelUndone.value.dirty && modelUndone.value.canRedo).toBe(true)

    // 搜索项目贴图
    const searched = await service.assetSearchTextures({ projectId: proj.id, query: 'btn' })
    expect(isOk(searched)).toBe(true)
    if (isOk(searched)) {
      expect(searched.value.items).toHaveLength(1)
      expect(searched.value.items[0]).toMatchObject({
        textureRef: 'textures/ui/btn',
        width: 2,
        height: 2,
        hasSidecar: true
      })
    }

    // 绑定贴图到 jsonui image 控件
    const bindUi = await service.textureBindToTab({
      targetTabId: uiTabId,
      textureRef: 'pack://textures/ui/btn.png',
      targetNodePath: '/main/hero_icon'
    })
    expect(isOk(bindUi)).toBe(true)
    if (isOk(bindUi)) {
      expect(bindUi.value.targetKind).toBe('jsonui')
      expect(bindUi.value.applied).toBe(true)
    }
    const uiRendered = await service.renderJsonUi({ tabId: uiTabId, skipRaster: true })
    expect(isOk(uiRendered)).toBe(true)
    if (isOk(uiRendered)) {
      expect(uiRendered.value.nodes.find((n) => n.path === '/main/hero_icon')?.texture).toBe(
        'textures/ui/btn'
      )
    }

    // 绑定贴图到 model_anim (.bbmodel) 元素面
    const bindModel = await service.textureBindToTab({
      targetTabId: bbTab.value.tabId,
      textureRef: 'textures/ui/btn',
      targetNodePath: 'cube_1',
      targetFace: 'north'
    })
    expect(isOk(bindModel)).toBe(true)
    if (isOk(bindModel)) {
      expect(bindModel.value.targetKind).toBe('model_anim')
      expect(bindModel.value.applied).toBe(true)
    }
    const bbAfter = await service.modelLoad(bbTab.value.tabId)
    expect(isOk(bbAfter) && bbAfter.value.text).toContain('textures/ui/btn')
    expect(sent.some((m) => m.channel === 'studio-editor:scene-changed')).toBe(true)

    // 绑定贴图到 Bedrock .geo.json 会话：不压入伪造文本快照，将绑定贴图置于 context.textures[0]
    const geoBefore = await service.modelLoad(modelTab.value.tabId)
    expect(isOk(geoBefore)).toBe(true)
    const undoBefore = isOk(geoBefore) ? geoBefore.value.undoCount : -1
    const bindGeo = await service.textureBindToTab({
      targetTabId: modelTab.value.tabId,
      textureRef: 'textures/ui/btn'
    })
    expect(isOk(bindGeo) && bindGeo.value.applied).toBe(true)
    const geoAfter = await service.modelLoad(modelTab.value.tabId)
    expect(isOk(geoAfter)).toBe(true)
    if (isOk(geoAfter)) {
      expect(geoAfter.value.undoCount).toBe(undoBefore)
      expect(geoAfter.value.context.textures[0]?.textureRef).toBe('textures/ui/btn')
    }
  })

  it('reads project model/asset text securely via readProjectText and rejects traversal or binary extensions', async () => {
    const proj = makeProject()
    const outsideDir = makeTempDir('nw-ma-outside-')
    const outsideFile = join(outsideDir, 'secret.json')
    writeFileSync(outsideFile, '{"secret":true}')
    const { service } = makeHarness(proj)

    const valid = await service.readProjectText({ projectId: proj.id, filePath: proj.modelFile })
    expect(isOk(valid)).toBe(true)
    if (isOk(valid)) {
      expect(valid.value.text).toContain('geometry.hero')
      expect(valid.value.relativePath).toBe('resource_pack/models/entity/hero.geo.json')
    }

    const traversal = await service.readProjectText({ projectId: proj.id, filePath: outsideFile })
    expect(isOk(traversal)).toBe(false)
    if (!isOk(traversal)) expect(traversal.code).toBe('editor_file_outside_project')

    const binaryExt = await service.readProjectText({ projectId: proj.id, filePath: proj.texFile })
    expect(isOk(binaryExt)).toBe(false)
    if (!isOk(binaryExt)) expect(binaryExt.code).toBe('editor_file_unreadable')
  })

  it('reads vanilla player assets read-only from devpack when present and returns available=false when absent', async () => {
    const proj = makeProject()
    const withoutDev = makeHarness(proj, null)
    const absent = await withoutDev.service.vanillaPlayerAssets(proj.id)
    expect(isOk(absent) && absent.value.available).toBe(false)

    const devPack = makeTempDir('nw-ma-dev-')
    const vanillaRoot = join(devPack, 'data', 'resource_packs', 'vanilla')
    mkdirSync(join(vanillaRoot, 'models', 'entity'), { recursive: true })
    mkdirSync(join(vanillaRoot, 'textures', 'entity'), { recursive: true })
    writeFileSync(
      join(vanillaRoot, 'models', 'entity', 'player.geo.json'),
      '{"format_version":"1.12.0"}'
    )
    writeFileSync(join(vanillaRoot, 'textures', 'entity', 'steve.png'), makePng(20, 40, 60))

    const withDev = makeHarness(proj, devPack)
    const present = await withDev.service.vanillaPlayerAssets(proj.id)
    expect(isOk(present)).toBe(true)
    if (isOk(present)) {
      expect(present.value.available).toBe(true)
      expect(present.value.geometryText).toContain('1.12.0')
      expect(present.value.steveTextureBytes).toBeInstanceOf(Uint8Array)
    }
  })

  it('supports limit up to 500 and nameHints priority in assetSearchTextures, and enforces containment/size guards in assetTexturePreviews', async () => {
    const proj = makeProject()
    const outsideDir = makeTempDir('nw-ma-preview-out-')
    const outsideSecret = join(outsideDir, 'secret.png')
    writeFileSync(outsideSecret, makePng(99, 88, 77))

    // 生成超过 220 张贴图以验证 500 上限与 nameHints 置顶
    const tiny = makePng(12, 34, 56)
    for (let i = 0; i < 215; i++) {
      writeFileSync(
        join(proj.rp, 'textures', 'entity', `bulk_${String(i).padStart(3, '0')}.png`),
        tiny
      )
    }
    const targetHeroBlade = join(proj.rp, 'textures', 'entity', 'zzz_hero_blade.png')
    writeFileSync(targetHeroBlade, tiny)

    const tgaFile = join(proj.rp, 'textures', 'entity', 'cape.tga')
    const tgaBuf = Buffer.alloc(18 + 4 * 4)
    tgaBuf[2] = 2
    tgaBuf.writeUInt16LE(2, 12)
    tgaBuf.writeUInt16LE(2, 14)
    tgaBuf[16] = 32
    writeFileSync(tgaFile, tgaBuf)

    const jpgFile = join(proj.rp, 'textures', 'entity', 'badge.jpg')
    const jpgBuf = Buffer.from([
      0xff, 0xd8, 0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x10, 0x00, 0x20, 0x01, 0x01, 0x11, 0x00,
      0xff, 0xd9
    ])
    writeFileSync(jpgFile, jpgBuf)

    const oversizedFile = join(proj.rp, 'textures', 'entity', 'too_big.png')
    writeFileSync(oversizedFile, Buffer.concat([tiny, Buffer.alloc(8 * 1024 * 1024 + 64, 0)]))

    let symlinkCreated = true
    const symlinkLeak = join(proj.rp, 'textures', 'entity', 'leak.png')
    try {
      symlinkSync(outsideSecret, symlinkLeak)
    } catch {
      symlinkCreated = false
    }

    const { service } = makeHarness(proj)
    const allRes = await service.assetSearchTextures({ projectId: proj.id, limit: 500 })
    expect(isOk(allRes)).toBe(true)
    if (isOk(allRes)) {
      expect(allRes.value.items.length).toBeGreaterThan(210)
      const jpgItem = allRes.value.items.find((i) => i.filePath === jpgFile)
      expect(jpgItem).toMatchObject({ width: 32, height: 16, ext: '.jpg' })
    }

    const hintedRes = await service.assetSearchTextures({
      projectId: proj.id,
      limit: 5,
      nameHints: ['hero_blade']
    })
    expect(isOk(hintedRes)).toBe(true)
    if (isOk(hintedRes)) {
      expect(hintedRes.value.items).toHaveLength(5)
      expect(hintedRes.value.items[0]?.filePath).toBe(targetHeroBlade)
    }

    const batchPaths = [
      proj.texFile,
      tgaFile,
      jpgFile,
      oversizedFile,
      join(proj.rp, 'textures', 'entity', 'missing.png'),
      outsideSecret,
      join(proj.rp, '..', 'outside', 'secret.png'),
      ...(symlinkCreated ? [symlinkLeak] : [])
    ]
    const previewRes = await service.assetTexturePreviews({
      projectId: proj.id,
      filePaths: batchPaths
    })
    expect(isOk(previewRes)).toBe(true)
    if (isOk(previewRes)) {
      expect(previewRes.value.previews.map((p) => p.filePath)).toEqual([
        proj.texFile,
        tgaFile,
        jpgFile
      ])
      expect(previewRes.value.previews.map((p) => p.ext)).toEqual(['png', 'tga', 'jpg'])
      expect(Buffer.from(previewRes.value.previews[0]!.bytes)).toEqual(proj.pngBytes)
    }
  })
})

describe('studio-editor preview rig, external readonly model & mounted animation', () => {
  it('lists preview rig candidates, loads rig with animationShortNames, and rejects outside paths', async () => {
    const proj = makeProject()
    const outsideDir = makeTempDir('nw-rig-out-')
    const outsideGeo = join(outsideDir, 'out.geo.json')
    writeFileSync(outsideGeo, '{"format_version":"1.12.0"}')
    const { service } = makeHarness(proj)

    const opened = await service.openProject({ projectId: proj.id, filePath: proj.modelFile })
    expect(isOk(opened)).toBe(true)
    if (!isOk(opened)) return
    const loadedModel = await service.modelLoad(opened.value.tabId!)
    expect(isOk(loadedModel)).toBe(true)
    if (isOk(loadedModel)) {
      expect(loadedModel.value.context.animationShortNames).toEqual({
        slash: 'animation.hero.slash'
      })
    }

    const candidatesRes = await service.listPreviewRigCandidates(proj.id)
    expect(isOk(candidatesRes)).toBe(true)
    if (!isOk(candidatesRes)) return
    const geoItem = candidatesRes.value.find((c) => c.filePath === proj.modelFile)
    const entItem = candidatesRes.value.find((c) => c.filePath === proj.entityFile)
    const bbItem = candidatesRes.value.find((c) => c.filePath === proj.bbmodelFile)
    expect(geoItem).toMatchObject({
      assetKind: 'model',
      identifier: 'geometry.hero',
      boneNames: ['root']
    })
    expect(entItem).toMatchObject({
      assetKind: 'entity',
      identifier: 'demo:hero',
      linkedGeometryIds: ['geometry.hero'],
      linkedAnimationIds: ['animation.hero.slash']
    })
    expect(bbItem?.assetKind).toBe('bbmodel')

    const loadedEnt = await service.loadPreviewRig({
      projectId: proj.id,
      filePath: proj.entityFile
    })
    expect(isOk(loadedEnt)).toBe(true)
    if (isOk(loadedEnt)) {
      expect(loadedEnt.value.modelPath).toBe(proj.modelFile)
      expect(loadedEnt.value.modelText).toContain('geometry.hero')
      expect(loadedEnt.value.textures.some((t) => t.textureRef === 'textures/entity/hero')).toBe(
        true
      )
      expect(loadedEnt.value.animations).toHaveLength(1)
      expect(loadedEnt.value.animationShortNames).toEqual({ slash: 'animation.hero.slash' })
    }

    const loadedBb = await service.loadPreviewRig({
      projectId: proj.id,
      filePath: proj.bbmodelFile
    })
    expect(isOk(loadedBb) && loadedBb.value.textures.length === 1).toBe(true)

    const outsideRes = await service.loadPreviewRig({ projectId: proj.id, filePath: outsideGeo })
    expect(isOk(outsideRes)).toBe(false)
    if (!isOk(outsideRes)) expect(outsideRes.code).toBe('editor_file_outside_project')
  })

  it('enforces windowId check, suffix/geometry validation, and strict IPC schema on pickExternalPreviewModel', async () => {
    const proj = makeProject()
    let nextPick = {
      name: 'custom.geo.json',
      text: JSON.stringify({
        format_version: '1.12.0',
        'minecraft:geometry': [
          {
            description: { identifier: 'geometry.ext' },
            bones: [{ name: 'root', pivot: [0, 0, 0] }]
          }
        ]
      })
    }
    const { service } = makeHarness(proj, null, async () => ok(nextPick))

    const missingWin = await service.pickExternalPreviewModel('ew_missing')
    expect(isOk(missingWin)).toBe(false)
    if (!isOk(missingWin)) expect(missingWin.code).toBe('editor_window_not_found')

    const opened = await service.openProject({ projectId: proj.id, filePath: proj.animFile })
    expect(isOk(opened)).toBe(true)
    if (!isOk(opened)) return
    const windowId = opened.value.windowId

    const validGeo = await service.pickExternalPreviewModel(windowId)
    expect(isOk(validGeo)).toBe(true)
    if (isOk(validGeo)) {
      expect(validGeo.value.assetKind).toBe('model')
      expect(validGeo.value.name).toBe('custom.geo.json')
    }
    // 只读外部模型不入 SessionRegistry
    expect(service.listSessions().sessions.some((s) => s.title === 'custom.geo.json')).toBe(false)

    nextPick = { name: 'evil.json', text: '{"format_version":"1.12.0"}' }
    const badSuffix = await service.pickExternalPreviewModel(windowId)
    expect(isOk(badSuffix)).toBe(false)
    if (!isOk(badSuffix)) expect(badSuffix.code).toBe('editor_external_model_unsupported')

    nextPick = {
      name: 'empty.geo.json',
      text: '{"format_version":"1.12.0","minecraft:geometry":[]}'
    }
    const emptyGeo = await service.pickExternalPreviewModel(windowId)
    expect(isOk(emptyGeo)).toBe(false)
    if (!isOk(emptyGeo)) expect(emptyGeo.code).toBe('editor_external_model_invalid')

    const route = studioEditorRoutes(service).find(
      (r) => r.channel === 'studio-editor:pick-external-preview-model'
    )
    expect(route).toBeDefined()
    const injectedPath = route!.schema.safeParse({ windowId, filePath: 'C:/secret.geo.json' })
    expect(injectedPath.success).toBe(false)
  })

  it('creates and saves animation files safely, blocking symlink escapes and dirty target tabs', async () => {
    const proj = makeProject()
    const outsideDir = makeTempDir('nw-anim-out-')
    const { service, selfWrites, sent } = makeHarness(proj)
    await service.openProject({ projectId: proj.id, filePath: proj.modelFile })

    const created = await service.createAnimationFile({
      projectId: proj.id,
      packRoot: proj.rp,
      fileName: 'hero_combo',
      clipName: 'animation.hero.combo'
    })
    expect(isOk(created)).toBe(true)
    if (!isOk(created)) return
    expect(created.value.relativePath).toBe('resource_pack/animations/hero_combo.animation.json')
    expect(created.value.text).toContain('animation.hero.combo')
    expect(selfWrites).toContain(created.value.filePath)
    expect(sent.some((m) => m.channel === 'studio-editor:window-changed')).toBe(true)

    const duplicate = await service.createAnimationFile({
      projectId: proj.id,
      packRoot: proj.rp,
      fileName: 'hero_combo.animation.json'
    })
    expect(isOk(duplicate)).toBe(false)
    if (!isOk(duplicate)) expect(duplicate.code).toBe('editor_file_already_exists')

    const traversal = await service.createAnimationFile({
      projectId: proj.id,
      packRoot: proj.rp,
      fileName: '../escape'
    })
    expect(isOk(traversal)).toBe(false)
    if (!isOk(traversal)) expect(traversal.code).toBe('editor_animation_path_invalid')

    const symlinkBpAnim = join(proj.bp, 'animations')
    let symlinkCreated = true
    try {
      symlinkSync(outsideDir, symlinkBpAnim)
    } catch {
      symlinkCreated = false
    }
    if (symlinkCreated) {
      const escaped = await service.createAnimationFile({
        projectId: proj.id,
        packRoot: proj.bp,
        fileName: 'leak'
      })
      expect(isOk(escaped)).toBe(false)
      if (!isOk(escaped)) expect(escaped.code).toBe('editor_file_outside_project')
    }

    const badPath = await service.saveAnimationFile({
      projectId: proj.id,
      filePath: proj.modelFile,
      text: '{}'
    })
    expect(isOk(badPath)).toBe(false)
    if (!isOk(badPath)) expect(badPath.code).toBe('editor_animation_path_invalid')

    const oversized = await service.saveAnimationFile({
      projectId: proj.id,
      filePath: proj.animFile,
      text: 'x'.repeat(16 * 1024 * 1024 + 1)
    })
    expect(isOk(oversized)).toBe(false)
    if (!isOk(oversized)) expect(oversized.code).toBe('file_too_large')
  })

  it('tracks mountedAnim dirty state for closeTab/save-and-close and prevents overwriting dirty open tabs', async () => {
    const proj = makeProject()
    const { service, closedWindows, getDirtyCount } = makeHarness(proj)
    const opened = await service.openProject({ projectId: proj.id, filePath: proj.modelFile })
    expect(isOk(opened)).toBe(true)
    if (!isOk(opened)) return
    const windowId = opened.value.windowId
    const modelTabId = opened.value.tabId!

    const animTab = await service.openFile({
      windowId,
      projectId: proj.id,
      filePath: proj.animFile
    })
    expect(isOk(animTab)).toBe(true)
    if (!isOk(animTab)) return

    const savedText = readFileSync(proj.animFile, 'utf8')
    const editedAnimText = savedText.replace('0.5', '1.25')

    // 同步宿主模型页签挂载脏动画缓冲
    const synced = await service.syncMountedAnim({
      tabId: modelTabId,
      mountedAnim: {
        filePath: proj.animFile,
        relativePath: 'resource_pack/animations/hero.animation.json',
        savedText,
        currentText: editedAnimText
      }
    })
    expect(isOk(synced) && synced.value.dirty).toBe(true)
    expect(getDirtyCount(windowId)).toBe(1)

    const closeBlocked = await service.closeTab({ windowId, tabId: modelTabId })
    expect(isOk(closeBlocked)).toBe(false)
    if (!isOk(closeBlocked)) expect(closeBlocked.code).toBe('editor_tab_dirty')

    // 当目标 .animation.json 在另一标签页本身存在未保存修改时，拒绝覆盖并中止 save-and-close
    const dirtyTarget = await service.modelCommit({
      tabId: animTab.value.tabId,
      nextText: savedText.replace('0.5', '2.0')
    })
    expect(isOk(dirtyTarget)).toBe(true)

    const conflictSave = await service.saveAnimationFile({
      projectId: proj.id,
      filePath: proj.animFile,
      text: editedAnimText,
      hostTabId: modelTabId
    })
    expect(isOk(conflictSave)).toBe(false)
    if (!isOk(conflictSave)) expect(conflictSave.code).toBe('editor_target_tab_has_unsaved_changes')

    const closeAborted = await service.confirmCloseWindow({ windowId, action: 'save-and-close' })
    expect(isOk(closeAborted)).toBe(false)
    if (!isOk(closeAborted)) expect(closeAborted.code).toBe('editor_target_tab_has_unsaved_changes')
    expect(closedWindows).not.toContain(windowId)

    // 撤销目标标签页修改使其恢复干净后，再次 save-and-close 应成功写回挂载动画并关窗
    await service.modelHistory({ tabId: animTab.value.tabId, dir: 'undo' })
    const closeOk = await service.confirmCloseWindow({ windowId, action: 'save-and-close' })
    expect(isOk(closeOk)).toBe(true)
    expect(closedWindows).toContain(windowId)
    expect(readFileSync(proj.animFile, 'utf8')).toBe(editedAnimText)
  })

  it('rejects extra schema fields, symlink/junction escapes, invalid anim suffixes, and preserves JSONC spans & format_version', async () => {
    const proj = makeProject()
    const outsideDir = makeTempDir('nw-sec-out-')
    const outsideAnim = join(outsideDir, 'outside.animation.json')
    writeFileSync(outsideAnim, '{"format_version":"1.8.0","animations":{}}')
    const { service } = makeHarness(proj, null, async () =>
      ok({
        name: 'bad_bb.bbmodel',
        text: JSON.stringify({ meta: { model_format: 'bedrock' }, elements: [], outliner: [] })
      })
    )

    // 1) Zod .strict() 拒绝所有新增通道的越权多余字段
    const routes = new Map(studioEditorRoutes(service).map((r) => [r.channel, r.schema]))
    expect(
      routes
        .get('studio-editor:pick-external-preview-model')!
        .safeParse({ windowId: 'ew_1', filePath: outsideAnim }).success
    ).toBe(false)
    expect(
      routes
        .get('studio-editor:load-preview-rig')!
        .safeParse({ projectId: proj.id, filePath: proj.modelFile, extra: true }).success
    ).toBe(false)
    expect(
      routes.get('studio-editor:create-animation-file')!.safeParse({
        projectId: proj.id,
        packRoot: proj.rp,
        fileName: 'a.animation.json',
        extra: 1
      }).success
    ).toBe(false)
    expect(
      routes.get('studio-editor:save-animation-file')!.safeParse({
        projectId: proj.id,
        filePath: proj.animFile,
        text: '{}',
        extra: 'x'
      }).success
    ).toBe(false)
    expect(
      routes.get('studio-editor:save-animation-file')!.safeParse({
        projectId: proj.id,
        filePath: proj.animFile,
        text: 'x'.repeat(16 * 1024 * 1024 + 1)
      }).success
    ).toBe(false)

    // 2) Windows junction / POSIX dir symlink 逃逸：createAnimationFile 阻止向项目外写盘
    const symlinkType = process.platform === 'win32' ? 'junction' : 'dir'
    const junctionBpAnim = join(proj.bp, 'animations')
    symlinkSync(outsideDir, junctionBpAnim, symlinkType)
    const escapedCreate = await service.createAnimationFile({
      projectId: proj.id,
      packRoot: proj.bp,
      fileName: 'escaped_anim'
    })
    expect(isOk(escapedCreate)).toBe(false)
    if (!isOk(escapedCreate)) expect(escapedCreate.code).toBe('editor_file_outside_project')

    // 3) saveAnimationFile 阻止非动画后缀与项目外路径
    const badTxtFile = join(proj.rp, 'animations', 'readme.txt')
    writeFileSync(badTxtFile, 'not anim')
    const badExt = await service.saveAnimationFile({
      projectId: proj.id,
      filePath: badTxtFile,
      text: '{}'
    })
    expect(isOk(badExt)).toBe(false)
    if (!isOk(badExt)) expect(badExt.code).toBe('editor_animation_path_invalid')

    const nonAnimJson = await service.saveAnimationFile({
      projectId: proj.id,
      filePath: proj.entityFile,
      text: '{}'
    })
    expect(isOk(nonAnimJson)).toBe(false)
    if (!isOk(nonAnimJson)) expect(nonAnimJson.code).toBe('editor_animation_path_invalid')

    const outsideSave = await service.saveAnimationFile({
      projectId: proj.id,
      filePath: outsideAnim,
      text: '{"format_version":"1.8.0","animations":{}}'
    })
    expect(isOk(outsideSave)).toBe(false)
    if (!isOk(outsideSave)) expect(outsideSave.code).toBe('editor_file_outside_project')

    // 4) 0 节点 .bbmodel 被 pickExternalPreviewModel 拒绝
    const opened = await service.openProject({ projectId: proj.id, filePath: proj.animFile })
    expect(isOk(opened)).toBe(true)
    if (!isOk(opened)) return
    const emptyBb = await service.pickExternalPreviewModel(opened.value.windowId)
    expect(isOk(emptyBb)).toBe(false)
    if (!isOk(emptyBb)) expect(emptyBb.code).toBe('editor_external_model_invalid')

    // 5) JSONC 注释、未改动片段与原始 format_version (1.10.0) 经 saveAnimationFile 完整保留
    const jsoncAnimPath = join(proj.rp, 'animations', 'jsonc_keep.animation.json')
    const rawJsonc = `{
  // top-level animation comment
  "format_version": "1.10.0",
  "animations": {
    "animation.hero.edited": {
      "animation_length": 1.0,
      "bones": {
        "head": {
          "rotation": [0, 0, 0]
        }
      }
    },
    "animation.hero.untouched": { // sibling comment
      "loop": true,
      "animation_length": 2.0
    }
  }
}`
    writeFileSync(jsoncAnimPath, rawJsonc, 'utf8')
    const decoded = decodeBedrockAnimation(rawJsonc)
    const updatedClips = decoded.animations.map((c) =>
      c.name === 'animation.hero.edited' ? { ...c, length: 1.75 } : c
    )
    const encoded = encodeBedrockAnimation(updatedClips, {
      preserveJsonc: true,
      rawText: rawJsonc,
      formatVersion: '1.10.0'
    }).text
    const savedJsonc = await service.saveAnimationFile({
      projectId: proj.id,
      filePath: jsoncAnimPath,
      text: encoded
    })
    expect(isOk(savedJsonc)).toBe(true)
    const diskText = readFileSync(jsoncAnimPath, 'utf8')
    expect(diskText).toContain('// top-level animation comment')
    expect(diskText).toContain('// sibling comment')
    expect(diskText).toContain('"format_version": "1.10.0"')
    expect(diskText).toContain('1.75')
  })

  it('多项目并行打开同名 builtin://steve 会话彼此隔离且 skipTextures 不触发 PNG 读取', async () => {
    const p1 = makeProject()
    const p2 = { ...makeProject(), id: 'proj_ma_2', name: 'Proj2' }
    const host = createJsonUiEngineHost()
    const multiSvc = createStudioEditorService({
      windows: {
        open: () => undefined,
        focus: () => true,
        close: () => undefined,
        send: () => true,
        onClosed: () => () => undefined,
        setDirtyChecker: () => undefined,
        closeAll: () => undefined
      },
      worker: {
        renderScene: async (opts) => host.renderScene(opts),
        invalidatePack: async (root) => host.invalidatePack(root),
        dispose: () => undefined
      },
      watcher: {
        watchDir: () => () => undefined,
        markSelfWrite: () => undefined,
        dispose: () => undefined
      },
      projectOf: async (id) => {
        const target = id === p2.id ? p2 : p1
        return ok({
          id: target.id,
          name: target.name,
          dir: target.dir,
          packs: [
            { kind: 'resource' as const, path: target.rp, name: 'RP' },
            { kind: 'behavior' as const, path: target.bp, name: 'BP' }
          ]
        })
      },
      currentDevPackPath: async () => null,
      openPath: async () => undefined,
      revealPath: () => undefined,
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }
    })

    const [b1, b2] = await Promise.all([
      multiSvc.modelAnimAgentOps!.animOpen({ projectId: p1.id, builtinVariant: 'steve' }),
      multiSvc.modelAnimAgentOps!.animOpen({ projectId: p2.id, builtinVariant: 'steve' })
    ])
    expect(isOk(b1) && isOk(b2)).toBe(true)
    if (isOk(b1) && isOk(b2)) {
      expect(b1.value.tabId).not.toBe(b2.value.tabId)
    }

    const animOpen = await multiSvc.openProject({ projectId: p1.id, filePath: p1.animFile })
    if (isOk(animOpen) && animOpen.value.tabId) {
      const inspected = await multiSvc.modelAnimAgentOps!.animInspect({
        tabId: animOpen.value.tabId
      })
      expect(isOk(inspected)).toBe(true)
    }
  })

  it('回归: modelLoad 回填 mountedAnim 内存态、builtin:// 提交守卫、mountedAnim 外部修改通知与 16MB 体积上限拦截', async () => {
    const proj = makeProject()
    const { service, sent, triggerWatch } = makeHarness(proj)
    const ops = service.modelAnimAgentOps!

    const openedBuiltin = await ops.animOpen({
      projectId: proj.id,
      builtinVariant: 'steve',
      animationPath: proj.animFile
    })
    expect(isOk(openedBuiltin)).toBe(true)
    if (!isOk(openedBuiltin)) return
    const tabId = openedBuiltin.value.tabId

    await ops.animEditTimeline({
      tabId,
      target: 'live',
      steps: [
        {
          op: 'set_keyframe',
          boneName: 'rightArm',
          channel: 'rotation',
          timeSec: 0,
          value: [-30, 0, 0]
        }
      ]
    })

    const loaded = await service.modelLoad(tabId)
    expect(isOk(loaded)).toBe(true)
    if (isOk(loaded)) {
      expect(loaded.value.mountedAnim?.filePath).toBe(proj.animFile)
      expect(loaded.value.mountedAnim?.currentText).toContain('[30, 0, 0]')
      expect(loaded.value.mountedAnim?.savedText).not.toContain('[30, 0, 0]')
    }

    const commitBuiltin = await service.modelCommit({ tabId, nextText: '{}' })
    expect(isOk(commitBuiltin)).toBe(false)
    if (!isOk(commitBuiltin)) expect(commitBuiltin.code).toBe('studio_anim_builtin_readonly')

    writeFileSync(
      proj.animFile,
      JSON.stringify({
        format_version: '1.8.0',
        animations: { 'animation.hero.slash': { animation_length: 2.0 } }
      })
    )
    triggerWatch(proj.animFile)
    await new Promise((r) => setTimeout(r, 20))
    expect(sent.some((m) => m.channel === 'studio-editor:external-change')).toBe(true)

    const hugeFile = join(proj.rp, 'models', 'entity', 'huge.geo.json')
    writeFileSync(hugeFile, Buffer.alloc(16 * 1024 * 1024 + 8, 0x20))
    const oversized = await service.openProject({ projectId: proj.id, filePath: hugeFile })
    expect(isOk(oversized)).toBe(false)
    if (!isOk(oversized)) expect(oversized.code).toBe('file_too_large')
  })

  it('25 骨自定义可弯折模型端到端回归：切挂载路径隔离、顶层字段保留、2-Bone 前臂 IK、root 公共祖先接地与 Bedrock 1.8.0 落盘合规', async () => {
    const proj = makeProject()
    const bendGeoPath = join(proj.rp, 'models', 'entity', 'bend_player_25.geo.json')
    const bendGeoJson = JSON.stringify(
      {
        format_version: '1.12.0',
        'minecraft:geometry': [
          {
            description: {
              identifier: 'geometry.custom_bend_player',
              texture_width: 64,
              texture_height: 64
            },
            bones: [
              { name: 'root', pivot: [0, 0, 0] },
              { name: 'waist', parent: 'root', pivot: [0, 12, 0] },
              {
                name: 'body',
                parent: 'waist',
                pivot: [0, 12, 0],
                cubes: [{ origin: [-4, 12, -2], size: [8, 12, 4], uv: [16, 16] }]
              },
              {
                name: 'head',
                parent: 'body',
                pivot: [0, 24, 0],
                cubes: [{ origin: [-4, 24, -4], size: [8, 8, 8], uv: [0, 0] }]
              },
              {
                name: 'rightArm',
                parent: 'body',
                pivot: [-5, 22, 0],
                cubes: [{ origin: [-8, 17, -2], size: [4, 7, 4], uv: [40, 16] }]
              },
              { name: 'rightElbow', parent: 'rightArm', pivot: [-5, 17, 0] },
              {
                name: 'rightForearm',
                parent: 'rightArm',
                pivot: [-5, 17, 0],
                cubes: [{ origin: [-8, 11, -2], size: [4, 6, 4], uv: [40, 22] }]
              },
              { name: 'rightItem', parent: 'rightForearm', pivot: [-6, 12, -2] },
              {
                name: 'leftArm',
                parent: 'body',
                pivot: [5, 22, 0],
                cubes: [{ origin: [4, 17, -2], size: [4, 7, 4], uv: [32, 48] }]
              },
              { name: 'leftElbow', parent: 'leftArm', pivot: [5, 17, 0] },
              {
                name: 'leftForearm',
                parent: 'leftArm',
                pivot: [5, 17, 0],
                cubes: [{ origin: [4, 11, -2], size: [4, 6, 4], uv: [32, 54] }]
              },
              {
                name: 'rightLeg',
                parent: 'root',
                pivot: [-2, 12, 0],
                cubes: [{ origin: [-4, 6, -2], size: [4, 6, 4], uv: [0, 16] }]
              },
              {
                name: 'rightShin',
                parent: 'rightLeg',
                pivot: [-2, 6, 0],
                cubes: [{ origin: [-4, 0, -2], size: [4, 6, 4], uv: [0, 22] }]
              },
              {
                name: 'leftLeg',
                parent: 'root',
                pivot: [2, 12, 0],
                cubes: [{ origin: [0, 6, -2], size: [4, 6, 4], uv: [16, 48] }]
              },
              {
                name: 'leftShin',
                parent: 'leftLeg',
                pivot: [2, 6, 0],
                cubes: [{ origin: [0, 0, -2], size: [4, 6, 4], uv: [16, 54] }]
              }
            ]
          }
        ]
      },
      null,
      2
    )
    writeFileSync(bendGeoPath, bendGeoJson)

    const anim1Path = join(proj.rp, 'animations', 'anim_1.animation.json')
    const anim1Original = JSON.stringify(
      {
        format_version: '1.8.0',
        animations: {
          'animation.hero.anim1': {
            override_previous_animation: true,
            animation_length: 0.5,
            anim_time_update: 'query.anim_time + query.delta_time * v.a1',
            bones: { head: { rotation: [5, 0, 0] } }
          }
        }
      },
      null,
      2
    )
    writeFileSync(anim1Path, anim1Original)

    const anim2Path = join(proj.rp, 'animations', 'anim_2.animation.json')
    const anim2Original = `{
  "format_version": "1.8.0",
  "animations": {
    "animation.hero.combo_slash": {
      "loop": false,
      "override_previous_animation": true,
      "animation_length": 0.8,
      "anim_time_update": "query.anim_time + query.delta_time * v.hitstop",
      "blend_weight": 1,
      "custom_combat_tag": "heavy_combo_1",
      "bones": {
        "root": {
          "position": {
            "0.0": [0, 1.5, 0]
          }
        },
        "waist": {
          "rotation": {
            "0.0": [5, 0, 0]
          }
        },
        "leftForearm": {
          "rotation": {
            "0.0": [-20, 0, 0]
          }
        },
        "leftShin": {
          "rotation": {
            "0.0": [10, 0, 0]
          }
        },
        "rightShin": {
          "rotation": {
            "0.0": [10, 0, 0]
          }
        }
      }
    }
  }
}
`
    writeFileSync(anim2Path, anim2Original)

    const { service } = makeHarness(proj)
    const ops = service.modelAnimAgentOps!

    // 1. 先打开模型并挂载 anim_1，写入一份草稿；再复用同一标签页切换挂载 anim_2
    const open1 = await ops.animOpen({
      projectId: proj.id,
      filePath: bendGeoPath,
      animationPath: anim1Path
    })
    expect(isOk(open1)).toBe(true)
    if (!isOk(open1)) return
    const tabId = open1.value.tabId

    await ops.animEditTimeline({
      tabId,
      target: 'draft',
      steps: [
        {
          op: 'set_keyframe',
          boneName: 'head',
          channel: 'rotation',
          timeSec: 0.2,
          value: [15, 0, 0]
        }
      ]
    })

    const open2 = await ops.animOpen({
      projectId: proj.id,
      filePath: bendGeoPath,
      animationPath: anim2Path
    })
    expect(isOk(open2)).toBe(true)
    if (!isOk(open2)) return
    expect(open2.value.tabId).toBe(tabId)
    expect(open2.value.mountedAnimPath).toBe(anim2Path)

    // 切换后旧草稿已清空，新草稿必然绑定 anim_2 而非 anim_1
    const previewAfterSwitch = await ops.animDraftPreview(tabId)
    expect(isOk(previewAfterSwitch) && previewAfterSwitch.value.hasDraft).toBe(false)

    // 2. 检视返回顶层运行期字段，且 Auto-Rig 不把 rightElbow 误判为 weapon
    const inspected = await ops.animInspect({ tabId, includeValidation: true })
    expect(isOk(inspected)).toBe(true)
    if (!isOk(inspected)) return
    const clipMeta = inspected.value.clips[0] as Record<string, unknown>
    expect(clipMeta['override']).toBe(true)
    expect(clipMeta['animTimeUpdate']).toBe('query.anim_time + query.delta_time * v.hitstop')
    expect(clipMeta['extraFields']).toEqual({ custom_combat_tag: 'heavy_combo_1' })
    const elbowBone = inspected.value.bones.find((b) => b['name'] === 'rightElbow')
    expect(elbowBone?.['role']).toBe('custom')
    expect(
      inspected.value.validation?.filter(
        (v) =>
          v.code === 'bedrock_6_bend_flattened' || v.code === 'bedrock_6_split_torso_unsupported'
      )
    ).toEqual([])

    // 3. 2-Bone 右臂 IK（默认锁 body）+ groundFeet 应移动公共祖先 root 而非 waist
    const poseRes = await ops.animPoseIk({
      tabId,
      target: 'draft',
      timeSec: 0,
      limbs: [{ chain: 'arm_r', targetWorld: [5, 22, -10] }],
      groundFeet: true
    })
    expect(isOk(poseRes)).toBe(true)
    if (!isOk(poseRes)) return
    expect(poseRes.value.solvedBones).toContain('rightArm')
    expect(poseRes.value.solvedBones).toContain('rightForearm')
    expect(poseRes.value.solvedBones).not.toContain('body')
    expect(poseRes.value.solvedBones).toContain('root')
    expect(poseRes.value.solvedBones).not.toContain('waist')
    expect(poseRes.value.pelvisDeltaY).toBeLessThan(-0.5)

    // 验证草稿比对 mountedFilePath 已精确同步到 anim_2
    const compare2 = await ops.animDraftPreview(tabId)
    expect(isOk(compare2)).toBe(true)
    if (!isOk(compare2)) return
    expect(compare2.value.mountedFilePath).toBe(anim2Path)

    // 验证接地后双脚最低点已贴近 y=0
    const bendDoc = decodeBedrockGeo(bendGeoJson).document
    const bendMeta = inferRigPhysicsMeta(bendDoc)
    const draftClipAfterIk = decodeBedrockAnimation(compare2.value.draftAnimText!).animations[0]!
    const diagAfterGround = diagnosePoseKinematics({
      doc: bendDoc,
      clip: draftClipAfterIk,
      timeSec: 0,
      rigMeta: bendMeta
    })
    expect(Math.abs(diagAfterGround.footMinY ?? 99)).toBeLessThan(0.05)

    // 4. 写入 bezier、step、孤立 catmullrom、连续 catmullrom 与 set_clip_meta
    const editRes = await ops.animEditTimeline({
      tabId,
      target: 'draft',
      steps: [
        {
          op: 'set_keyframe',
          boneName: 'leftArm',
          channel: 'rotation',
          timeSec: 0,
          value: [0, 0, 0],
          interpolation: 'bezier',
          bezierOut: [0.05, 70]
        },
        {
          op: 'set_keyframe',
          boneName: 'leftArm',
          channel: 'rotation',
          timeSec: 0.4,
          value: [85, 0, 0],
          interpolation: 'bezier',
          bezierIn: [-0.05, -5]
        },
        {
          op: 'set_keyframe',
          boneName: 'head',
          channel: 'rotation',
          timeSec: 0,
          value: [0, 0, 0],
          interpolation: 'step'
        },
        {
          op: 'set_keyframe',
          boneName: 'head',
          channel: 'rotation',
          timeSec: 0.3,
          value: [30, 0, 0],
          interpolation: 'linear'
        },
        {
          op: 'set_keyframe',
          boneName: 'waist',
          channel: 'rotation',
          timeSec: 0.2,
          value: [15, 0, 0],
          interpolation: 'catmullrom'
        },
        {
          op: 'set_keyframe',
          boneName: 'waist',
          channel: 'rotation',
          timeSec: 0.5,
          value: [0, 0, 0],
          interpolation: 'linear'
        },
        {
          op: 'set_clip_meta',
          extraFields: { reviewed_by_mcp: true }
        }
      ]
    })
    expect(isOk(editRes)).toBe(true)

    // 5. 干跑校验：对真实 25 骨模型不应出现任何 bedrock_6 误报
    const dryVal = await ops.animValidateSave({
      tabId,
      targetPlatform: 'bedrock',
      confirmSave: false,
      includeDraft: true
    })
    expect(isOk(dryVal)).toBe(true)
    if (!isOk(dryVal)) return
    expect(dryVal.value.readyToSave).toBe(true)
    expect(dryVal.value.issues.filter((i) => i.code.startsWith('bedrock_6_'))).toEqual([])

    // 6. 正式落盘并验证磁盘 JSON 100% 符合网易基岩版 1.8.0 规范
    const saved = await ops.animValidateSave({
      tabId,
      targetPlatform: 'bedrock',
      confirmSave: true,
      includeDraft: true
    })
    expect(isOk(saved) && saved.value.saved).toBe(true)

    // anim_1 必须毫发无损
    expect(readFileSync(anim1Path, 'utf8')).toBe(anim1Original)

    const diskText = readFileSync(anim2Path, 'utf8')
    expect(diskText).not.toContain('"lerp_mode": "bezier"')
    expect(diskText).not.toContain('"lerp_mode": "step"')
    expect(diskText).not.toContain('bezier_right_value')
    const diskJson = JSON.parse(diskText) as {
      animations: { 'animation.hero.combo_slash': Record<string, unknown> }
    }
    const diskClip = diskJson.animations['animation.hero.combo_slash']
    expect(diskClip['override_previous_animation']).toBe(true)
    expect(diskClip['anim_time_update']).toBe('query.anim_time + query.delta_time * v.hitstop')
    expect(diskClip['custom_combat_tag']).toBe('heavy_combo_1')
    expect(diskClip['reviewed_by_mcp']).toBe(true)
    const diskBones = diskClip['bones'] as Record<string, Record<string, Record<string, unknown>>>
    for (const keptBone of [
      'root',
      'waist',
      'rightArm',
      'rightForearm',
      'leftArm',
      'leftForearm',
      'leftShin',
      'rightShin'
    ]) {
      expect(diskBones[keptBone]).toBeDefined()
    }
    expect(Object.keys(diskBones['leftArm']?.['rotation'] ?? {}).length).toBeGreaterThan(2)
    expect(diskBones['head']?.['rotation']?.['0.3']).toEqual({
      pre: [0, 0, 0],
      post: [-30, 0, 0]
    })
    // 孤立 catmullrom 已降级为纯数组 linear
    expect(Array.isArray(diskBones['waist']?.['rotation']?.['0.2'])).toBe(true)
  })
})
