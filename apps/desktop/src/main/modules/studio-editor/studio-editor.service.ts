/** studio-editor 用例编排：多窗口合页分页、JSON UI 与模型/动作/纹理会话路由、显式域守卫与原子保存。 */
import { fail, isOk, ok, type Result } from '@workbench/shared'
import type {
  JsonUiMutationInput,
  JsonUiSceneView,
  StudioEditorKind,
  StudioFontBundle,
  StudioGlyphSheetAsset,
  StudioTextureAsset
} from '../../../shared/dto/studio-editor'
import {
  createModelAnimOps,
  restoreModelAnimCheckpointOp,
  stepModelAnimHistoryOp
} from './anim-ops'
import { readGlyphSheets, readProjectTextures, scanProjectFonts } from './assets'
import {
  deleteMockupOp,
  getMockupOp,
  listDesignAssetsOp,
  listMockupsOp,
  upsertMockupOp
} from './mockup'
import { modelAnimHostSaveHooks } from './model-anim'
import {
  applyDraftOp,
  batchMutateSessionOp,
  broadcastAllWindows,
  cleanupOrphanSessions,
  createCheckpointOp,
  createSessionRegistry,
  discardDraftOp,
  draftPreviewOp,
  getCachedDevPackPath,
  inspectSourceNodeOp,
  isSessionDirty,
  listCheckpointsOp,
  listSessionsOp,
  mutateSessionOp,
  mutateSourceFileOp,
  normalizePathKey,
  previewNodeOp,
  reloadSessionOp,
  renderSessionView,
  restoreCheckpointOp,
  saveDetachedDirtySources,
  saveHostSessionOp,
  saveSourceFileOp,
  screenshotSessionOp,
  stepHistoryOp,
  type EditorRuntimeContext,
  type EditorSession,
  type RenderQuery
} from './sessions'
import type { StudioEditorDeps } from './studio-editor.ports'
import type { StudioEditorService } from './studio-editor.types'
import {
  confirmCloseWindowOp,
  createWindowOps,
  createWindowRegistry,
  openInBlockbenchOp,
  projectFileActionOp
} from './windows'

export type { StudioEditorService } from './studio-editor.types'

function kindMismatch<T>(): Result<T> {
  return fail('invalid', '当前编辑器会话类型不支持该操作', { code: 'editor_session_kind_mismatch' })
}

async function runWithSession<T>(
  ctx: EditorRuntimeContext,
  tabId: string,
  fn: (session: EditorSession) => Promise<Result<T>>
): Promise<Result<T>> {
  if (!ctx.sessions.get(tabId)) {
    return fail('invalid', '编辑会话不存在', { code: 'editor_tab_not_found' })
  }
  return ctx.sessions.serial(tabId, () => {
    const current = ctx.sessions.get(tabId)
    if (!current) {
      return Promise.resolve(fail('invalid', '会话已关闭', { code: 'editor_tab_not_found' }))
    }
    return fn(current)
  })
}

async function readWithSession<T>(
  ctx: EditorRuntimeContext,
  tabId: string,
  fn: (session: EditorSession) => Promise<Result<T>> | Result<T>
): Promise<Result<T>> {
  const session = ctx.sessions.get(tabId)
  if (!session) return fail('invalid', '编辑会话不存在', { code: 'editor_tab_not_found' })
  return fn(session)
}

function runWithKind<T>(
  ctx: EditorRuntimeContext,
  target: { readonly tabId: string; readonly expectedKind: StudioEditorKind },
  fn: (session: EditorSession) => Promise<Result<T>>
): Promise<Result<T>> {
  return runWithSession(ctx, target.tabId, async (s) =>
    s.kind === target.expectedKind ? fn(s) : kindMismatch()
  )
}

function readWithKind<T>(
  ctx: EditorRuntimeContext,
  target: { readonly tabId: string; readonly expectedKind: StudioEditorKind },
  fn: (session: EditorSession) => Promise<Result<T>> | Result<T>
): Promise<Result<T>> {
  return readWithSession(ctx, target.tabId, (s) =>
    s.kind === target.expectedKind ? fn(s) : kindMismatch()
  )
}

