import {
  buildProceduralPlayerRigDocument,
  decodeBedrockGeo,
  hasRenderableSceneNodes,
  type AnimationClip,
  type AnimationController,
  type SceneDocument
} from '@workbench/mc-model-anim-engine'
import { isOk, ok, type Result } from '@workbench/shared'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, effectScope, nextTick, ref, shallowRef } from 'vue'
import type {
  ModelLoadResult,
  PreviewRigCandidateSummary,
  PreviewRigLoadResult,
  ProjectAssetEntry
} from '../../../../../../../shared/dto/studio-editor'
import { studioEditorApi } from '../../../studio-editor-api'
import { GpuTextureCache, type ExtendedWebGLRendererHost } from '../rendering'
import { resolveMappedTextureAsset } from '../rendering/nodes/texture-resolver'
import type { PerTab3DState } from '../rendering/types'
import {
  buildProceduralPlayerSkinRgba,
  countSceneBones,
  countSceneCubes,
  PREVIEW_PREFS_MAX_ENTRIES,
  PREVIEW_PREFS_STORAGE_KEY,
  rankPreviewRigCandidates,
  readPreviewPrefsEntry,
  resolveBuiltinPlayerGeoDoc,
  writePreviewPrefsEntry
} from './rig/preview-rig-ranking'
import { useModelAnimContext, type ModelAnimSessionApi } from './session/use-model-anim-context'
import { usePreviewRig } from './rig/use-preview-rig'
import { useRigAttachments } from './rig/use-rig-attachments'

vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (key: string) => key, te: () => true })
}))

vi.mock('naive-ui', () => ({
  useMessage: () => ({ success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() })
}))

vi.mock('../../../../../composables/use-request', () => ({
  useRequest: () => ({
    run: async <T>(call: () => Promise<Result<T>>) => {
      const r = await call()
      return isOk(r) ? r.value : undefined
    },
    failureText: () => null
  })
}))

function createMemoryStorage(): Storage {
  const map = new Map<string, string>()
  return {
    get length() {
      return map.size
    },
    clear: () => map.clear(),
    getItem: (key) => map.get(key) ?? null,
    key: (idx) => [...map.keys()][idx] ?? null,
    removeItem: (key) => {
      map.delete(key)
    },
    setItem: (key, val) => {
      map.set(key, val)
    }
  }
}

function makeClip(name: string, boneNames: readonly string[]): AnimationClip {
  return {
    id: name,
    name,
    loop: 'loop',
    override: false,
    length: 1,
    snapping: 24,
    tracks: boneNames.map((boneName) => ({
      boneName,
      channel: 'rotation' as const,
      keyframes: [
        {
          id: `kf_${boneName}`,
          time: 0,
          interpolation: 'linear' as const,
          uniform: true,
          dataPoints: [{ pre: [0, 15, 0] }]
        }
      ]
    })),
    effects: []
  }
}

