/** 模型与动作会话状态管理：加载模型上下文、纹理缓存同步、提交与撤销重做。 */
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch, type Ref } from 'vue'
import { useI18n } from 'vue-i18n'
import type {
  AnimationClip,
  AnimationController,
  SceneDocument
} from '@workbench/mc-model-anim-engine'
import type {
  AssetTextureSearchItem,
  EditorExternalChangeEvent,
  EditorSceneChangedEvent,
  EditorSubmode,
  ModelCommitResult,
  ModelLoadResult,
  StudioTextureAsset
} from '../../../../../../../shared/dto/studio-editor'
import { useRequest } from '../../../../../composables/use-request'
import { studioEditorApi } from '../../../studio-editor-api'
import type { GpuTextureCache } from '../rendering'
import {
  buildParsedModelSession,
  serializeParsedSession,
  type ParsedModelSession
} from './scene-codec-bridge'
import {
  assignTextureToCube,
  decodeDataImageUri,
  ensureTextureInDoc,
  resolveEmbeddedTextureSource,
  runWithConcurrency,
  type TextureBindTarget
} from './session-texture-helpers'
import { createTextureRegistry, type DecodedTextureInfo } from './session-texture-registry'

export type { DecodedTextureInfo }

interface SessionState {
  readonly tabId: Ref<string>
  readonly projectId: Ref<string | null>
  readonly initialSubmode: Ref<EditorSubmode | undefined>
  readonly loadResult: Ref<ModelLoadResult | null>
  readonly parsed: Ref<ParsedModelSession | null>
  readonly submode: Ref<EditorSubmode>
  readonly loading: Ref<boolean>
  readonly dirty: Ref<boolean>
  readonly externalChanged: Ref<boolean>
  readonly canUndo: Ref<boolean>
  readonly canRedo: Ref<boolean>
  readonly undoCount: Ref<number>
  readonly rawText: Ref<string>
  readonly texReg: ReturnType<typeof createTextureRegistry>
  readonly onSelectedPathSync?: (selectedPath: string | null) => void
  readonly scopeListeners: Set<(ev: EditorSceneChangedEvent) => void>
}

function applyLoadData(s: SessionState, res: ModelLoadResult): void {
  s.loadResult.value = res
  s.rawText.value = res.text
  s.submode.value = res.submode
  s.dirty.value = res.dirty
  s.externalChanged.value = res.externalChanged
  s.canUndo.value = res.canUndo
  s.canRedo.value = res.canRedo
  s.undoCount.value = res.undoCount
  s.parsed.value = buildParsedModelSession(res)
  if (res.selectedPath) s.onSelectedPathSync?.(res.selectedPath)
}

function applyCommitMeta(s: SessionState, res: ModelCommitResult): void {
  s.rawText.value = res.text
  s.dirty.value = res.dirty
  s.externalChanged.value = res.externalChanged
  s.canUndo.value = res.canUndo
  s.canRedo.value = res.canRedo
  s.undoCount.value = res.undoCount
  if (s.loadResult.value) {
    const nextLoad: ModelLoadResult = { ...s.loadResult.value, text: res.text }
    s.loadResult.value = nextLoad
    s.parsed.value = buildParsedModelSession(nextLoad)
  }
  s.onSelectedPathSync?.(res.selectedPath)
}

const TEXTURE_INGEST_CONCURRENCY = 16

async function ingestEmbeddedDocTextures(s: SessionState): Promise<void> {
  const tasks: {
    readonly texId: string
    readonly filePath: string
    readonly bytes: Uint8Array
    readonly aliases: readonly string[]
  }[] = []
  for (const tex of s.parsed.value?.doc.textures ?? []) {
    if (s.texReg.threeTextures.has(tex.id)) continue
    const embedded = resolveEmbeddedTextureSource(tex)
    if (!embedded) continue
    const decoded = decodeDataImageUri(embedded.uri)
    if (!decoded) continue
    tasks.push({
      texId: tex.id,
      filePath: tex.name || `texture.${decoded.ext}`,
      bytes: decoded.bytes,
      aliases: embedded.aliases
    })
  }
  await runWithConcurrency(tasks, TEXTURE_INGEST_CONCURRENCY, (item) =>
    s.texReg.ingest({ ...item, silent: true })
  )
}

