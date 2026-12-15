/** 预览载体骨骼附着模型状态管理：支持项目/外部只读挂件加载、纹理缓存注入、微调与本地偏好持久化。 */
import {
  decodeSceneByFormat,
  hasRenderableSceneNodes,
  type SceneDocument
} from '@workbench/mc-model-anim-engine'
import type * as THREE from 'three'
import { computed, ref, watch, type Ref } from 'vue'
import type {
  ExternalPreviewModelResult,
  ModelAssetTextureBinding,
  PreviewRigLoadResult
} from '../../../../../../../../shared/dto/studio-editor'
import { useRequest } from '../../../../../../composables/use-request'
import { studioEditorApi } from '../../../../studio-editor-api'
import type { GpuTextureCache } from '../../rendering'
import type { Vec3Tuple } from '../../rendering/types'
import type { AttachmentEntry } from './display-scene-builder'
import {
  normalizePrefRelativePath,
  readPreviewPrefsEntry,
  writePreviewPrefsEntry,
  type PersistedRigAttachment
} from './preview-rig-ranking'
import { mergeContextTextures } from '../session/scene-codec-bridge'
import {
  decodeDataImageUri,
  extOfTexturePath,
  resolveEmbeddedTextureSource,
  runWithConcurrency
} from '../session/session-texture-ingest'

export interface UseRigAttachmentsOptions {
  readonly projectId: Ref<string | null>
  readonly hostRelativePath: Ref<string | null>
  readonly windowId: () => string | null
  readonly textureCache: GpuTextureCache
  readonly hostDoc: Ref<SceneDocument | null>
  readonly projectFiles: Ref<
    readonly { readonly filePath: string; readonly relativePath: string }[]
  >
}

const PREFERRED_ATTACHMENT_BONES = ['rightitem', 'leftitem', 'head'] as const

function decodeAttachmentDoc(assetKind: 'model' | 'bbmodel', text: string): SceneDocument | null {
  const decoded = decodeSceneByFormat(
    assetKind === 'bbmodel' ? 'generic_mesh' : 'bedrock_entity',
    text
  )
  return hasRenderableSceneNodes(decoded.document) ? decoded.document : null
}

async function ingestEmbeddedAttachmentTextures(
  pid: string,
  cache: GpuTextureCache,
  ctx: { readonly doc: SceneDocument; readonly map: Map<string, THREE.Texture> }
): Promise<void> {
  for (const tex of ctx.doc.textures) {
    if (ctx.map.has(tex.id)) continue
    const embedded = resolveEmbeddedTextureSource(tex)
    const decoded = embedded ? decodeDataImageUri(embedded.uri) : null
    if (!embedded || !decoded) continue
    const loaded = await cache.getOrLoadFromBytes({
      key: `${pid}:att_emb:${tex.id}:${decoded.bytes.byteLength}`,
      projectId: pid,
      bytes: decoded.bytes,
      ext: decoded.ext,
      wrapMode: tex.wrapMode === 'repeat' ? 'repeat' : 'clamp'
    })
    if (!loaded) continue
    ctx.map.set(tex.id, loaded)
    for (const alias of embedded.aliases) ctx.map.set(alias, loaded)
  }
}

async function buildAttachmentTextureMap(opts: {
  readonly projectId: string
  readonly textureCache: GpuTextureCache
  readonly doc: SceneDocument
  readonly diskTextures: readonly ModelAssetTextureBinding[]
}): Promise<ReadonlyMap<string, THREE.Texture>> {
  const map = new Map<string, THREE.Texture>()
  await runWithConcurrency(opts.diskTextures, 8, async (tex) => {
    const loaded = await opts.textureCache.getOrLoadFromBytes({
      key: `${opts.projectId}:att:${tex.textureRef}:${tex.bytes.byteLength}`,
      projectId: opts.projectId,
      bytes: tex.bytes,
      ext: extOfTexturePath(tex.filePath)
    })
    if (loaded) map.set(tex.textureRef, loaded)
  })
  await ingestEmbeddedAttachmentTextures(opts.projectId, opts.textureCache, { doc: opts.doc, map })
  return map
}