async function routeMutateJsonUi(
  ctx: EditorRuntimeContext,
  input: RenderQuery & {
    readonly mutation: JsonUiMutationInput
    readonly targetFile?: string
    readonly notifyRenderer?: boolean
  }
) {
  const host = ctx.sessions.get(input.tabId)
  if (!host) return fail('invalid', '编辑会话不存在', { code: 'editor_tab_not_found' })
  if (host.kind !== 'jsonui') return kindMismatch<never>()
  if (input.targetFile && normalizePathKey(input.targetFile) !== host.pathKey) {
    return mutateSourceFileOp(ctx, host, { ...input, targetFile: input.targetFile })
  }
  return ctx.sessions.serial(host.tabId, () => {
    const current = ctx.sessions.get(host.tabId)
    if (!current) {
      return Promise.resolve(fail('invalid', '会话已关闭', { code: 'editor_tab_not_found' }))
    }
    return mutateSessionOp(ctx, current, input)
  })
}

async function saveSessionAndDetached(
  ctx: EditorRuntimeContext,
  tabId: string
): Promise<Result<{ readonly tabId: string; readonly dirty: boolean }>> {
  const session = ctx.sessions.get(tabId)
  if (!session) return fail('invalid', '编辑会话不存在', { code: 'editor_tab_not_found' })
  const projectId = session.projectId
  const hostRes = await ctx.sessions.serial(tabId, () => {
    const current = ctx.sessions.get(tabId)
    if (!current) {
      return Promise.resolve(fail('invalid', '会话已关闭', { code: 'editor_tab_not_found' }))
    }
    return saveHostSessionOp(ctx, current, modelAnimHostSaveHooks)
  })
  if (!isOk(hostRes)) return hostRes
  const detachedRes = await saveDetachedDirtySources(ctx, projectId)
  if (!isOk(detachedRes)) return detachedRes
  await broadcastAllWindows(ctx)
  return hostRes
}

async function projectFontsOp(
  ctx: EditorRuntimeContext,
  input: { readonly projectId: string; readonly names?: readonly string[] }
): Promise<Result<StudioFontBundle>> {
  const projRes = await ctx.deps.projectOf(input.projectId)
  return isOk(projRes)
    ? ok(await scanProjectFonts(projRes.value, await getCachedDevPackPath(ctx), input.names))
    : projRes
}

async function glyphSheetsOp(
  ctx: EditorRuntimeContext,
  input: { readonly projectId: string; readonly pages: readonly string[] }
): Promise<Result<readonly StudioGlyphSheetAsset[]>> {
  const projRes = await ctx.deps.projectOf(input.projectId)
  return isOk(projRes)
    ? ok(await readGlyphSheets(projRes.value, await getCachedDevPackPath(ctx), input.pages))
    : projRes
}

async function projectTexturesOp(
  ctx: EditorRuntimeContext,
  input: { readonly projectId: string; readonly textures: readonly string[] }
): Promise<Result<readonly StudioTextureAsset[]>> {
  const projRes = await ctx.deps.projectOf(input.projectId)
  return isOk(projRes)
    ? ok(await readProjectTextures(projRes.value, await getCachedDevPackPath(ctx), input.textures))
    : projRes
}

function attachWindowLifecycle(ctx: EditorRuntimeContext): void {
  ctx.deps.windows.setDirtyChecker((windowId) => {
    const rec = ctx.windows.get(windowId)
    if (!rec) return 0
    return rec.tabs.filter((id) => {
      const s = ctx.sessions.get(id)
      return s ? isSessionDirty(s) : false
    }).length
  })
  ctx.deps.windows.onClosed((windowId) => {
    const orphanTabs = ctx.windows.removeWindow(windowId)
    cleanupOrphanSessions(ctx, orphanTabs)
    ctx.deps.onWindowClosed?.(windowId)
    void broadcastAllWindows(ctx)
  })
}

function disposeRuntime(ctx: EditorRuntimeContext): void {
  for (const stop of ctx.unwatchByProject.values()) stop()
  ctx.unwatchByProject.clear()
  ctx.assetsCache.clear()
  ctx.controlRenderCache.clear()
  ctx.deps.windows.closeAll()
  ctx.deps.watcher.dispose()
  ctx.deps.worker.dispose()
}

