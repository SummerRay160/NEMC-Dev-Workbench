/** studio-editor 主进程黑盒验收测试：包对象路由、模型上下文联动、二进制纹理生命周期、域守卫与双端绑定。 */
import { mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createJsonUiEngineHost } from '@etrnex-studio/jsonui-engine'
import { fail, isOk, ok, type Result } from '@workbench/shared'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { STUDIO_EDITOR_CHANNELS } from '../../../shared/ipc/areas/studio-editor'
import type { FileWatcherPort } from '../../infra/file-watcher'
import type { EditorWindowsPort } from '../../windows/editor-windows'
import { encodeRgbaToPng } from './assets'
import { studioEditorRoutes } from './studio-editor.ipc'
import { createStudioEditorService } from './studio-editor.service'

const tempRoots: string[] = []

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempRoots.push(dir)
  return dir
}

function makePng(r: number, g: number, b: number, a = 255): Buffer {
  const rgba = new Uint8Array([r, g, b, a, r ^ 0x55, g, b, a, r, g ^ 0x33, b, a, r, g, b ^ 0x77, a])
  return encodeRgbaToPng(rgba, 2, 2)
}

function makeTga(): Buffer {
  const buf = Buffer.alloc(18 + 2 * 2 * 4)
  buf[2] = 2
  buf.writeUInt16LE(2, 12)
  buf.writeUInt16LE(2, 14)
  buf[16] = 32
  return buf
}

function createAddonFixture() {
  const root = makeTempDir('nw-se-accept-')
  const dir = join(root, 'addon_project')
  const outsideDir = join(root, 'outside')
  const rp = join(dir, 'resource_pack')
  const bp = join(dir, 'behavior_pack')

  mkdirSync(outsideDir, { recursive: true })
  mkdirSync(join(rp, 'ui'), { recursive: true })
  mkdirSync(join(rp, 'models', 'entity'), { recursive: true })
  mkdirSync(join(rp, 'animations'), { recursive: true })
  mkdirSync(join(rp, 'animation_controllers'), { recursive: true })
  mkdirSync(join(rp, 'entity'), { recursive: true })
  mkdirSync(join(rp, 'textures', 'entity'), { recursive: true })
  mkdirSync(join(rp, 'textures', 'ui'), { recursive: true })
  mkdirSync(join(bp, 'ui'), { recursive: true })
  mkdirSync(join(bp, 'scripts'), { recursive: true })

  const outsideSecret = join(outsideDir, 'secret.geo.json')
  writeFileSync(outsideSecret, '{"format_version":"1.12.0"}')

  const uiFile = join(rp, 'ui', 'hud_panel.json')
  writeFileSync(
    uiFile,
    JSON.stringify(
      {
        namespace: 'hud_panel',
        root: {
          type: 'panel',
          size: [240, 140],
          controls: [
            { emblem: { type: 'image', texture: 'textures/ui/badge_old', size: [32, 32] } }
          ]
        }
      },
      null,
      2
    )
  )
  const bpFakeUi = join(bp, 'ui', 'not_ui.json')
  writeFileSync(bpFakeUi, '{"ignored":true}')

  const pngBytes = makePng(180, 90, 240)
  const texPng = join(rp, 'textures', 'entity', 'sentinel.png')
  const texMcmeta = join(rp, 'textures', 'entity', 'sentinel.png.mcmeta')
  writeFileSync(texPng, pngBytes)
  writeFileSync(texMcmeta, JSON.stringify({ animation: { frametime: 4 } }, null, 2))

  const texTga = join(rp, 'textures', 'entity', 'cape.tga')
  writeFileSync(texTga, makeTga())

  const texSet = join(rp, 'textures', 'entity', 'sentinel.texture_set.json')
  writeFileSync(
    texSet,
    JSON.stringify({ format_version: '1.16.100', 'minecraft:texture_set': { color: 'sentinel' } })
  )

  const uiSlicePng = join(rp, 'textures', 'ui', 'frame.png')
  const uiSliceJson = join(rp, 'textures', 'ui', 'frame.json')
  writeFileSync(uiSlicePng, makePng(30, 180, 220))
  writeFileSync(uiSliceJson, JSON.stringify({ nineslice_size: 4, base_size: [16, 16] }))

  const modelFile = join(rp, 'models', 'entity', 'sentinel.geo.json')
  writeFileSync(
    modelFile,
    JSON.stringify(
      {
        format_version: '1.12.0',
        'minecraft:geometry': [
          {
            description: { identifier: 'geometry.sentinel', texture_width: 64, texture_height: 64 },
            bones: [{ name: 'body', pivot: [0, 0, 0] }]
          }
        ]
      },
      null,
      2
    )
  )

  const animFile = join(rp, 'animations', 'sentinel.animation.json')
  writeFileSync(
    animFile,
    JSON.stringify({
      format_version: '1.8.0',
      animations: { 'animation.sentinel.idle': { loop: true, animation_length: 1.0 } }
    })
  )

  const ctrlFile = join(rp, 'animation_controllers', 'sentinel.animation_controllers.json')
  writeFileSync(
    ctrlFile,
    JSON.stringify({
      format_version: '1.10.0',
      animation_controllers: {
        'controller.animation.sentinel': {
          initial_state: 'idle',
          states: { idle: { animations: ['idle'] } }
        }
      }
    })
  )

  const entityFile = join(rp, 'entity', 'sentinel.entity.json')
  writeFileSync(
    entityFile,
    JSON.stringify({
      format_version: '1.10.0',
      'minecraft:client_entity': {
        description: {
          identifier: 'demo:sentinel',
          textures: { default: 'textures/entity/sentinel' },
          geometry: { default: 'geometry.sentinel' },
          animations: {
            idle: 'animation.sentinel.idle',
            ctrl: 'controller.animation.sentinel'
          }
        }
      }
    })
  )

  const bbmodelFile = join(rp, 'sentinel.bbmodel')
  writeFileSync(
    bbmodelFile,
    JSON.stringify({
      meta: { format_version: '4.10', model_format: 'bedrock' },
      resolution: { width: 64, height: 64 },
      textures: [{ id: '0', name: 'sentinel', relative_path: 'textures/entity/sentinel.png' }],
      elements: [
        {
          uuid: 'cube_body',
          name: 'body_cube',
          faces: { north: { uv: [0, 0, 16, 16], texture: 0 } }
        }
      ]
    })
  )

  return {
    id: 'proj_accept',
    name: 'AddonAccept',
    dir,
    outsideDir,
    rp,
    bp,
    outsideSecret,
    uiFile,
    bpFakeUi,
    texPng,
    texMcmeta,
    pngBytes,
    texTga,
    texSet,
    uiSliceJson,
    modelFile,
    animFile,
    ctrlFile,
    entityFile,
    bbmodelFile
  }
}

