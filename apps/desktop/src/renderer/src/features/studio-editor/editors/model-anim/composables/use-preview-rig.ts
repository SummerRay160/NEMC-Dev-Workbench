/** 预览模型载体、内置玩家人偶兜底、外部只读导入、骨骼匹配诊断与控制器上下文装配。 */
import {
  autoMatchControllerShortNames,
  decodeBedrockAnimation,
  diagnoseClipBoneMatch,
  extractControllerAnimRefs,
  hasRenderableSceneNodes,
  type AnimationClip,
  type AnimationController,
  type BoneMatchDiagnosticResult,
  type SceneDocument
} from '@workbench/mc-model-anim-engine'
import { computed, onBeforeUnmount, ref, shallowRef, watch, type ComputedRef, type Ref } from 'vue'
import type {
  ExternalPreviewModelResult,
  ModelContextBundle,
  PreviewRigCandidateSummary,
  PreviewRigLoadResult,
  ProjectAssetEntry,
  ProjectAssetSemanticKind
} from '../../../../../../../shared/dto/studio-editor'
import { useRequest } from '../../../../../composables/use-request'
import { studioEditorApi } from '../../../studio-editor-api'
import type { GpuTextureCache } from '../rendering'
import {
  createProceduralPlayerSkinTexture,
  decodePreviewModelByKind,
  findProjectFilePathByRel,
  mergeUniqueAnimationClips,
  rankPreviewRigCandidates,
  readPreviewPrefsEntry,
  resolveBuiltinPlayerGeoDoc,
  writePreviewPrefsEntry,
  type ModelAnimPreviewPrefsEntry,
  type RankedPreviewRigCandidate
} from './preview-rig-ranking'
import { mergeContextTextures } from './scene-codec-bridge'
import {
  decodeDataImageUri,
  resolveEmbeddedTextureSource,
  runWithConcurrency
} from './session-texture-helpers'
import { createTextureRegistry } from './session-texture-registry'

type PreviewRigSource =
  | { readonly kind: 'none' }
  | {
      readonly kind: 'project'
      readonly filePath: string
      readonly relativePath: string
      readonly assetKind: 'model' | 'bbmodel' | 'entity' | 'attachable'
    }
  | {
      readonly kind: 'builtin'
      readonly variant: 'steve' | 'alex'
      readonly usedVanillaGeo: boolean
    }
  | { readonly kind: 'external'; readonly name: string; readonly assetKind: 'model' | 'bbmodel' }

export interface MountedControllerAnimFile {
  readonly filePath: string
  readonly relativePath: string
  readonly clips: readonly AnimationClip[]
}

export interface UsePreviewRigOptions {
  readonly projectId: Ref<string | null>
  readonly hostAssetKind: ComputedRef<ProjectAssetSemanticKind | null>
  readonly hostRelativePath: ComputedRef<string | null>
  readonly hostDoc: Ref<SceneDocument | null>
  readonly hostClips: ComputedRef<readonly AnimationClip[]>
  readonly hostControllers: ComputedRef<readonly AnimationController[]>
  readonly hostContext: ComputedRef<ModelContextBundle | null>
  readonly activeClip: ComputedRef<AnimationClip | null>
  readonly windowId: () => string | null
  readonly textureCache: GpuTextureCache
  readonly projectFiles: Ref<readonly ProjectAssetEntry[]>
  readonly getEffectiveDoc?: () => SceneDocument | null
}

function resolveAutoHost(opts: UsePreviewRigOptions, rigDoc: SceneDocument | null) {
  if (rigDoc || !hasRenderableSceneNodes(opts.hostDoc.value)) return null
  const mp = opts.hostContext.value?.resolvedModelPath?.replaceAll('\\', '/').split('/').at(-1)
  const label = mp || opts.hostDoc.value?.name || ''
  return label ? { label, fromEntity: Boolean(opts.hostContext.value?.entities.length) } : null
}