function createSessionLoader(s: SessionState, run: ReturnType<typeof useRequest>['run']) {
  let loadSeq = 0
  return async (): Promise<void> => {
    if (s.initialSubmode.value === 'texture_inspector') {
      s.submode.value = 'texture_inspector'
      return
    }
    const seq = ++loadSeq
    s.loading.value = true
    try {
      const res = await run(() => studioEditorApi.modelLoad(s.tabId.value))
      if (!res || seq !== loadSeq) return
      applyLoadData(s, res)
      s.texReg.clear()
      await runWithConcurrency(res.context.textures, TEXTURE_INGEST_CONCURRENCY, async (tex) => {
        if (seq !== loadSeq) return
        await s.texReg.ingest({
          texId: tex.textureRef,
          filePath: tex.filePath,
          bytes: tex.bytes,
          silent: true
        })
      })
      if (seq !== loadSeq) return
      await ingestEmbeddedDocTextures(s)
      if (seq === loadSeq) s.texReg.bumpVersion()
    } finally {
      if (seq === loadSeq) s.loading.value = false
    }
  }
}

async function commitParsedState(
  s: SessionState,
  run: ReturnType<typeof useRequest>['run'],
  opts: { readonly nextParsed: ParsedModelSession; readonly selectedPath?: string | null }
): Promise<void> {
  s.parsed.value = opts.nextParsed
  const nextText = serializeParsedSession(opts.nextParsed, s.rawText.value)
  if (!nextText) return
  const res = await run(() =>
    studioEditorApi.modelCommit({
      tabId: s.tabId.value,
      nextText,
      selectedPath: opts.selectedPath,
      notifyRenderer: false
    })
  )
  if (res) {
    s.rawText.value = res.text
    s.dirty.value = res.dirty
    s.canUndo.value = res.canUndo
    s.canRedo.value = res.canRedo
    s.undoCount.value = res.undoCount
  }
}

async function fetchTextureAssetBytes(
  run: ReturnType<typeof useRequest>['run'],
  pid: string,
  textureRef: string
): Promise<Uint8Array | null> {
  const texAssets = await run(() => studioEditorApi.projectTextures(pid, [textureRef]))
  const matched =
    texAssets?.find((x: StudioTextureAsset) => x.texture === textureRef) ?? texAssets?.[0]
  return matched?.bytes ?? null
}

function isSceneWritableTarget(target: string | undefined): boolean {
  return target === 'scene' || target === 'both'
}

async function bindTextureToSession(
  ctx: { readonly s: SessionState; readonly run: ReturnType<typeof useRequest>['run'] },
  item: AssetTextureSearchItem,
  target?: TextureBindTarget
): Promise<void> {
  const { s, run } = ctx
  const pid = s.projectId.value
  const parsed = s.parsed.value
  if (!pid || !parsed || !isSceneWritableTarget(parsed.writableTarget)) return
  const bytes = await fetchTextureAssetBytes(run, pid, item.textureRef)
  const promoteToFirst = target?.mode === 'unassigned' || !target?.nodeId
  const ensured = ensureTextureInDoc(parsed.doc, item, promoteToFirst)
  const aliases = ensured.textureId !== item.textureRef ? [ensured.textureId] : []
  if (bytes) {
    await s.texReg.ingest({ texId: item.textureRef, filePath: item.filePath, bytes, aliases })
  }
  const nextDoc = assignTextureToCube(ensured.doc, ensured.textureId, target ?? {})
  await commitParsedState(s, run, {
    nextParsed: {
      ...parsed,
      doc: nextDoc,
      clips: nextDoc.animations,
      controllers: nextDoc.controllers
    },
    selectedPath: target?.nodeId
  })
}