function collectOrderedHostBones(doc: SceneDocument | null): readonly string[] {
  if (!doc) return []
  const byLower = new Map<string, string>()
  const ordered: string[] = []
  for (const node of Object.values(doc.nodes)) {
    if ((node.kind !== 'group' && node.kind !== 'locator') || !node.name) continue
    const lower = node.name.toLowerCase()
    if (byLower.has(lower)) continue
    byLower.set(lower, node.name)
    ordered.push(node.name)
  }
  const preferred: string[] = []
  const preferredSet = new Set<string>()
  for (const key of PREFERRED_ATTACHMENT_BONES) {
    const actual = byLower.get(key)
    if (actual) {
      preferred.push(actual)
      preferredSet.add(actual)
    }
  }
  return [...preferred, ...ordered.filter((n) => !preferredSet.has(n))]
}

function resolveDefaultTargetBone(doc: SceneDocument | null, explicit?: string): string {
  return explicit ?? collectOrderedHostBones(doc)[0] ?? 'rightItem'
}

function toPersistedAttachments(
  list: readonly AttachmentEntry[]
): readonly PersistedRigAttachment[] {
  return list
    .filter((a) => a.sourceKind === 'project' && a.relativePath.length > 0)
    .map((a) => ({
      relativePath: a.relativePath,
      targetBone: a.targetBone,
      offset: a.offset,
      rotationDeg: a.rotationDeg,
      scale: a.scale,
      visible: a.visible
    }))
}

async function loadProjectAttachmentEntry(
  opts: UseRigAttachmentsOptions,
  res: PreviewRigLoadResult,
  spec: {
    readonly targetBone?: string
    readonly offset?: Vec3Tuple
    readonly rotationDeg?: Vec3Tuple
    readonly scale?: Vec3Tuple
    readonly visible?: boolean
  }
): Promise<AttachmentEntry | null> {
  if ((res.assetKind !== 'model' && res.assetKind !== 'bbmodel') || !res.modelText) return null
  const baseDoc = decodeAttachmentDoc(res.assetKind, res.modelText)
  if (!baseDoc) return null
  const doc = mergeContextTextures(baseDoc, res.textures)
  const texturesById = await buildAttachmentTextureMap({
    projectId: opts.projectId.value ?? 'default',
    textureCache: opts.textureCache,
    doc,
    diskTextures: res.textures
  })
  return {
    id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    name: res.relativePath.split('/').at(-1) ?? res.relativePath,
    sourceKind: 'project',
    filePath: res.filePath,
    relativePath: res.relativePath,
    targetBone: resolveDefaultTargetBone(opts.hostDoc.value, spec.targetBone),
    offset: spec.offset ?? [0, 0, 0],
    rotationDeg: spec.rotationDeg ?? [0, 0, 0],
    scale: spec.scale ?? [1, 1, 1],
    visible: spec.visible ?? true,
    doc,
    texturesById
  }
}

interface AttachmentRuntimeState {
  readonly opts: UseRigAttachmentsOptions
  readonly run: ReturnType<typeof useRequest>['run']
  readonly attachments: Ref<readonly AttachmentEntry[]>
  readonly loading: Ref<boolean>
  restoreSeq: number
}

function persistAttachmentsState(st: AttachmentRuntimeState): void {
  writePreviewPrefsEntry(st.opts.projectId.value, st.opts.hostRelativePath.value, {
    attachments: toPersistedAttachments(st.attachments.value)
  })
}

async function addProjectAtt(
  st: AttachmentRuntimeState,
  filePath: string,
  targetBone?: string
): Promise<AttachmentEntry | null> {
  const pid = st.opts.projectId.value
  if (!pid) return null
  st.loading.value = true
  try {
    const res = await st.run(() => studioEditorApi.loadPreviewRig(pid, filePath))
    const entry = res ? await loadProjectAttachmentEntry(st.opts, res, { targetBone }) : null
    if (!entry) return null
    st.attachments.value = [...st.attachments.value, entry]
    persistAttachmentsState(st)
    return entry
  } finally {
    st.loading.value = false
  }
}

