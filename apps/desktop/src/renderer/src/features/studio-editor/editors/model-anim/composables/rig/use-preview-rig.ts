/** 预览模型载体、内置玩家人偶兜底、外部只读导入、骨骼匹配诊断与控制器上下文装配。 */
import { decodeBedrockAnimation, type SceneDocument } from '@workbench/mc-model-anim-engine'
import { sha256Hex } from '@workbench/shared'
import { getCurrentScope, onScopeDispose, watch, type Ref } from 'vue'
import type { PreviewRigLoadResult } from '../../../../../../../../shared/dto/studio-editor'
import { studioEditorApi } from '../../../../studio-editor-api'
import { mergeContextTextures } from '../session/scene-codec-bridge'
import {
  decodeDataImageUri,
  resolveEmbeddedTextureSource,
  runWithConcurrency
} from '../session/session-texture-ingest'
import type { createTextureRegistry } from '../session/session-texture-registry'
import {
  createPreviewRigState,
  mountStandaloneAnimFile,
  persistControllerContext,
  runAutoMatchShortNames,
  savePreviewRigPref,
  setActivePreviewRig,
  type PreviewRigState,
  type UsePreviewRigOptions
} from './preview-rig-controller'
import {
  findProjectFilePathByRel,
  readPreviewPrefsEntry,
  type ModelAnimPreviewPrefsEntry
} from './preview-rig-ranking'
import {
  createProceduralPlayerSkinTexture,
  decodePreviewModelByKind,
  resolveBuiltinPlayerGeoDoc
} from './preview-rig-skins'

export type { UsePreviewRigOptions }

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
    if (emb && dec) {
      await texReg.ingest({
        texId: tex.id,
        filePath: tex.name || `tex.${dec.ext}`,
        bytes: dec.bytes,
        aliases: emb.aliases,
        silent: true
      })
    }
  }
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
  st.lastExternalModel.value = null
  setActivePreviewRig(st, decoded, { kind: 'project', filePath, relativePath, assetKind })
  savePreviewRigPref(st, { kind: 'project', relativePath })
  if (assetKind === 'entity' || assetKind === 'attachable') {
    st.entityClips.value = res.animations.flatMap((a) =>
      a.text ? decodeBedrockAnimation(a.text).animations : []
    )
    st.entityShortNames.value = res.animationShortNames
    runAutoMatchShortNames(st, false)
  }
  return Boolean(decoded)
}

function applyBuiltinRig(
  st: PreviewRigState,
  variant: 'steve' | 'alex',
  expectedSeq?: number
): Promise<boolean> {
  const seq = expectedSeq ?? st.restoreSeq
  return withFlag(st.loadingRig, async () => {
    const pid = st.opts.projectId.value
    const res = pid ? await st.run(() => studioEditorApi.vanillaPlayerAssets(pid)) : undefined
    if (seq !== st.restoreSeq) return false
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
    if (seq !== st.restoreSeq) return false
    st.lastExternalModel.value = null
    setActivePreviewRig(st, resolved.doc, {
      kind: 'builtin',
      variant,
      usedVanillaGeo: resolved.usedVanillaGeo
    })
    savePreviewRigPref(st, { kind: 'builtin', variant })
    return true
  })
}

function applyExternalRigPick(st: PreviewRigState): Promise<boolean> {
  const seq = (st.restoreSeq += 1)
  st.restoring = false
  const wid = st.opts.windowId()
  if (!wid) return Promise.resolve(false)
  return withFlag(st.loadingRig, async () => {
    const res = await st.run(() => studioEditorApi.pickExternalPreviewModel(wid))
    if (seq !== st.restoreSeq) return false
    const doc = res ? decodePreviewModelByKind(res.assetKind, res.text) : null
    if (!res || !doc) return false
    st.texReg.clear()
    await ingestEmbedded(st.texReg, doc)
    if (seq !== st.restoreSeq) return false
    const fileExt: '.geo.json' | '.bbmodel' =
      res.assetKind === 'bbmodel' || res.name.toLowerCase().endsWith('.bbmodel')
        ? '.bbmodel'
        : '.geo.json'
    const contentHash = res.contentHash ?? sha256Hex(res.text)
    setActivePreviewRig(st, doc, {
      kind: 'external',
      name: res.name,
      assetKind: res.assetKind,
      contentHash,
      rawText: res.text,
      fileExt
    })
    st.lastExternalModel.value = res
    return true
  })
}

function resetRigState(st: PreviewRigState, clearMounted = true): void {
  st.texReg.clear()
  st.lastExternalModel.value = null
  setActivePreviewRig(st, null, { kind: 'none' })
  st.entityClips.value = []
  st.entityShortNames.value = {}
  if (!clearMounted) return
  st.mountedAnimFiles.value = []
  st.shortNameBindings.value = {}
}

async function restoreRig(st: PreviewRigState, pref: ModelAnimPreviewPrefsEntry, seq: number) {
  if (pref.rig?.kind === 'builtin') {
    await applyBuiltinRig(st, pref.rig.variant, seq)
    return
  }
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
    return userAct(() => {
      const seq = st.restoreSeq
      return withFlag(st.loadingRig, async () => {
        const res = await st.run(() => studioEditorApi.loadPreviewRig(pid, filePath))
        return res && seq === st.restoreSeq ? applyProjectRig(st, res) : false
      })
    })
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
        savePreviewRigPref(st, undefined)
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
  const st = createPreviewRigState(opts)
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
  if (getCurrentScope()) onScopeDispose(() => st.texReg.clear())
  const { opts: _o, run: _r, texReg: _t, restoreSeq: _s, restoring: _res, ...exposed } = st
  return { ...exposed, ...buildRigActions(st) }
}

export type UsePreviewRigReturn = ReturnType<typeof usePreviewRig>