function createRigState(opts: UsePreviewRigOptions) {
  const { run } = useRequest()
  const rigDoc = shallowRef<SceneDocument | null>(null)
  const texReg = createTextureRegistry(opts.projectId, opts.textureCache, () => rigDoc.value)
  const candidates = shallowRef<readonly PreviewRigCandidateSummary[]>([])
  const entityClips = shallowRef<readonly AnimationClip[]>([])
  const mountedAnimFiles = shallowRef<readonly MountedControllerAnimFile[]>([])
  return {
    opts,
    run,
    texReg,
    candidates,
    loadingCandidates: ref(false),
    loadingRig: ref(false),
    rigDoc,
    rigSource: ref<PreviewRigSource>({ kind: 'none' }),
    lastExternalModel: shallowRef<ExternalPreviewModelResult | null>(null),
    entityClips,
    entityShortNames: shallowRef<Readonly<Record<string, string>>>({}),
    mountedAnimFiles,
    shortNameBindings: shallowRef<Readonly<Record<string, string>>>({}),
    controllerClips: computed(() =>
      mergeUniqueAnimationClips([
        opts.hostClips.value,
        entityClips.value,
        mountedAnimFiles.value.flatMap((f) => f.clips)
      ])
    ),
    controllerShortNames: computed(() => extractControllerAnimRefs(opts.hostControllers.value)),
    rankedCandidates: computed<readonly RankedPreviewRigCandidate[]>(() => {
      const rigPref = readPreviewPrefsEntry(opts.projectId.value, opts.hostRelativePath.value)?.rig
      return rankPreviewRigCandidates(candidates.value, {
        activeClip: opts.activeClip.value,
        activeFilePath: opts.hostRelativePath.value,
        controllerNames: opts.hostControllers.value.map((c) => c.name),
        lastUsedRelativePath: rigPref?.kind === 'project' ? rigPref.relativePath : null
      })
    }),
    boneMatch: computed<BoneMatchDiagnosticResult>(() =>
      diagnoseClipBoneMatch(
        opts.getEffectiveDoc?.() ?? rigDoc.value ?? opts.hostDoc.value,
        opts.activeClip.value
      )
    ),
    autoHostMeta: computed(() => resolveAutoHost(opts, rigDoc.value)),
    threeTextures: texReg.threeTextures,
    pixelDataMap: texReg.pixelDataMap,
    textureMetaMap: texReg.textureMetaMap,
    textureVersion: texReg.textureVersion,
    restoreSeq: 0,
    restoring: false
  }
}

type PreviewRigState = ReturnType<typeof createRigState>

async function withFlag<T>(flag: Ref<boolean>, task: () => Promise<T>): Promise<T> {
  flag.value = true
  try {
    return await task()
  } finally {
    flag.value = false
  }
}

async function ingestEmbedded(
  texReg: ReturnType<typeof createTextureRegistry>,
  doc: SceneDocument
) {
  for (const tex of doc.textures) {
    const emb = !texReg.threeTextures.has(tex.id) ? resolveEmbeddedTextureSource(tex) : null
    const dec = emb ? decodeDataImageUri(emb.uri) : null
    if (emb && dec)
      await texReg.ingest({
        texId: tex.id,
        filePath: tex.name || `tex.${dec.ext}`,
        bytes: dec.bytes,
        aliases: emb.aliases,
        silent: true
      })
  }
}

const setActiveRig = (st: PreviewRigState, doc: SceneDocument | null, src: PreviewRigSource) => (
  st.texReg.bumpVersion(),
  (st.rigDoc.value = doc),
  (st.rigSource.value = src)
)

const saveRigPref = (st: PreviewRigState, rig: ModelAnimPreviewPrefsEntry['rig']) =>
  !st.restoring &&
  writePreviewPrefsEntry(st.opts.projectId.value, st.opts.hostRelativePath.value, { rig })

function persistControllerContext(st: PreviewRigState): void {
  if (st.restoring || st.opts.hostAssetKind.value !== 'animation_controller') return
  const src = st.rigSource.value
  const entityRelativePath =
    src.kind === 'project' && (src.assetKind === 'entity' || src.assetKind === 'attachable')
      ? src.relativePath
      : null
  writePreviewPrefsEntry(st.opts.projectId.value, st.opts.hostRelativePath.value, {
    controllerContext: {
      entityRelativePath,
      mountedAnimRelativePaths: st.mountedAnimFiles.value.map((f) => f.relativePath),
      shortNameBindings: st.shortNameBindings.value
    }
  })
}

function runAutoMatchShortNames(st: PreviewRigState, preserveExisting = true): void {
  const entityAnimMap =
    Object.keys(st.entityShortNames.value).length > 0
      ? st.entityShortNames.value
      : st.opts.hostContext.value?.animationShortNames
  const auto = autoMatchControllerShortNames({
    shortNames: st.controllerShortNames.value,
    clips: st.controllerClips.value,
    entityAnimMap
  })
  st.shortNameBindings.value = preserveExisting ? { ...auto, ...st.shortNameBindings.value } : auto
  persistControllerContext(st)
}