async function addExternalResultAtt(
  st: AttachmentRuntimeState,
  res: ExternalPreviewModelResult,
  targetBone?: string
): Promise<AttachmentEntry | null> {
  const doc = decodeAttachmentDoc(res.assetKind, res.text)
  if (!doc) return null
  const texturesById = await buildAttachmentTextureMap({
    projectId: st.opts.projectId.value ?? 'external',
    textureCache: st.opts.textureCache,
    doc,
    diskTextures: []
  })
  const entry: AttachmentEntry = {
    id: `att_ext_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    name: res.name,
    sourceKind: 'external',
    filePath: '',
    relativePath: res.name,
    targetBone: resolveDefaultTargetBone(st.opts.hostDoc.value, targetBone),
    offset: [0, 0, 0],
    rotationDeg: [0, 0, 0],
    scale: [1, 1, 1],
    visible: true,
    doc,
    texturesById
  }
  st.attachments.value = [...st.attachments.value, entry]
  return entry
}

async function loadSavedAttachment(
  st: AttachmentRuntimeState,
  pid: string,
  saved: PersistedRigAttachment
): Promise<AttachmentEntry | null> {
  const normSaved = normalizePrefRelativePath(saved.relativePath)
  const matched = st.opts.projectFiles.value.find(
    (f) => normalizePrefRelativePath(f.relativePath) === normSaved
  )
  if (!matched) return null
  const res = await st.run(() => studioEditorApi.loadPreviewRig(pid, matched.filePath))
  return res ? loadProjectAttachmentEntry(st.opts, res, saved) : null
}

async function restoreAttachmentsFromPrefs(st: AttachmentRuntimeState): Promise<void> {
  const seq = ++st.restoreSeq
  const pid = st.opts.projectId.value
  const rel = st.opts.hostRelativePath.value
  st.attachments.value = []
  const pref = pid && rel ? readPreviewPrefsEntry(pid, rel) : null
  if (!pid || !pref?.attachments?.length) {
    st.loading.value = false
    return
  }
  st.loading.value = true
  try {
    const restored: AttachmentEntry[] = []
    for (const saved of pref.attachments) {
      if (seq !== st.restoreSeq) return
      const entry = await loadSavedAttachment(st, pid, saved)
      if (entry) restored.push(entry)
    }
    if (seq === st.restoreSeq) st.attachments.value = restored
  } finally {
    if (seq === st.restoreSeq) st.loading.value = false
  }
}

function buildAttachmentActions(st: AttachmentRuntimeState) {
  const updateAttachment = (
    id: string,
    patch: Partial<
      Pick<AttachmentEntry, 'targetBone' | 'offset' | 'rotationDeg' | 'scale' | 'visible'>
    >
  ): void => {
    st.attachments.value = st.attachments.value.map((a) => (a.id === id ? { ...a, ...patch } : a))
    persistAttachmentsState(st)
  }
  return {
    addProjectAttachment: (fp: string, bone?: string) => addProjectAtt(st, fp, bone),
    addExternalFromResult: (res: ExternalPreviewModelResult, bone?: string) =>
      addExternalResultAtt(st, res, bone),
    addExternalAttachment: async (bone?: string): Promise<AttachmentEntry | null> => {
      const wid = st.opts.windowId()
      if (!wid) return null
      st.loading.value = true
      try {
        const res = await st.run(() => studioEditorApi.pickExternalPreviewModel(wid))
        return res ? await addExternalResultAtt(st, res, bone) : null
      } finally {
        st.loading.value = false
      }
    },
    updateAttachment,
    toggleAttachmentVisible: (id: string): void => {
      const cur = st.attachments.value.find((a) => a.id === id)
      if (cur) updateAttachment(id, { visible: !cur.visible })
    },
    removeAttachment: (id: string): void => {
      st.attachments.value = st.attachments.value.filter((a) => a.id !== id)
      persistAttachmentsState(st)
    },
    setAttachments: (next: readonly AttachmentEntry[]): void => {
      st.attachments.value = next
      persistAttachmentsState(st)
    },
    restoreFromPrefs: () => restoreAttachmentsFromPrefs(st)
  }
}

/** 创建主视口骨骼附着模型控制器，管理挂件增删改、纹理注入与本地偏好恢复。 */
export function useRigAttachments(opts: UseRigAttachmentsOptions) {
  const { run } = useRequest()
  const st: AttachmentRuntimeState = {
    opts,
    run,
    attachments: ref<readonly AttachmentEntry[]>([]),
    loading: ref(false),
    restoreSeq: 0
  }
  watch(
    () => [opts.projectId.value, opts.hostRelativePath.value] as const,
    () => void restoreAttachmentsFromPrefs(st),
    { immediate: true }
  )
  return {
    attachments: st.attachments,
    loading: st.loading,
    availableBones: computed(() => collectOrderedHostBones(opts.hostDoc.value)),
    ...buildAttachmentActions(st)
  }
}