function createServiceHarness(
  fixture: ReturnType<typeof createAddonFixture>,
  opts?: { readonly openInBlockbench?: (filePath: string) => Promise<Result<null>> }
) {
  const host = createJsonUiEngineHost()
  const sent: { readonly windowId: string; readonly channel: string; readonly payload: unknown }[] =
    []
  const closedWindows: string[] = []
  let onClosedCb: ((id: string) => void) | null = null

  const windows: EditorWindowsPort = {
    open: () => undefined,
    focus: () => true,
    close: (id) => {
      closedWindows.push(id)
      onClosedCb?.(id)
    },
    send: (windowId, channel, payload) => {
      sent.push({ windowId, channel, payload })
    },
    onClosed: (fn) => {
      onClosedCb = fn
      return () => {
        if (onClosedCb === fn) onClosedCb = null
      }
    },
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
      renderScene: async (opts) => host.renderScene(opts),
      invalidatePack: async (root) => host.invalidatePack(root),
      dispose: () => undefined
    },
    watcher,
    projectOf: async () =>
      ok({
        id: fixture.id,
        name: fixture.name,
        dir: fixture.dir,
        packs: [
          { kind: 'resource' as const, path: fixture.rp, name: 'RP' },
          { kind: 'behavior' as const, path: fixture.bp, name: 'BP' }
        ]
      }),
    currentDevPackPath: async () => null,
    openPath: async () => undefined,
    revealPath: () => undefined,
    openInBlockbench: opts?.openInBlockbench,
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }
  })

  return { service, sent, closedWindows }
}