function createSessionActions(
  s: SessionState,
  run: ReturnType<typeof useRequest>['run'],
  savedMsg: string
) {
  const load = createSessionLoader(s, run)
  const commit = (nextParsed: ParsedModelSession, selectedPath?: string | null) =>
    commitParsedState(s, run, { nextParsed, selectedPath })
  return {
    load,
    commitScene: (nextDoc: SceneDocument, selectedPath?: string | null) =>
      s.parsed.value && isSceneWritableTarget(s.parsed.value.writableTarget)
        ? commit(
            {
              ...s.parsed.value,
              doc: nextDoc,
              clips: nextDoc.animations,
              controllers: nextDoc.controllers
            },
            selectedPath
          )
        : Promise.resolve(),
    commitClips: (nextClips: readonly AnimationClip[]) =>
      s.parsed.value
        ? commit({
            ...s.parsed.value,
            doc: { ...s.parsed.value.doc, animations: nextClips },
            clips: nextClips
          })
        : Promise.resolve(),
    commitControllers: (nextControllers: readonly AnimationController[]) =>
      s.parsed.value
        ? commit({
            ...s.parsed.value,
            doc: { ...s.parsed.value.doc, controllers: nextControllers },
            controllers: nextControllers
          })
        : Promise.resolve(),
    bindProjectTexture: (item: AssetTextureSearchItem, target?: TextureBindTarget) =>
      bindTextureToSession({ s, run }, item, target),
    undo: async () => {
      const res = await run(() => studioEditorApi.modelHistory(s.tabId.value, 'undo', false))
      if (res) applyCommitMeta(s, res)
    },
    redo: async () => {
      const res = await run(() => studioEditorApi.modelHistory(s.tabId.value, 'redo', false))
      if (res) applyCommitMeta(s, res)
    },
    save: async () => {
      const res = await run(() => studioEditorApi.saveSession(s.tabId.value), savedMsg)
      if (res) {
        s.dirty.value = res.dirty
        s.externalChanged.value = false
      }
    }
  }
}

function bindSessionSubscriptions(s: SessionState, reload: () => Promise<void>): void {
  let unsubExt: (() => void) | null = null
  let unsubScene: (() => void) | null = null
  onMounted(() => {
    unsubExt = studioEditorApi.onExternalChange((e: EditorExternalChangeEvent) => {
      if (e.tabId === s.tabId.value) s.externalChanged.value = true
    })
    unsubScene = studioEditorApi.onSceneChanged((e: EditorSceneChangedEvent) => {
      if (e.tabId !== s.tabId.value) return
      for (const listener of s.scopeListeners) listener(e)
      if (e.scope !== 'draft' && e.scope !== 'sidecar') void reload()
    })
  })
  onBeforeUnmount(() => {
    unsubExt?.()
    unsubScene?.()
    s.scopeListeners.clear()
    s.texReg.clear()
  })
}

function createInitialSessionState(opts: {
  readonly tabId: Ref<string>
  readonly projectId: Ref<string | null>
  readonly initialSubmode: Ref<EditorSubmode | undefined>
  readonly textureCache: GpuTextureCache
  readonly onSelectedPathSync?: (selectedPath: string | null) => void
}): SessionState {
  const parsedRef = shallowRef<ParsedModelSession | null>(null)
  return {
    tabId: opts.tabId,
    projectId: opts.projectId,
    initialSubmode: opts.initialSubmode,
    loadResult: shallowRef<ModelLoadResult | null>(null),
    parsed: parsedRef,
    submode: ref<EditorSubmode>(opts.initialSubmode.value ?? 'model'),
    loading: ref(false),
    dirty: ref(false),
    externalChanged: ref(false),
    canUndo: ref(false),
    canRedo: ref(false),
    undoCount: ref(0),
    rawText: ref(''),
    texReg: createTextureRegistry(opts.projectId, opts.textureCache, () => parsedRef.value?.doc),
    onSelectedPathSync: opts.onSelectedPathSync,
    scopeListeners: new Set()
  }
}