async function applyProjectRig(st: PreviewRigState, res: PreviewRigLoadResult): Promise<boolean> {
  const baseDoc = res.modelText
    ? decodePreviewModelByKind(res.assetKind === 'bbmodel' ? 'bbmodel' : 'model', res.modelText)
    : null
  const decoded = baseDoc ? mergeContextTextures(baseDoc, res.textures) : null
  st.texReg.clear()
  await runWithConcurrency(res.textures, 12, (t) =>
    st.texReg.ingest({ texId: t.textureRef, filePath: t.filePath, bytes: t.bytes, silent: true })
  )
  if (decoded) await ingestEmbedded(st.texReg, decoded)
  const { filePath, relativePath, assetKind } = res
  setActiveRig(st, decoded, { kind: 'project', filePath, relativePath, assetKind })
  saveRigPref(st, { kind: 'project', relativePath })
  if (assetKind === 'entity' || assetKind === 'attachable') {
    st.entityClips.value = res.animations.flatMap((a) =>
      a.text ? decodeBedrockAnimation(a.text).animations : []
    )
    st.entityShortNames.value = res.animationShortNames
    runAutoMatchShortNames(st, false)
  }
  return Boolean(decoded)
}

function applyBuiltinRig(st: PreviewRigState, variant: 'steve' | 'alex'): Promise<boolean> {
  return withFlag(st.loadingRig, async () => {
    const pid = st.opts.projectId.value
    const res = pid ? await st.run(() => studioEditorApi.vanillaPlayerAssets(pid)) : undefined
    const resolved = resolveBuiltinPlayerGeoDoc(res, variant)
    const skinBytes =
      variant === 'alex'
        ? (res?.alexTextureBytes ?? res?.steveTextureBytes)
        : (res?.steveTextureBytes ?? res?.alexTextureBytes)
    st.texReg.clear()
    if (skinBytes) {
      await st.texReg.ingest({
        texId: 'vanilla_player_skin',
        filePath: `${variant}.png`,
        bytes: skinBytes,
        silent: true
      })
    } else {
      const skin = createProceduralPlayerSkinTexture(st.opts.textureCache, pid, variant)
      st.texReg.threeTextures.set('vanilla_player_skin', skin.tex)
      st.texReg.pixelDataMap.set('vanilla_player_skin', skin.pixelData)
    }
    setActiveRig(st, resolved.doc, {
      kind: 'builtin',
      variant,
      usedVanillaGeo: resolved.usedVanillaGeo
    })
    saveRigPref(st, { kind: 'builtin', variant })
    return true
  })
}

function applyExternalRigPick(st: PreviewRigState): Promise<boolean> {
  st.restoreSeq += 1
  st.restoring = false
  const wid = st.opts.windowId()
  if (!wid) return Promise.resolve(false)
  return withFlag(st.loadingRig, async () => {
    const res = await st.run(() => studioEditorApi.pickExternalPreviewModel(wid))
    const doc = res ? decodePreviewModelByKind(res.assetKind, res.text) : null
    if (!res || !doc) return false
    st.texReg.clear()
    await ingestEmbedded(st.texReg, doc)
    setActiveRig(st, doc, { kind: 'external', name: res.name, assetKind: res.assetKind })
    st.lastExternalModel.value = res
    return true
  })
}

async function mountStandaloneAnimFile(st: PreviewRigState, filePath: string): Promise<boolean> {
  const pid = st.opts.projectId.value
  if (!pid || !filePath) return false
  const res = await st.run(() => studioEditorApi.readProjectText(pid, filePath))
  if (!res) return false
  const clips = decodeBedrockAnimation(res.text).animations
  st.mountedAnimFiles.value = [
    ...st.mountedAnimFiles.value.filter((f) => f.filePath !== res.filePath),
    { filePath: res.filePath, relativePath: res.relativePath, clips }
  ]
  runAutoMatchShortNames(st, true)
  return true
}

function resetRigState(st: PreviewRigState, clearMounted = true): void {
  st.texReg.clear()
  setActiveRig(st, null, { kind: 'none' })
  st.entityClips.value = []
  st.entityShortNames.value = {}
  if (!clearMounted) return
  st.mountedAnimFiles.value = []
  st.shortNameBindings.value = {}
}

async function restoreRig(st: PreviewRigState, pref: ModelAnimPreviewPrefsEntry, seq: number) {
  if (pref.rig?.kind === 'builtin') return void (await applyBuiltinRig(st, pref.rig.variant))
  const fp =
    pref.rig?.kind === 'project'
      ? findProjectFilePathByRel(st.opts.projectFiles.value, pref.rig.relativePath)
      : undefined
  const pid = st.opts.projectId.value
  const res = pid && fp ? await st.run(() => studioEditorApi.loadPreviewRig(pid, fp)) : undefined
  if (res && seq === st.restoreSeq) await applyProjectRig(st, res)
}