afterEach(() => {
  while (tempRoots.length > 0) {
    rmSync(tempRoots.pop()!, { recursive: true, force: true })
  }
})

describe('Acceptance: studio-editor 包对象路由、上下文关联与越界防护', () => {
  it('扫描并按行为包/资源包目录语义路由打开 jsonui、model/anim 与 texture_inspector', async () => {
    const fx = createAddonFixture()
    const { service } = createServiceHarness(fx)

    const opened = await service.openProject({ projectId: fx.id, filePath: fx.uiFile })
    expect(isOk(opened)).toBe(true)
    if (!isOk(opened)) return
    const windowId = opened.value.windowId

    const state = await service.windowState(windowId)
    expect(isOk(state)).toBe(true)
    if (isOk(state)) {
      const byName = new Map(state.value.projectFiles.map((f) => [f.name, f]))
      expect(byName.get('hud_panel.json')).toMatchObject({
        assetKind: 'ui',
        packKind: 'resource',
        openableInStudio: true
      })
      expect(byName.get('not_ui.json')).toMatchObject({
        assetKind: 'json',
        packKind: 'behavior',
        openableInStudio: false
      })
      expect(byName.get('sentinel.geo.json')).toMatchObject({
        assetKind: 'model',
        openableInStudio: true
      })
      expect(byName.get('sentinel.animation.json')).toMatchObject({
        assetKind: 'animation',
        openableInStudio: true
      })
      expect(byName.get('sentinel.bbmodel')).toMatchObject({
        assetKind: 'bbmodel',
        openableInStudio: true
      })
      expect(byName.get('sentinel.png')).toMatchObject({
        assetKind: 'texture',
        openableInStudio: true
      })
      expect(byName.get('cape.tga')).toMatchObject({
        assetKind: 'texture',
        openableInStudio: true
      })
      expect(byName.get('sentinel.texture_set.json')).toMatchObject({
        assetKind: 'texture_meta',
        openableInStudio: true
      })
      expect(byName.get('frame.json')).toMatchObject({
        assetKind: 'texture_meta',
        openableInStudio: true
      })
    }

    const targets = [
      fx.modelFile,
      fx.animFile,
      fx.bbmodelFile,
      fx.texPng,
      fx.texTga,
      fx.texSet,
      fx.uiSliceJson
    ]
    const tabByPath = new Map<string, string>()
    for (const fp of targets) {
      const res = await service.openFile({ windowId, projectId: fx.id, filePath: fp })
      expect(isOk(res)).toBe(true)
      if (isOk(res)) tabByPath.set(fp, res.value.tabId)
    }

    const afterOpen = await service.windowState(windowId)
    expect(isOk(afterOpen)).toBe(true)
    if (isOk(afterOpen)) {
      const tabMap = new Map(afterOpen.value.tabs.map((t) => [t.tabId, t]))
      expect(tabMap.get(opened.value.tabId!)).toMatchObject({ kind: 'jsonui' })
      expect(tabMap.get(tabByPath.get(fx.modelFile)!)).toMatchObject({
        kind: 'model_anim',
        editorSubmode: 'model'
      })
      expect(tabMap.get(tabByPath.get(fx.animFile)!)).toMatchObject({
        kind: 'model_anim',
        editorSubmode: 'animation'
      })
      expect(tabMap.get(tabByPath.get(fx.bbmodelFile)!)).toMatchObject({
        kind: 'model_anim',
        editorSubmode: 'model'
      })
      for (const texPath of [fx.texPng, fx.texTga, fx.texSet, fx.uiSliceJson]) {
        expect(tabMap.get(tabByPath.get(texPath)!)).toMatchObject({
          kind: 'model_anim',
          editorSubmode: 'texture_inspector'
        })
      }
    }
  })

  it('打开模型自动关联实体/贴图/动画，支持贴图搜索并拦截项目外路径越界访问', async () => {
    const fx = createAddonFixture()
    const { service } = createServiceHarness(fx)

    const opened = await service.openProject({ projectId: fx.id, filePath: fx.modelFile })
    expect(isOk(opened)).toBe(true)
    if (!isOk(opened)) return

    const loaded = await service.modelLoad(opened.value.tabId!)
    expect(isOk(loaded)).toBe(true)
    if (isOk(loaded)) {
      expect(loaded.value.context.entities.map((e) => e.name)).toContain('sentinel.entity.json')
      expect(loaded.value.context.animations.map((a) => a.name)).toContain(
        'sentinel.animation.json'
      )
      expect(loaded.value.context.controllers.map((c) => c.name)).toContain(
        'sentinel.animation_controllers.json'
      )
      const tex = loaded.value.context.textures.find(
        (t) => t.textureRef === 'textures/entity/sentinel'
      )
      expect(tex).toBeDefined()
      expect(Buffer.from(tex!.bytes)).toEqual(fx.pngBytes)
    }

    const searchRes = await service.assetSearchTextures({ projectId: fx.id, query: 'textures/' })
    expect(isOk(searchRes)).toBe(true)
    if (isOk(searchRes)) {
      const refs = searchRes.value.items.map((i) => i.textureRef)
      expect(refs).toContain('textures/entity/sentinel')
      expect(refs).toContain('textures/entity/cape')
      expect(refs).toContain('textures/ui/frame')
    }

    const escapeByRel = await service.openFile({
      windowId: opened.value.windowId,
      projectId: fx.id,
      filePath: join(fx.dir, '..', 'outside', 'secret.geo.json')
    })
    expect(isOk(escapeByRel)).toBe(false)
    if (!isOk(escapeByRel)) expect(escapeByRel.code).toBe('editor_file_outside_project')

    const escapeByAbs = await service.openFile({
      windowId: opened.value.windowId,
      projectId: fx.id,
      filePath: fx.outsideSecret
    })
    expect(isOk(escapeByAbs)).toBe(false)
    if (!isOk(escapeByAbs)) expect(escapeByAbs.code).toBe('editor_file_outside_project')
  })
})