export function useModelAnimSession(opts: {
  readonly tabId: Ref<string>
  readonly projectId: Ref<string | null>
  readonly initialSubmode: Ref<EditorSubmode | undefined>
  readonly textureCache: GpuTextureCache
  readonly onSelectedPathSync?: (selectedPath: string | null) => void
}) {
  const { t } = useI18n()
  const { run } = useRequest()
  const state = createInitialSessionState(opts)
  const actions = createSessionActions(state, run, t('studioEditor.toolbar.saved'))
  watch(
    () => [opts.tabId.value, opts.initialSubmode.value] as const,
    () => void actions.load(),
    { immediate: true }
  )
  bindSessionSubscriptions(state, actions.load)
  return {
    loadResult: state.loadResult,
    parsed: state.parsed,
    assetKind: computed(() => state.loadResult.value?.assetKind ?? null),
    canEditModel: computed(() => isSceneWritableTarget(state.parsed.value?.writableTarget)),
    doc: computed(() => state.parsed.value?.doc ?? null),
    profile: computed(() => state.parsed.value?.profile ?? null),
    clips: computed(() => state.parsed.value?.clips ?? []),
    controllers: computed(() => state.parsed.value?.controllers ?? []),
    submode: state.submode,
    loading: state.loading,
    dirty: state.dirty,
    externalChanged: state.externalChanged,
    canUndo: state.canUndo,
    canRedo: state.canRedo,
    undoCount: state.undoCount,
    textureVersion: state.texReg.textureVersion,
    threeTextures: state.texReg.threeTextures,
    pixelDataMap: state.texReg.pixelDataMap,
    textureMetaMap: state.texReg.textureMetaMap,
    onScopeChanged: (listener: (ev: EditorSceneChangedEvent) => void): (() => void) => {
      state.scopeListeners.add(listener)
      return () => state.scopeListeners.delete(listener)
    },
    ...actions
  }
}

export function createModelAnimBarEvents<
  TSubmode extends string,
  TOverlayEvents extends object
>(deps: {
  readonly ext: {
    readonly actionBarOverlayEvents: TOverlayEvents
    readonly handleScreenshot: (scale: 1 | 2) => unknown
    readonly handleSendShotToAgent: () => unknown
    readonly handleRecord: (format: 'apng' | 'gif') => unknown
  }
  readonly session: {
    readonly submode: Ref<TSubmode>
    readonly load: () => void
    readonly undo: () => void
    readonly redo: () => void
  }
  readonly vp: {
    readonly boxSelectActive: Ref<boolean>
    readonly updateTabState: (patch: never) => void
    readonly setCameraProjection: (p: never) => void
    readonly setCameraPreset: (p: never) => void
    readonly focusSelection: () => void
  }
  readonly draft: { readonly setOverlayVisible: (v: boolean) => void }
  readonly openDraftDiff: () => void
  readonly openValidatedSave: () => void
  readonly openAgent: () => void
  readonly openInBlockbench: () => void
}) {
  return {
    ...deps.ext.actionBarOverlayEvents,
    'update:submode': (m: TSubmode) => (deps.session.submode.value = m),
    'update:boxSelectActive': (v: boolean) => (deps.vp.boxSelectActive.value = v),
    'update:draftOverlayVisible': deps.draft.setOverlayVisible,
    compareDraft: deps.openDraftDiff,
    patchState: deps.vp.updateTabState,
    setProjection: deps.vp.setCameraProjection,
    setPreset: deps.vp.setCameraPreset,
    focusSelection: deps.vp.focusSelection,
    screenshot: deps.ext.handleScreenshot,
    sendToAgent: deps.ext.handleSendShotToAgent,
    openAgent: deps.openAgent,
    record: deps.ext.handleRecord,
    undo: deps.session.undo,
    redo: deps.session.redo,
    save: deps.openValidatedSave,
    reload: deps.session.load,
    openInBlockbench: deps.openInBlockbench
  }
}