describe('preview-rig-ranking & local preferences', () => {
  const prevStorage = globalThis.localStorage

  beforeEach(() => {
    Object.defineProperty(globalThis, 'localStorage', {
      value: createMemoryStorage(),
      configurable: true,
      writable: true
    })
  })

  afterEach(() => {
    Object.defineProperty(globalThis, 'localStorage', {
      value: prevStorage,
      configurable: true,
      writable: true
    })
  })

  it('按骨骼重合率、文件名相似度、实体直接引用与上次使用标记排序候选模型', () => {
    const candidates: PreviewRigCandidateSummary[] = [
      {
        filePath: '/proj/models/entity/slime.geo.json',
        relativePath: 'models/entity/slime.geo.json',
        name: 'slime.geo.json',
        assetKind: 'model',
        identifier: 'geometry.slime',
        boneNames: ['body'],
        linkedGeometryIds: [],
        linkedAnimationIds: []
      },
      {
        filePath: '/proj/models/entity/knight.geo.json',
        relativePath: 'models/entity/knight.geo.json',
        name: 'knight.geo.json',
        assetKind: 'model',
        identifier: 'geometry.knight',
        boneNames: ['head', 'body', 'rightArm', 'leftArm', 'rightLeg'],
        linkedGeometryIds: [],
        linkedAnimationIds: []
      },
      {
        filePath: '/proj/entity/knight.entity.json',
        relativePath: 'entity/knight.entity.json',
        name: 'knight.entity.json',
        assetKind: 'entity',
        identifier: 'demo:knight',
        boneNames: [],
        linkedGeometryIds: ['geometry.knight'],
        linkedAnimationIds: ['animation.knight.slash']
      }
    ]
    const clip = makeClip('animation.knight.slash', ['head', 'body', 'rightArm', 'leftArm'])
    const ranked = rankPreviewRigCandidates(candidates, {
      activeClip: clip,
      activeFilePath: 'animations/knight.animation.json',
      lastUsedRelativePath: 'models/entity/knight.geo.json'
    })

    // knight.entity.json 关联了 geometry.knight（4/4 骨骼）+ 文件名命中 + 实体直链加分，排第 1
    expect(ranked[0]?.candidate.relativePath).toBe('entity/knight.entity.json')
    expect(ranked[0]?.boneOverlapCount).toBe(4)
    expect(ranked[0]?.totalTrackBones).toBe(4)
    expect(ranked[1]?.candidate.relativePath).toBe('models/entity/knight.geo.json')
    expect(ranked[1]?.lastUsed).toBe(true)
    expect(ranked[2]?.candidate.relativePath).toBe('models/entity/slime.geo.json')
  })

  it('支持本地偏好 LRU 淘汰上限 100 条并忽略非项目外部载体', () => {
    for (let i = 0; i < PREVIEW_PREFS_MAX_ENTRIES + 12; i++) {
      writePreviewPrefsEntry('proj_1', `animations/clip_${i}.animation.json`, {
        rig: { kind: 'project', relativePath: `models/entity/mob_${i}.geo.json` }
      })
    }
    const raw = globalThis.localStorage.getItem(PREVIEW_PREFS_STORAGE_KEY)
    expect(raw).toBeTruthy()
    const parsed = JSON.parse(raw!) as Record<string, unknown>
    expect(Object.keys(parsed).length).toBe(PREVIEW_PREFS_MAX_ENTRIES)

    // 传入非法 external rig 时不写入外部路径
    writePreviewPrefsEntry('proj_1', 'animations/test.animation.json', {
      rig: { kind: 'external' as 'project', relativePath: 'C:/secret/external.geo.json' }
    })
    const entry = readPreviewPrefsEntry('proj_1', 'animations/test.animation.json')
    expect(entry?.rig).toBeUndefined()
  })

  it('在 Bedrock 1.8.0 继承语法导致少于 6 骨或 0 方块时回退程序化 6 骨玩家人偶与占位皮肤', () => {
    const legacy180 = JSON.stringify({
      format_version: '1.8.0',
      'geometry.humanoid.customSlim:geometry.humanoid.custom': {
        texturewidth: 64,
        textureheight: 64,
        bones: [{ name: 'rightArm', pivot: [-5, 21.5, 0] }]
      }
    })
    const decoded = decodeBedrockGeo(legacy180, {
      geometryIdentifier: 'geometry.humanoid.customSlim'
    })
    expect(countSceneBones(decoded.document)).toBeLessThan(6)
    expect(countSceneCubes(decoded.document)).toBe(0)

    const fallbackDoc = buildProceduralPlayerRigDocument('alex')
    expect(hasRenderableSceneNodes(fallbackDoc)).toBe(true)
    expect(countSceneBones(fallbackDoc)).toBeGreaterThanOrEqual(6)
    expect(countSceneCubes(fallbackDoc)).toBeGreaterThan(0)
    expect(fallbackDoc.textures.some((t) => t.id === 'vanilla_player_skin')).toBe(true)

    const skinRgba = buildProceduralPlayerSkinRgba('alex')
    expect(skinRgba.byteLength).toBe(64 * 64 * 4)
    expect(skinRgba[3]).toBe(255)

    // 单体 1.8.0 继承触发程序化 6 骨兜底
    const singleSlimRes = resolveBuiltinPlayerGeoDoc(
      {
        available: true,
        geometryText: legacy180,
        steveTextureBytes: new Uint8Array([1, 2, 3, 4]),
        alexTextureBytes: new Uint8Array([5, 6, 7, 8])
      },
      'alex'
    )
    expect(singleSlimRes.usedVanillaGeo).toBe(false)
    expect(singleSlimRes.doc.modelIdentifier).toBe('geometry.humanoid.customSlim')
    expect(countSceneBones(singleSlimRes.doc)).toBeGreaterThanOrEqual(6)
    expect(countSceneCubes(singleSlimRes.doc)).toBeGreaterThan(0)
    expect(singleSlimRes.doc.textures.some((t) => t.id === 'vanilla_player_skin')).toBe(true)

    // 真实多条目 1.8.0 player.geo.json（同时包含 custom 与 customSlim:custom）时，alex 应识别 customSlim 并触发程序化兜底而非误用 custom
    const multi180 = JSON.stringify({
      format_version: '1.8.0',
      'geometry.humanoid.custom': {
        texturewidth: 64,
        textureheight: 64,
        bones: [
          {
            name: 'head',
            pivot: [0, 24, 0],
            cubes: [{ origin: [-4, 24, -4], size: [8, 8, 8], uv: [0, 0] }]
          },
          {
            name: 'body',
            pivot: [0, 24, 0],
            cubes: [{ origin: [-4, 12, -2], size: [8, 12, 4], uv: [16, 16] }]
          },
          {
            name: 'rightArm',
            pivot: [-5, 22, 0],
            cubes: [{ origin: [-8, 12, -2], size: [4, 12, 4], uv: [40, 16] }]
          },
          {
            name: 'leftArm',
            pivot: [5, 22, 0],
            cubes: [{ origin: [4, 12, -2], size: [4, 12, 4], uv: [40, 16] }]
          },
          {
            name: 'rightLeg',
            pivot: [-1.9, 12, 0],
            cubes: [{ origin: [-3.9, 0, -2], size: [4, 12, 4], uv: [0, 16] }]
          },
          {
            name: 'leftLeg',
            pivot: [1.9, 12, 0],
            cubes: [{ origin: [-0.1, 0, -2], size: [4, 12, 4], uv: [0, 16] }]
          }
        ]
      },
      'geometry.humanoid.customSlim:geometry.humanoid.custom': {
        bones: [{ name: 'rightArm', pivot: [-5, 21.5, 0] }]
      }
    })
    const multiSlimRes = resolveBuiltinPlayerGeoDoc(
      {
        available: true,
        geometryText: multi180,
        steveTextureBytes: new Uint8Array([1, 2, 3, 4]),
        alexTextureBytes: new Uint8Array([5, 6, 7, 8])
      },
      'alex'
    )
    expect(multiSlimRes.usedVanillaGeo).toBe(false)
    expect(multiSlimRes.doc.modelIdentifier).toBe('geometry.humanoid.customSlim')
  })

  it('控制器同步切换文件时不清空本地 controllerContext，恢复实体与独立短名绑定且 clearPreviewRig 保留挂载动画', async () => {
    const projectFiles = ref<readonly ProjectAssetEntry[]>([
      {
        filePath: 'D:/p/entity/hero.entity.json',
        relativePath: 'entity/hero.entity.json',
        dir: 'entity',
        name: 'hero.entity.json',
        category: 'json',
        packKind: 'resource',
        packRoot: 'D:/p',
        packName: 'rp',
        assetKind: 'entity',
        openableInStudio: true
      },
      {
        filePath: 'D:/p/animations/extra.animation.json',
        relativePath: 'animations/extra.animation.json',
        dir: 'animations',
        name: 'extra.animation.json',
        category: 'json',
        packKind: 'resource',
        packRoot: 'D:/p',
        packName: 'rp',
        assetKind: 'animation',
        openableInStudio: true
      }
    ])
    writePreviewPrefsEntry('proj1', 'animation_controllers/hero.animation_controllers.json', {
      rig: { kind: 'project', relativePath: 'entity/hero.entity.json' },
      controllerContext: {
        entityRelativePath: 'entity/hero.entity.json',
        mountedAnimRelativePaths: ['animations/extra.animation.json'],
        shortNameBindings: { walk: 'animation.extra.walk_override' }
      }
    })
    const heroGeo = JSON.stringify({
      format_version: '1.12.0',
      'minecraft:geometry': [
        {
          description: { identifier: 'geometry.hero', texture_width: 64, texture_height: 64 },
          bones: [
            {
              name: 'body',
              pivot: [0, 0, 0],
              cubes: [{ origin: [0, 0, 0], size: [1, 1, 1], uv: [0, 0] }]
            }
          ]
        }
      ]
    })
    const entityAnim = JSON.stringify({
      format_version: '1.8.0',
      animations: {
        'animation.hero.walk': { loop: true, bones: { body: { position: [0, 0, 0] } } }
      }
    })
    const extraAnim = JSON.stringify({
      format_version: '1.8.0',
      animations: {
        'animation.extra.walk_override': { loop: true, bones: { body: { rotation: [0, 45, 0] } } }
      }
    })
    const loadSpy = vi.spyOn(studioEditorApi, 'loadPreviewRig').mockResolvedValue(
      ok<PreviewRigLoadResult>({
        filePath: 'D:/p/entity/hero.entity.json',
        relativePath: 'entity/hero.entity.json',
        assetKind: 'entity',
        modelPath: 'D:/p/models/entity/hero.geo.json',
        modelText: heroGeo,
        textures: [],
        entities: [],
        controllers: [],
        animations: [
          {
            kind: 'animation',
            name: 'hero.animation.json',
            filePath: 'D:/p/animations/hero.animation.json',
            relativePath: 'animations/hero.animation.json',
            text: entityAnim
          }
        ],
        animationShortNames: { walk: 'animation.hero.walk' }
      })
    )
    const readSpy = vi.spyOn(studioEditorApi, 'readProjectText').mockResolvedValue(
      ok({
        filePath: 'D:/p/animations/extra.animation.json',
        relativePath: 'animations/extra.animation.json',
        text: extraAnim
      })
    )

    const hostAssetKind = ref<'animation' | 'animation_controller' | null>('animation')
    const hostRelativePath = ref<string | null>('animations/other.animation.json')
    const hostControllers = shallowRef<readonly AnimationController[]>([])
    const texCache = new GpuTextureCache()
    const scope = effectScope()
    const rig = scope.run(() =>
      usePreviewRig({
        projectId: ref('proj1'),
        hostAssetKind: computed(() => hostAssetKind.value),
        hostRelativePath: computed(() => hostRelativePath.value),
        hostDoc: ref<SceneDocument | null>(null),
        hostClips: computed(() => []),
        hostControllers: computed(() => hostControllers.value),
        hostContext: computed(() => null),
        activeClip: computed(() => null),
        windowId: () => null,
        textureCache: texCache,
        projectFiles
      })
    )
    expect(rig).toBeDefined()
    if (!rig) return

    // 模拟 applyLoadData 同步连写 loadResult 与 parsed
    hostAssetKind.value = 'animation_controller'
    hostRelativePath.value = 'animation_controllers/hero.animation_controllers.json'
    hostControllers.value = [
      {
        id: 'ctrl_hero',
        name: 'controller.animation.hero',
        initialState: 'default',
        states: { default: { animations: ['walk'], transitions: [] } }
      }
    ]

    await nextTick()
    await new Promise((r) => setTimeout(r, 30))
    expect(loadSpy).toHaveBeenCalled()
    expect(readSpy).toHaveBeenCalled()

    expect(rig.mountedAnimFiles.value.map((f) => f.relativePath)).toEqual([
      'animations/extra.animation.json'
    ])
    expect(rig.shortNameBindings.value.walk).toBe('animation.extra.walk_override')
    const restoredPref = readPreviewPrefsEntry(
      'proj1',
      'animation_controllers/hero.animation_controllers.json'
    )
    expect(restoredPref?.controllerContext?.mountedAnimRelativePaths).toEqual([
      'animations/extra.animation.json'
    ])
    expect(restoredPref?.controllerContext?.shortNameBindings?.walk).toBe(
      'animation.extra.walk_override'
    )

    // clearPreviewRig 仅清理载体/实体上下文，保留独立挂载动画并同步更新 localStorage
    rig.clearPreviewRig()
    expect(rig.rigSource.value.kind).toBe('none')
    expect(rig.mountedAnimFiles.value.map((f) => f.relativePath)).toEqual([
      'animations/extra.animation.json'
    ])
    const clearedPref = readPreviewPrefsEntry(
      'proj1',
      'animation_controllers/hero.animation_controllers.json'
    )
    expect(clearedPref?.rig).toBeUndefined()
    expect(clearedPref?.controllerContext?.entityRelativePath).toBeNull()
    expect(clearedPref?.controllerContext?.mountedAnimRelativePaths).toEqual([
      'animations/extra.animation.json'
    ])
    scope.stop()
    texCache.dispose()
    vi.restoreAllMocks()
  })

  it('useModelAnimContext 在 animation_controller 下通过 effectiveClips 向 activeClip 与 boneMatch 供数', async () => {
    const heroGeo = JSON.stringify({
      format_version: '1.12.0',
      'minecraft:geometry': [
        {
          description: { identifier: 'geometry.hero', texture_width: 64, texture_height: 64 },
          bones: [
            {
              name: 'head',
              pivot: [0, 24, 0],
              cubes: [{ origin: [-4, 24, -4], size: [8, 8, 8], uv: [0, 0] }]
            }
          ]
        }
      ]
    })
    const entityAnim = JSON.stringify({
      format_version: '1.8.0',
      animations: {
        'animation.hero.nod': { loop: true, bones: { head: { rotation: [15, 0, 0] } } }
      }
    })
    vi.spyOn(studioEditorApi, 'loadPreviewRig').mockResolvedValue(
      ok<PreviewRigLoadResult>({
        filePath: 'D:/p/entity/hero.entity.json',
        relativePath: 'entity/hero.entity.json',
        assetKind: 'entity',
        modelPath: 'D:/p/models/entity/hero.geo.json',
        modelText: heroGeo,
        textures: [],
        entities: [],
        controllers: [],
        animations: [
          {
            kind: 'animation',
            name: 'hero.animation.json',
            filePath: 'D:/p/animations/hero.animation.json',
            relativePath: 'animations/hero.animation.json',
            text: entityAnim
          }
        ],
        animationShortNames: { nod: 'animation.hero.nod' }
      })
    )
    const tabState = {
      timeline: { clipId: null, currentTime: 0, playing: false, duration: 1, fps: 30, loop: true }
    } as unknown as PerTab3DState
    const loadResult = shallowRef<ModelLoadResult | null>({
      tabId: 't_ctrl',
      filePath: 'D:/p/animation_controllers/hero.animation_controllers.json',
      relativePath: 'animation_controllers/hero.animation_controllers.json',
      assetKind: 'animation_controller',
      submode: 'animation',
      text: '{}',
      dirty: false,
      externalChanged: false,
      canUndo: false,
      canRedo: false,
      undoCount: 0,
      selectedPath: null,
      context: {
        formatFlavor: 'bedrock',
        resolvedModelPath: null,
        resolvedModelText: null,
        textures: [],
        entities: [],
        animations: [],
        controllers: [],
        animationShortNames: {}
      }
    })
    const session = {
      loadResult,
      submode: ref<'model' | 'animation' | 'texture_inspector'>('animation'),
      doc: shallowRef<SceneDocument | null>(null),
      profile: ref(null),
      clips: shallowRef<readonly AnimationClip[]>([]),
      controllers: shallowRef<readonly AnimationController[]>([
        {
          id: 'ctrl_hero',
          name: 'controller.animation.hero',
          initialState: 'default',
          states: { default: { animations: ['nod'], transitions: [] } }
        }
      ]),
      threeTextures: new Map(),
      pixelDataMap: new Map(),
      textureMetaMap: new Map(),
      textureVersion: ref(0),
      canUndo: computed(() => false),
      canRedo: computed(() => false),
      undoCount: computed(() => 0),
      dirty: computed(() => false),
      undo: vi.fn(async () => undefined),
      redo: vi.fn(async () => undefined),
      save: vi.fn(async () => true),
      commitScene: vi.fn(async () => undefined),
      commitClips: vi.fn(async () => undefined),
      commitControllers: vi.fn(async () => undefined),
      bindProjectTexture: vi.fn(async () => undefined)
    } as unknown as ModelAnimSessionApi
    const texCache = new GpuTextureCache()
    const webglHost = {
      textureCache: texCache,
      getTabState: () => tabState,
      setTabState: (_id: string, patch: Partial<PerTab3DState>) => Object.assign(tabState, patch)
    } as unknown as ExtendedWebGLRendererHost

    const scope = effectScope()
    const ctx = scope.run(() =>
      useModelAnimContext({
        tabId: ref('t_ctrl'),
        projectId: ref('proj1'),
        projectFiles: ref<readonly ProjectAssetEntry[]>([]),
        activeFilePath: ref('D:/p/animation_controllers/hero.animation_controllers.json'),
        session,
        webglHost
      })
    )
    expect(ctx).toBeDefined()
    if (!ctx) return
    const loadedOk = await ctx.previewRig.selectEntityContext('D:/p/entity/hero.entity.json')
    expect(loadedOk).toBe(true)
    expect(ctx.effectiveClips.value.length).toBe(1)
    expect(ctx.boneMatch.value?.totalTrackBones).toBe(1)
    expect(ctx.boneMatch.value?.matchedCount).toBe(1)
    scope.stop()
    texCache.dispose()
    vi.restoreAllMocks()
  })

  it('加载 .geo.json/.entity.json 预览载体与项目挂件时将 res.textures 合并进 doc.textures 并能解析纹理', async () => {
    const rigGeo = JSON.stringify({
      format_version: '1.12.0',
      'minecraft:geometry': [
        {
          description: { identifier: 'geometry.hero', texture_width: 64, texture_height: 64 },
          bones: [
            {
              name: 'rightItem',
              pivot: [0, 12, 0],
              cubes: [{ origin: [0, 12, 0], size: [2, 2, 2], uv: [0, 0] }]
            }
          ]
        }
      ]
    })
    const swordGeo = JSON.stringify({
      format_version: '1.12.0',
      'minecraft:geometry': [
        {
          description: { identifier: 'geometry.sword', texture_width: 32, texture_height: 32 },
          bones: [
            {
              name: 'blade',
              pivot: [0, 0, 0],
              cubes: [{ origin: [-1, 0, -1], size: [2, 8, 2], uv: [0, 0] }]
            }
          ]
        }
      ]
    })
    const texBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])
    vi.spyOn(studioEditorApi, 'loadPreviewRig').mockImplementation(async (_pid, fp) => {
      if (fp.endsWith('sword.geo.json')) {
        return ok<PreviewRigLoadResult>({
          filePath: fp,
          relativePath: 'models/item/sword.geo.json',
          assetKind: 'model',
          modelPath: fp,
          modelText: swordGeo,
          textures: [
            {
              textureRef: 'textures/items/sword',
              filePath: 'D:/p/textures/items/sword.png',
              bytes: texBytes,
              packKind: 'resource',
              packName: 'rp'
            }
          ],
          entities: [],
          animations: [],
          controllers: [],
          animationShortNames: {}
        })
      }
      return ok<PreviewRigLoadResult>({
        filePath: fp,
        relativePath: 'entity/hero.entity.json',
        assetKind: 'entity',
        modelPath: 'D:/p/models/entity/hero.geo.json',
        modelText: rigGeo,
        textures: [
          {
            textureRef: 'textures/entity/hero',
            filePath: 'D:/p/textures/entity/hero.png',
            bytes: texBytes,
            packKind: 'resource',
            packName: 'rp'
          }
        ],
        entities: [],
        animations: [],
        controllers: [],
        animationShortNames: {}
      })
    })

    const texCache = new GpuTextureCache({
      decodeRasterBytes: async () => ({
        width: 1,
        height: 1,
        image: new Uint8Array([255, 0, 0, 255])
      })
    })
    const scope = effectScope()
    const rig = scope.run(() =>
      usePreviewRig({
        projectId: ref('proj1'),
        hostAssetKind: computed(() => 'animation' as const),
        hostRelativePath: computed(() => 'animations/hero.animation.json'),
        hostDoc: ref<SceneDocument | null>(null),
        hostClips: computed(() => []),
        hostControllers: computed(() => []),
        hostContext: computed(() => null),
        activeClip: computed(() => null),
        windowId: () => null,
        textureCache: texCache,
        projectFiles: ref([])
      })
    )
    const attachments = scope.run(() =>
      useRigAttachments({
        projectId: ref('proj1'),
        hostRelativePath: ref('animations/hero.animation.json'),
        windowId: () => null,
        textureCache: texCache,
        hostDoc: computed(() => rig?.rigDoc.value ?? null),
        projectFiles: ref([])
      })
    )
    expect(rig).toBeDefined()
    expect(attachments).toBeDefined()
    if (!rig || !attachments) return

    await rig.selectProjectRig('D:/p/entity/hero.entity.json')
    const rigDoc = rig.rigDoc.value
    expect(rigDoc?.textures.length).toBe(1)
    expect(rigDoc?.textures[0]?.id).toBe('textures/entity/hero')
    if (rigDoc) expect(resolveMappedTextureAsset(null, rigDoc, rig.threeTextures)).not.toBeNull()

    const att = await attachments.addProjectAttachment('D:/p/models/item/sword.geo.json')
    expect(att).not.toBeNull()
    expect(att?.doc.textures.length).toBe(1)
    expect(att?.doc.textures[0]?.id).toBe('textures/items/sword')
    if (att) expect(resolveMappedTextureAsset(null, att.doc, att.texturesById)).not.toBeNull()

    scope.stop()
    texCache.dispose()
    vi.restoreAllMocks()
  })

  it('aborts superseded builtin restore, tracks external rawText/hash, and clears lastExternalModel on reset (HIGH-09, HIGH-11, MED-16)', async () => {
    const extGeo = JSON.stringify({
      format_version: '1.12.0',
      'minecraft:geometry': [
        {
          description: { identifier: 'geometry.ext', texture_width: 64, texture_height: 64 },
          bones: [
            {
              name: 'root',
              pivot: [0, 0, 0],
              cubes: [{ origin: [-1, 0, -1], size: [2, 2, 2], uv: [0, 0] }]
            }
          ]
        }
      ]
    })
    let resolveVanilla!: (v: Result<{ available: false }>) => void
    vi.spyOn(studioEditorApi, 'vanillaPlayerAssets').mockImplementation(
      () => new Promise((r) => (resolveVanilla = r as never))
    )
    vi.spyOn(studioEditorApi, 'pickExternalPreviewModel').mockResolvedValue(
      ok({ name: 'ext.geo.json', assetKind: 'model', text: extGeo })
    )
    writePreviewPrefsEntry('proj_race', 'animations/a.animation.json', {
      rig: { kind: 'builtin', variant: 'steve' }
    })

    const texCache = new GpuTextureCache()
    const hostRel = ref<string | null>('animations/a.animation.json')
    const scope = effectScope()
    const rig = scope.run(() =>
      usePreviewRig({
        projectId: ref('proj_race'),
        hostAssetKind: computed(() => 'animation' as const),
        hostRelativePath: computed(() => hostRel.value),
        hostDoc: ref<SceneDocument | null>(null),
        hostClips: computed(() => []),
        hostControllers: computed(() => []),
        hostContext: computed(() => null),
        activeClip: computed(() => null),
        windowId: () => 'win_1',
        textureCache: texCache,
        projectFiles: ref([])
      })
    )!

    await rig.pickExternalPreviewModel()
    expect(rig.rigSource.value.kind).toBe('external')
    if (rig.rigSource.value.kind === 'external') {
      expect(rig.rigSource.value.contentHash.length).toBe(64)
      expect(rig.rigSource.value.rawText).toBe(extGeo)
      expect(rig.rigSource.value.fileExt).toBe('.geo.json')
    }
    expect(rig.lastExternalModel.value?.text).toBe(extGeo)

    resolveVanilla(ok({ available: false }))
    await new Promise((r) => setTimeout(r, 15))
    expect(rig.rigSource.value.kind).toBe('external')

    rig.clearPreviewRig()
    expect(rig.lastExternalModel.value).toBeNull()
    expect(rig.rigSource.value.kind).toBe('none')

    scope.stop()
    texCache.dispose()
    vi.restoreAllMocks()
  })
})