function createRuntimeContext(deps: StudioEditorDeps): EditorRuntimeContext {
  const ctx: EditorRuntimeContext = {
    deps,
    windows: createWindowRegistry(),
    sessions: createSessionRegistry(),
    unwatchByProject: new Map(),
    assetsCache: new Map(),
    controlRenderCache: new Map()
  }
  attachWindowLifecycle(ctx)
  return ctx
}

function createProjectAssetOps(ctx: EditorRuntimeContext) {
  return {
    projectFonts: (input: { readonly projectId: string; readonly names?: readonly string[] }) =>
      projectFontsOp(ctx, input),
    glyphSheets: (input: { readonly projectId: string; readonly pages: readonly string[] }) =>
      glyphSheetsOp(ctx, input),
    projectTextures: (input: {
      readonly projectId: string
      readonly textures: readonly string[]
    }) => projectTexturesOp(ctx, input),
    revealFile: (input: { readonly projectId: string; readonly filePath: string }) =>
      projectFileActionOp(ctx, input, 'reveal'),
    openExternal: (input: { readonly projectId: string; readonly filePath: string }) =>
      projectFileActionOp(ctx, input, 'open'),
    openInBlockbench: (input: { readonly projectId: string; readonly filePath: string }) =>
      openInBlockbenchOp(ctx, input)
  }
}

function createJsonUiDraftAndMockupOps(ctx: EditorRuntimeContext) {
  return {
    draftPreview: (query: RenderQuery) =>
      readWithKind(ctx, { tabId: query.tabId, expectedKind: 'jsonui' }, (s) =>
        draftPreviewOp(ctx, s, query)
      ),
    draftApply: (input: RenderQuery & { readonly notifyRenderer?: boolean }) =>
      runWithKind(ctx, { tabId: input.tabId, expectedKind: 'jsonui' }, (s) =>
        applyDraftOp(ctx, s, input)
      ),
    draftDiscard: (input: { readonly tabId: string; readonly notifyRenderer?: boolean }) =>
      runWithKind(ctx, { tabId: input.tabId, expectedKind: 'jsonui' }, (s) =>
        Promise.resolve(discardDraftOp(ctx, s, input.notifyRenderer))
      ),
    mockupUpsert: (input: Parameters<typeof upsertMockupOp>[2]) =>
      runWithKind(ctx, { tabId: input.tabId, expectedKind: 'jsonui' }, (s) =>
        upsertMockupOp(ctx, s, input)
      ),
    mockupList: (tabId: string) =>
      readWithKind(ctx, { tabId, expectedKind: 'jsonui' }, (s) => listMockupsOp(ctx, s)),
    mockupGet: (input: { readonly tabId: string; readonly mockupId: string }) =>
      readWithKind(ctx, { tabId: input.tabId, expectedKind: 'jsonui' }, (s) =>
        getMockupOp(ctx, s, input.mockupId)
      ),
    mockupDelete: (input: { readonly tabId: string; readonly mockupId: string }) =>
      runWithKind(ctx, { tabId: input.tabId, expectedKind: 'jsonui' }, async (s) =>
        deleteMockupOp(ctx, s, input.mockupId)
      )
  }
}

function createSharedHistoryAndCheckpointOps(ctx: EditorRuntimeContext) {
  return {
    restoreCheckpoint: (
      input: RenderQuery & { readonly checkpointId: string; readonly notifyRenderer?: boolean }
    ) =>
      runWithSession(ctx, input.tabId, (s) =>
        s.kind === 'model_anim'
          ? restoreModelAnimCheckpointOp(ctx, s, input)
          : s.kind === 'jsonui'
            ? Promise.resolve(restoreCheckpointOp(ctx, s, input))
            : Promise.resolve(kindMismatch<JsonUiSceneView>())
      ),
    undo: (query: RenderQuery & { readonly notifyRenderer?: boolean }) =>
      runWithSession(ctx, query.tabId, (s) =>
        s.kind === 'model_anim'
          ? stepModelAnimHistoryOp(ctx, s, { dir: 'undo', notifyRenderer: query.notifyRenderer })
          : s.kind === 'jsonui'
            ? Promise.resolve(stepHistoryOp(ctx, s, { query, dir: 'undo' }))
            : Promise.resolve(kindMismatch<JsonUiSceneView>())
      ),
    redo: (query: RenderQuery & { readonly notifyRenderer?: boolean }) =>
      runWithSession(ctx, query.tabId, (s) =>
        s.kind === 'model_anim'
          ? stepModelAnimHistoryOp(ctx, s, { dir: 'redo', notifyRenderer: query.notifyRenderer })
          : s.kind === 'jsonui'
            ? Promise.resolve(stepHistoryOp(ctx, s, { query, dir: 'redo' }))
            : Promise.resolve(kindMismatch<JsonUiSceneView>())
      )
  }
}