describe('Acceptance: 二进制贴图完整生命周期、session.kind 守卫与双端纹理绑定', () => {
  it('二进制 PNG 在 open/inspect/commit/detach/merge/undo/redo/save/reload 及 save-and-close 全程零 UTF-8 损坏', async () => {
    const fx = createAddonFixture()
    const { service, closedWindows } = createServiceHarness(fx)

    const opened = await service.openProject({ projectId: fx.id, filePath: fx.uiFile })
    expect(isOk(opened)).toBe(true)
    if (!isOk(opened)) return
    const winA = opened.value.windowId

    const texOpened = await service.openFile({
      windowId: winA,
      projectId: fx.id,
      filePath: fx.texPng
    })
    expect(isOk(texOpened)).toBe(true)
    if (!isOk(texOpened)) return
    const texTabId = texOpened.value.tabId

    const inspected = await service.textureInspect(texTabId)
    expect(isOk(inspected)).toBe(true)
    if (!isOk(inspected)) return
    expect(Buffer.from(inspected.value.bytes!)).toEqual(fx.pngBytes)
    expect(inspected.value.sidecarKind).toBe('mcmeta')

    // 验证二进制字节中包含非 UTF-8 序列（例如 PNG 头 0x89 与高字节像素数据），严禁被解码损坏
    expect(inspected.value.bytes![0]).toBe(0x89)

    const pngStep1 = makePng(12, 230, 145)
    const sidecarStep1 = JSON.stringify({ animation: { frametime: 6 } })
    const committed = await service.textureCommit({
      tabId: texTabId,
      bytes: pngStep1,
      sidecarText: sidecarStep1
    })
    expect(isOk(committed) && committed.value.dirty && committed.value.canUndo).toBe(true)

    const detached = await service.detachTab(winA, texTabId)
    expect(isOk(detached)).toBe(true)
    if (!isOk(detached)) return
    const winB = detached.value.newWindowId

    const merged = await service.mergeTab({ fromWindowId: winB, toWindowId: winA, tabId: texTabId })
    expect(isOk(merged)).toBe(true)

    // 合页后撤销栈与二进制字节完整保留
    const undone = await service.textureHistory({ tabId: texTabId, dir: 'undo' })
    expect(isOk(undone)).toBe(true)
    if (isOk(undone)) {
      expect(undone.value.dirty).toBe(false)
      expect(undone.value.canRedo).toBe(true)
      expect(Buffer.from(undone.value.bytes!)).toEqual(fx.pngBytes)
    }

    const redone = await service.textureHistory({ tabId: texTabId, dir: 'redo' })
    expect(isOk(redone)).toBe(true)
    if (isOk(redone)) {
      expect(redone.value.dirty).toBe(true)
      expect(Buffer.from(redone.value.bytes!)).toEqual(pngStep1)
      expect(redone.value.sidecarText).toBe(sidecarStep1)
    }

    const saved = await service.textureSavePng({ tabId: texTabId })
    expect(isOk(saved) && saved.value.dirty === false).toBe(true)

    // 关闭并重新打开以验证磁盘持久化字节及重新加载零损坏
    await service.closeTab({ windowId: winA, tabId: texTabId })
    const reloadedTab = await service.openFile({
      windowId: winA,
      projectId: fx.id,
      filePath: fx.texPng
    })
    expect(isOk(reloadedTab)).toBe(true)
    if (!isOk(reloadedTab)) return
    const reloadedInspect = await service.textureInspect(reloadedTab.value.tabId)
    expect(isOk(reloadedInspect)).toBe(true)
    if (isOk(reloadedInspect)) {
      expect(Buffer.from(reloadedInspect.value.bytes!)).toEqual(pngStep1)
      expect(reloadedInspect.value.sidecarText).toBe(sidecarStep1)
    }

    // 再次提交修改并使用 confirmCloseWindow('save-and-close') 验证二进制 + sidecar 原子落盘
    const pngStep2 = makePng(245, 30, 95)
    const sidecarStep2 = JSON.stringify({ animation: { frametime: 12 } })
    await service.textureCommit({
      tabId: reloadedTab.value.tabId,
      bytes: pngStep2,
      sidecarText: sidecarStep2
    })
    const closeSaved = await service.confirmCloseWindow({
      windowId: winA,
      action: 'save-and-close'
    })
    expect(isOk(closeSaved)).toBe(true)
    expect(closedWindows).toContain(winA)
    expect(readFileSync(fx.texPng)).toEqual(pngStep2)
    expect(readFileSync(fx.texMcmeta, 'utf8')).toBe(sidecarStep2)
  })

  it('严格执行 session.kind 守卫并支持 textureBindToTab 双端绑定', async () => {
    const fx = createAddonFixture()
    const { service, sent } = createServiceHarness(fx)

    const opened = await service.openProject({ projectId: fx.id, filePath: fx.uiFile })
    expect(isOk(opened)).toBe(true)
    if (!isOk(opened)) return
    const windowId = opened.value.windowId
    const uiTabId = opened.value.tabId!

    const modelRes = await service.openFile({ windowId, projectId: fx.id, filePath: fx.modelFile })
    const bbRes = await service.openFile({ windowId, projectId: fx.id, filePath: fx.bbmodelFile })
    expect(isOk(modelRes) && isOk(bbRes)).toBe(true)
    if (!isOk(modelRes) || !isOk(bbRes)) return
    const modelTabId = modelRes.value.tabId
    const bbTabId = bbRes.value.tabId

    // JSON UI 操作落在 model_anim 标签必须返回 editor_session_kind_mismatch
    const jsonUiGuards: readonly Result<unknown>[] = await Promise.all([
      service.renderJsonUi({ tabId: modelTabId }),
      service.previewJsonUiNode({ tabId: modelTabId, nodePath: '/root' }),
      service.mutateJsonUi({
        tabId: modelTabId,
        mutation: { kind: 'toggleVisible', targetPath: '/root' }
      }),
      service.batchMutateJsonUi({ tabId: modelTabId, mutations: [] }),
      service.screenshotJsonUi({ tabId: modelTabId }),
      service.draftPreview({ tabId: modelTabId }),
      service.draftApply({ tabId: modelTabId }),
      service.draftDiscard({ tabId: modelTabId }),
      service.mockupList(modelTabId),
      service.designAssets({ tabId: modelTabId }),
      service.reloadSession({ tabId: modelTabId })
    ])
    for (const res of jsonUiGuards) {
      expect(isOk(res)).toBe(false)
      if (!isOk(res)) expect(res.code).toBe('editor_session_kind_mismatch')
    }

    // model_anim 操作落在 jsonui 标签必须返回 editor_session_kind_mismatch
    const modelAnimGuards: readonly Result<unknown>[] = await Promise.all([
      service.modelLoad(uiTabId),
      service.modelCommit({ tabId: uiTabId, nextText: '{}' }),
      service.modelHistory({ tabId: uiTabId, dir: 'undo' }),
      service.textureInspect(uiTabId),
      service.textureCommit({ tabId: uiTabId, sidecarText: '{}' }),
      service.textureHistory({ tabId: uiTabId, dir: 'undo' }),
      service.textureSavePng({ tabId: uiTabId })
    ])
    for (const res of modelAnimGuards) {
      expect(isOk(res)).toBe(false)
      if (!isOk(res)) expect(res.code).toBe('editor_session_kind_mismatch')
    }

    // 双端绑定：先绑定到 jsonui image 控件，再绑定到 model_anim 会话
    const bindUi = await service.textureBindToTab({
      targetTabId: uiTabId,
      textureRef: 'pack://textures/ui/frame.png',
      targetNodePath: '/root/emblem'
    })
    expect(isOk(bindUi)).toBe(true)
    if (isOk(bindUi)) {
      expect(bindUi.value.targetKind).toBe('jsonui')
      expect(bindUi.value.applied).toBe(true)
    }
    const uiScene = await service.renderJsonUi({ tabId: uiTabId, skipRaster: true })
    expect(isOk(uiScene)).toBe(true)
    if (isOk(uiScene)) {
      expect(uiScene.value.nodes.find((n) => n.path === '/root/emblem')?.texture).toBe(
        'textures/ui/frame'
      )
    }

    const bindModel = await service.textureBindToTab({
      targetTabId: bbTabId,
      textureRef: 'textures/ui/frame',
      targetNodePath: 'cube_body',
      targetFace: 'north'
    })
    expect(isOk(bindModel)).toBe(true)
    if (isOk(bindModel)) {
      expect(bindModel.value.targetKind).toBe('model_anim')
      expect(bindModel.value.applied).toBe(true)
    }
    const loadedBb = await service.modelLoad(bbTabId)
    expect(isOk(loadedBb) && loadedBb.value.text).toContain('textures/ui/frame')
    expect(sent.some((m) => m.channel === 'studio-editor:scene-changed')).toBe(true)
  })
})