async function restoreCtrl(st: PreviewRigState, pref: ModelAnimPreviewPrefsEntry, seq: number) {
  const ctx = pref.controllerContext
  if (!ctx) return
  for (const animRel of ctx.mountedAnimRelativePaths ?? []) {
    const fp = findProjectFilePathByRel(st.opts.projectFiles.value, animRel)
    if (fp && seq === st.restoreSeq) await mountStandaloneAnimFile(st, fp)
  }
  if (ctx.shortNameBindings && seq === st.restoreSeq)
    st.shortNameBindings.value = { ...st.shortNameBindings.value, ...ctx.shortNameBindings }
}

async function restoreRigForHostFile(st: PreviewRigState): Promise<void> {
  const seq = ++st.restoreSeq
  st.restoring = true
  try {
    resetRigState(st)
    const [kind, pid, rel] = [
      st.opts.hostAssetKind.value,
      st.opts.projectId.value,
      st.opts.hostRelativePath.value
    ]
    const pref = pid && rel ? readPreviewPrefsEntry(pid, rel) : null
    if (!pid || !pref || (kind !== 'animation' && kind !== 'animation_controller')) return
    await restoreRig(st, pref, seq)
    if (seq === st.restoreSeq && kind === 'animation_controller') await restoreCtrl(st, pref, seq)
  } finally {
    if (seq === st.restoreSeq) {
      st.restoring = false
      if (
        st.opts.hostAssetKind.value === 'animation_controller' &&
        st.controllerShortNames.value.length > 0
      )
        runAutoMatchShortNames(st, true)
    }
  }
}

function buildRigActions(st: PreviewRigState) {
  const userAct = <T>(fn: () => T): T => {
    st.restoreSeq += 1
    st.restoring = false
    return fn()
  }
  const selectProjectRig = (filePath: string): Promise<boolean> => {
    const pid = st.opts.projectId.value
    if (!pid || !filePath) return Promise.resolve(false)
    return userAct(() =>
      withFlag(st.loadingRig, async () => {
        const res = await st.run(() => studioEditorApi.loadPreviewRig(pid, filePath))
        return res ? applyProjectRig(st, res) : false
      })
    )
  }
  return {
    refreshCandidates: async () => {
      const pid = st.opts.projectId.value
      if (!pid) return
      await withFlag(st.loadingCandidates, async () => {
        const list = await st.run(() => studioEditorApi.listPreviewRigCandidates(pid))
        if (list) st.candidates.value = list
      })
    },
    selectProjectRig,
    selectEntityContext: selectProjectRig,
    selectBuiltinPlayer: (v: 'steve' | 'alex') => userAct(() => applyBuiltinRig(st, v)),
    pickExternalPreviewModel: () => applyExternalRigPick(st),
    clearPreviewRig: () =>
      userAct(() => {
        resetRigState(st, false)
        saveRigPref(st, undefined)
        if (st.opts.hostAssetKind.value === 'animation_controller') runAutoMatchShortNames(st, true)
      }),
    mountControllerAnimFile: (fp: string) => userAct(() => mountStandaloneAnimFile(st, fp)),
    unmountControllerAnimFile: (fp: string) => {
      st.mountedAnimFiles.value = st.mountedAnimFiles.value.filter((f) => f.filePath !== fp)
      persistControllerContext(st)
    },
    setShortNameBinding: (sn: string, cn: string) => {
      st.shortNameBindings.value = { ...st.shortNameBindings.value, [sn]: cn }
      persistControllerContext(st)
    },
    autoMatchShortNames: () => runAutoMatchShortNames(st, false)
  }
}

/** 创建预览模型载体状态管理，集成候选排序、内置玩家兜底、外部只读导入与控制器上下文。 */
export function usePreviewRig(opts: UsePreviewRigOptions) {
  const st = createRigState(opts)
  watch(
    () => [opts.projectId.value, opts.hostRelativePath.value, opts.hostAssetKind.value] as const,
    () => void restoreRigForHostFile(st),
    { immediate: true, flush: 'sync' }
  )
  watch(
    () => [st.controllerShortNames.value, st.controllerClips.value] as const,
    () => {
      if (!st.restoring && opts.hostAssetKind.value === 'animation_controller')
        runAutoMatchShortNames(st, true)
    },
    { immediate: true }
  )
  onBeforeUnmount(() => st.texReg.clear())
  const { opts: _o, run: _r, texReg: _t, restoreSeq: _s, restoring: _res, ...exposed } = st
  return { ...exposed, ...buildRigActions(st) }
}

export type UsePreviewRigReturn = ReturnType<typeof usePreviewRig>