function createJsonUiOps(ctx: EditorRuntimeContext) {
  return {
    ...createJsonUiDraftAndMockupOps(ctx),
    ...createSharedHistoryAndCheckpointOps(ctx),
    renderJsonUi: (query: RenderQuery) =>
      readWithKind(ctx, { tabId: query.tabId, expectedKind: 'jsonui' }, (s) =>
        renderSessionView(ctx, s, query)
      ),
    previewJsonUiNode: (query: RenderQuery & { readonly nodePath: string }) =>
      readWithKind(ctx, { tabId: query.tabId, expectedKind: 'jsonui' }, (s) =>
        previewNodeOp(ctx, s, query)
      ),
    mutateJsonUi: (
      input: RenderQuery & {
        readonly mutation: JsonUiMutationInput
        readonly targetFile?: string
        readonly notifyRenderer?: boolean
      }
    ) => routeMutateJsonUi(ctx, input),
    batchMutateJsonUi: (
      input: RenderQuery & {
        readonly mutations: readonly JsonUiMutationInput[]
        readonly notifyRenderer?: boolean
      }
    ) =>
      runWithKind(ctx, { tabId: input.tabId, expectedKind: 'jsonui' }, (s) =>
        batchMutateSessionOp(ctx, s, input)
      ),
    screenshotJsonUi: (query: RenderQuery) =>
      readWithKind(ctx, { tabId: query.tabId, expectedKind: 'jsonui' }, (s) =>
        screenshotSessionOp(ctx, s, query)
      ),
    designAssets: (input: {
      readonly tabId: string
      readonly query?: string
      readonly kind?: 'all' | 'textures' | 'controls'
      readonly limit?: number
    }) =>
      readWithKind(ctx, { tabId: input.tabId, expectedKind: 'jsonui' }, (s) =>
        listDesignAssetsOp(ctx, s, input)
      ),
    reloadSession: (query: RenderQuery) =>
      runWithKind(ctx, { tabId: query.tabId, expectedKind: 'jsonui' }, (s) =>
        reloadSessionOp(ctx, s, query)
      )
  }
}

export function createStudioEditorService(deps: StudioEditorDeps): StudioEditorService {
  const ctx = createRuntimeContext(deps)
  const modelAnimOps = createModelAnimOps(ctx, { runWithKind, readWithKind })
  const { disposeModelAnimRpc, ...publicModelAnimOps } = modelAnimOps
  return {
    ...createWindowOps(ctx),
    ...createProjectAssetOps(ctx),
    ...createJsonUiOps(ctx),
    ...publicModelAnimOps,
    listSessions: () => listSessionsOp(ctx),
    createCheckpoint: (input) =>
      runWithSession(ctx, input.tabId, async (s) => createCheckpointOp(ctx, s, input.label)),
    listCheckpoints: (tabId) => readWithSession(ctx, tabId, (s) => listCheckpointsOp(ctx, s)),
    inspectSourceNode: (input) => inspectSourceNodeOp(ctx, input),
    saveSourceFile: (input) => saveSourceFileOp(ctx, input),
    saveSession: (tabId) => saveSessionAndDetached(ctx, tabId),
    confirmCloseWindow: (input) =>
      confirmCloseWindowOp(ctx, input, (s) => saveSessionAndDetached(ctx, s.tabId)),
    refreshPluginSlots: () => broadcastAllWindows(ctx),
    sendToWindow(windowId, channel, payload) {
      if (!ctx.windows.get(windowId)) return false
      return ctx.deps.windows.send(windowId, channel, payload) !== false
    },
    dispose() {
      disposeModelAnimRpc()
      disposeRuntime(ctx)
    }
  }
}