describe('Acceptance: Open in Blockbench 安全边界、资产白名单与 IPC 注册', () => {
  it('允许打开项目内的 model/animation/texture 等合法资产并传递解析后绝对路径', async () => {
    const fx = createAddonFixture()
    const openInBlockbench = vi.fn(async (_filePath: string) => ok(null))
    const { service } = createServiceHarness(fx, { openInBlockbench })

    for (const target of [fx.modelFile, fx.animFile, fx.texPng, fx.bbmodelFile, fx.entityFile]) {
      const res = await service.openInBlockbench({ projectId: fx.id, filePath: target })
      expect(isOk(res)).toBe(true)
      if (isOk(res)) expect(res.value).toBeNull()
    }

    expect(openInBlockbench.mock.calls.map((c) => c[0])).toEqual([
      resolve(fx.modelFile),
      resolve(fx.animFile),
      resolve(fx.texPng),
      resolve(fx.bbmodelFile),
      resolve(fx.entityFile)
    ])
  })

  it('拦截路径穿越、符号链接/目录联接逃逸、伪装目录与危险可执行脚本', async () => {
    const fx = createAddonFixture()
    const openInBlockbench = vi.fn(async (_filePath: string) => ok(null))
    const { service } = createServiceHarness(fx, { openInBlockbench })

    const traversal = await service.openInBlockbench({
      projectId: fx.id,
      filePath: join(fx.dir, '..', 'outside', 'secret.geo.json')
    })
    expect(isOk(traversal)).toBe(false)
    if (!isOk(traversal)) expect(traversal.code).toBe('editor_file_outside_project')

    const junctionDir = join(fx.rp, 'models', 'escape_junction')
    symlinkSync(fx.outsideDir, junctionDir, process.platform === 'win32' ? 'junction' : 'dir')
    const viaJunction = await service.openInBlockbench({
      projectId: fx.id,
      filePath: join(junctionDir, 'secret.geo.json')
    })
    expect(isOk(viaJunction)).toBe(false)
    if (!isOk(viaJunction)) expect(viaJunction.code).toBe('editor_file_outside_project')

    const fakeModelDir = join(fx.rp, 'models', 'entity', 'fake.geo.json')
    mkdirSync(fakeModelDir, { recursive: true })
    const dirRes = await service.openInBlockbench({ projectId: fx.id, filePath: fakeModelDir })
    expect(isOk(dirRes)).toBe(false)
    if (!isOk(dirRes)) expect(dirRes.code).toBe('editor_file_unreadable')

    for (const ext of ['.exe', '.bat', '.ps1', '.js']) {
      const blockedFile = join(fx.bp, 'scripts', `payload${ext}`)
      writeFileSync(blockedFile, 'stub')
      const res = await service.openInBlockbench({ projectId: fx.id, filePath: blockedFile })
      expect(isOk(res)).toBe(false)
      if (!isOk(res)) expect(res.code).toBe('editor_file_outside_project')
    }

    expect(openInBlockbench).not.toHaveBeenCalled()
  })

  it('拦截不支持的资产类型并传播 blockbench_missing / blockbench_launch_failed', async () => {
    const fx = createAddonFixture()
    const pyScript = join(fx.bp, 'scripts', 'logic.py')
    writeFileSync(pyScript, 'print("ok")\n')

    const openInBlockbench = vi.fn(async (_filePath: string): Promise<Result<null>> => ok(null))
    const { service } = createServiceHarness(fx, { openInBlockbench })

    for (const unsupported of [fx.uiFile, pyScript, fx.texMcmeta, fx.bpFakeUi]) {
      const res = await service.openInBlockbench({ projectId: fx.id, filePath: unsupported })
      expect(isOk(res)).toBe(false)
      if (!isOk(res)) expect(res.code).toBe('blockbench_unsupported_file')
    }
    expect(openInBlockbench).not.toHaveBeenCalled()

    openInBlockbench.mockResolvedValueOnce(
      fail('invalid', '没有找到 Blockbench', { code: 'blockbench_missing' })
    )
    const missingRes = await service.openInBlockbench({ projectId: fx.id, filePath: fx.modelFile })
    expect(isOk(missingRes)).toBe(false)
    if (!isOk(missingRes)) expect(missingRes.code).toBe('blockbench_missing')

    openInBlockbench.mockResolvedValueOnce(
      fail('internal', '无法启动 Blockbench', { code: 'blockbench_launch_failed' })
    )
    const launchFailRes = await service.openInBlockbench({
      projectId: fx.id,
      filePath: fx.modelFile
    })
    expect(isOk(launchFailRes)).toBe(false)
    if (!isOk(launchFailRes)) expect(launchFailRes.code).toBe('blockbench_launch_failed')

    const noDepHarness = createServiceHarness(fx)
    const noDepRes = await noDepHarness.service.openInBlockbench({
      projectId: fx.id,
      filePath: fx.modelFile
    })
    expect(isOk(noDepRes)).toBe(false)
    if (!isOk(noDepRes)) expect(noDepRes.code).toBe('blockbench_missing')
  })

  it('注册 studio-editor:open-in-blockbench IPC 通道与路由', async () => {
    expect(STUDIO_EDITOR_CHANNELS).toContain('studio-editor:open-in-blockbench')
    const fx = createAddonFixture()
    const openInBlockbench = vi.fn(async (_filePath: string) => ok(null))
    const { service } = createServiceHarness(fx, { openInBlockbench })
    const route = studioEditorRoutes(service).find(
      (r) => r.channel === 'studio-editor:open-in-blockbench'
    )
    expect(route).toBeDefined()
    const parsed = route!.schema.safeParse({ projectId: fx.id, filePath: fx.modelFile })
    expect(parsed.success).toBe(true)
    if (parsed.success) {
      const res = await route!.handle(parsed.data)
      expect(isOk(res)).toBe(true)
      expect(openInBlockbench).toHaveBeenCalledWith(resolve(fx.modelFile))
    }
  })
})
