/** 主进程与渲染进程预览人偶、骨骼挂件、Sidecar 及挂载动画双向对账逻辑。 */
import type {
  AnimationClip,
  SingleSegmentBendConfig,
  StanceBasePoseConfig
} from '@workbench/mc-model-anim-engine'
import type { Ref } from 'vue'
import type {
  EditorSceneChangedEvent,
  ProjectAssetEntry,
  SessionAttachmentState,
  SessionPreviewModelState
} from '../../../../../../../../shared/dto/studio-editor'
import { studioEditorApi } from '../../../../studio-editor-api'
import type { AttachmentEntry } from '../rig/display-scene-builder'
import type { UseRigPhysicsReturn } from '../rig/use-rig-physics'
import type { ModelAnimSessionApi, UseModelAnimContextReturn } from './use-model-anim-context'

export interface MetaSyncReconcileDeps {
  readonly tabId: Ref<string>
  readonly session: ModelAnimSessionApi
  readonly ctx: UseModelAnimContextReturn
  readonly rigPhysics: UseRigPhysicsReturn
  readonly projectFiles?: Ref<readonly ProjectAssetEntry[]>
}

const normRel = (p?: string | null): string =>
  (p ?? '').replaceAll('\\', '/').replace(/^\.\//, '').toLowerCase()

export function mapPreviewModelToSession(
  ctx: UseModelAnimContextReturn
): SessionPreviewModelState | null {
  const src = ctx.previewRig.rigSource.value
  if (src.kind === 'builtin') return { kind: 'builtin', variant: src.variant }
  if (src.kind === 'project') {
    return {
      kind: 'project',
      filePath: src.filePath,
      relativePath: src.relativePath,
      name: src.relativePath.split('/').at(-1) ?? src.relativePath
    }
  }
  if (src.kind === 'external') {
    return {
      kind: 'external',
      name: src.name,
      contentHash: src.contentHash,
      rawText: src.rawText,
      fileExt: src.fileExt
    }
  }
  return null
}

export function mapAttachmentsToSession(
  ctx: UseModelAnimContextReturn
): readonly SessionAttachmentState[] {
  return ctx.rigAttachments.attachments.value.map((a) => ({
    id: a.id,
    filePath: a.filePath || a.relativePath,
    targetBone: a.targetBone,
    offset: a.offset,
    rotationDeg: a.rotationDeg,
    scale: a.scale
  }))
}

export function buildLocalMetaSig(ctx: UseModelAnimContextReturn): string {
  return JSON.stringify({
    previewModel: mapPreviewModelToSession(ctx),
    attachments: mapAttachmentsToSession(ctx)
  })
}

function resolveProjectFilePath(
  files: readonly ProjectAssetEntry[],
  pathOrRel?: string | null
): string {
  if (!pathOrRel) return ''
  const targetNorm = normRel(pathOrRel)
  const hit = files.find((f) => f.filePath === pathOrRel || normRel(f.relativePath) === targetNorm)
  return hit?.filePath ?? pathOrRel
}

async function reconcileProjectPreviewModel(
  deps: MetaSyncReconcileDeps,
  next: SessionPreviewModelState
): Promise<void> {
  const cur = deps.ctx.previewRig.rigSource.value
  const fp = resolveProjectFilePath(
    deps.projectFiles?.value ?? [],
    next.filePath || next.relativePath
  )
  if (!fp) return
  const samePath = cur.kind === 'project' && cur.filePath === fp
  const sameRel =
    cur.kind === 'project' && normRel(cur.relativePath) === normRel(next.relativePath || fp)
  if (!samePath && !sameRel) await deps.ctx.previewRig.selectProjectRig(fp)
}

async function reconcilePreviewModel(
  deps: MetaSyncReconcileDeps,
  next: SessionPreviewModelState | null
): Promise<void> {
  const cur = deps.ctx.previewRig.rigSource.value
  if (!next) {
    if (!deps.ctx.canEditModel.value && cur.kind !== 'none') deps.ctx.previewRig.clearPreviewRig()
    return
  }
  if (next.kind === 'builtin') {
    const variant = next.variant ?? 'steve'
    if (cur.kind !== 'builtin' || cur.variant !== variant) {
      await deps.ctx.previewRig.selectBuiltinPlayer(variant)
    }
    return
  }
  if (next.kind === 'project') await reconcileProjectPreviewModel(deps, next)
}

function remoteAttSig(list: readonly SessionAttachmentState[]): string {
  return JSON.stringify(
    list.map((a) => ({
      id: a.id,
      filePath: normRel(a.filePath),
      targetBone: a.targetBone ?? '',
      offset: a.offset ?? [0, 0, 0],
      rotationDeg: a.rotationDeg ?? [0, 0, 0],
      scale: a.scale ?? [1, 1, 1]
    }))
  )
}

function localAttSig(list: readonly AttachmentEntry[]): string {
  return JSON.stringify(
    list.map((a) => ({
      id: a.id,
      filePath: normRel(a.filePath || a.relativePath),
      targetBone: a.targetBone,
      offset: a.offset,
      rotationDeg: a.rotationDeg,
      scale: a.scale
    }))
  )
}

function patchExistingAttachment(
  base: AttachmentEntry,
  spec: SessionAttachmentState
): AttachmentEntry {
  return {
    ...base,
    id: spec.id,
    targetBone: spec.targetBone ?? base.targetBone,
    offset: spec.offset ? [...spec.offset] : base.offset,
    rotationDeg: spec.rotationDeg ? [...spec.rotationDeg] : base.rotationDeg,
    scale: spec.scale ? [...spec.scale] : base.scale
  }
}

async function reconcileAttachments(
  deps: MetaSyncReconcileDeps,
  remote: readonly SessionAttachmentState[]
): Promise<void> {
  const curList = deps.ctx.rigAttachments.attachments.value
  if (localAttSig(curList) === remoteAttSig(remote)) return
  const byId = new Map(curList.map((a) => [a.id, a]))
  const files = deps.projectFiles?.value ?? []
  const nextList: AttachmentEntry[] = []
  for (const spec of remote) {
    const existing = byId.get(spec.id)
    if (
      existing &&
      normRel(existing.filePath || existing.relativePath) === normRel(spec.filePath)
    ) {
      nextList.push(patchExistingAttachment(existing, spec))
      continue
    }
    const fp = resolveProjectFilePath(files, spec.filePath)
    if (!fp) continue
    const loaded = await deps.ctx.rigAttachments.addProjectAttachment(fp, spec.targetBone)
    if (loaded) nextList.push(patchExistingAttachment(loaded, spec))
  }
  deps.ctx.rigAttachments.setAttachments(nextList)
}

const normalizeInspectLoop = (
  rawLoop: unknown,
  fallback?: AnimationClip['loop']
): AnimationClip['loop'] =>
  rawLoop === 'loop' || rawLoop === 'hold_on_last_frame' || rawLoop === 'once'
    ? rawLoop
    : (fallback ?? 'once')

function readOptStr(val: unknown, fallback?: string): string | undefined {
  return typeof val === 'string' && val.length > 0 ? val : fallback
}

function readExtraFields(
  val: unknown,
  fallback?: Readonly<Record<string, unknown>>
): Readonly<Record<string, unknown>> | undefined {
  return val && typeof val === 'object' && !Array.isArray(val)
    ? (val as Readonly<Record<string, unknown>>)
    : fallback
}

function readClipHeaderFields(
  raw: Record<string, unknown>,
  prev: AnimationClip | undefined
): Pick<
  AnimationClip,
  'animTimeUpdate' | 'blendWeight' | 'startDelay' | 'loopDelay' | 'extraFields'
> {
  const animTimeUpdate = readOptStr(raw['animTimeUpdate'], prev?.animTimeUpdate)
  const blendWeight = readOptStr(raw['blendWeight'], prev?.blendWeight)
  const startDelay = readOptStr(raw['startDelay'], prev?.startDelay)
  const loopDelay = readOptStr(raw['loopDelay'], prev?.loopDelay)
  const extraFields = readExtraFields(raw['extraFields'], prev?.extraFields)
  return {
    ...(animTimeUpdate !== undefined ? { animTimeUpdate } : {}),
    ...(blendWeight !== undefined ? { blendWeight } : {}),
    ...(startDelay !== undefined ? { startDelay } : {}),
    ...(loopDelay !== undefined ? { loopDelay } : {}),
    ...(extraFields !== undefined ? { extraFields } : {})
  }
}

const readOptBool = (val: unknown, fallback: boolean): boolean =>
  typeof val === 'boolean' ? val : fallback

const readOptArray = <T>(val: unknown): readonly T[] => (Array.isArray(val) ? (val as T[]) : [])

function mapInspectClipsToAnimationClips(
  rawClips: readonly Record<string, unknown>[],
  existing: readonly AnimationClip[]
): AnimationClip[] {
  const prevByName = new Map(existing.map((c) => [c.name, c]))
  return rawClips.map((raw) => {
    const name = readOptStr(raw['name']) ?? 'clip'
    const prev = prevByName.get(name)
    return {
      id: prev?.id ?? name,
      name,
      length: typeof raw['length'] === 'number' ? raw['length'] : 1,
      loop: normalizeInspectLoop(raw['loop'], prev?.loop),
      override: readOptBool(raw['override'], prev?.override ?? false),
      snapping: prev?.snapping ?? 24,
      ...readClipHeaderFields(raw, prev),
      tracks: readOptArray<AnimationClip['tracks'][number]>(raw['tracks']),
      effects: readOptArray<AnimationClip['effects'][number]>(raw['effectEvents'])
    }
  })
}

async function reconcileMountedLiveClips(
  deps: MetaSyncReconcileDeps,
  pushUndo = true
): Promise<void> {
  const insp = await studioEditorApi.animInspect({
    tabId: deps.tabId.value,
    target: 'live',
    includeTracks: true
  })
  if (insp.kind !== 'ok') return
  if (insp.value.bendConfig || insp.value.stanceBasePose) {
    deps.rigPhysics.applyExternalSidecar({
      bendConfig: (insp.value.bendConfig as SingleSegmentBendConfig | null) ?? undefined,
      stanceBasePose: (insp.value.stanceBasePose as StanceBasePoseConfig | null) ?? undefined
    })
  }
  if (insp.value.targetSource !== 'mounted_anim' || deps.ctx.assetKind.value !== 'model') return
  const mountedPath = insp.value.mountedAnimPath
  if (mountedPath && mountedPath !== deps.ctx.mountedAnim.targetFilePath.value) {
    await deps.ctx.mountedAnim.mountProjectAnimation(mountedPath, { syncToMain: false })
  }
  if (deps.ctx.mountedAnim.hasTarget.value) {
    deps.ctx.mountedAnim.applyExternalClips(
      mapInspectClipsToAnimationClips(insp.value.clips, deps.ctx.mountedAnim.clips.value),
      { pushUndo }
    )
  }
}

async function reconcileSceneScopeState(
  deps: MetaSyncReconcileDeps,
  ev: EditorSceneChangedEvent
): Promise<void> {
  if (ev.reason === 'reload') {
    deps.ctx.mountedAnim.cancelPendingSync()
    return
  }
  if (ev.reason === 'draft_applied' || ev.reason === 'mutate' || ev.reason === 'checkpoint') {
    await reconcileMountedLiveClips(deps, true)
    return
  }
  if (ev.reason === 'undo' || ev.reason === 'redo') {
    await reconcileMountedLiveClips(deps, false)
  }
}

export async function reloadSessionAndMounted(deps: MetaSyncReconcileDeps): Promise<void> {
  deps.ctx.mountedAnim.cancelPendingSync()
  await deps.session.load()
  await deps.rigPhysics.reloadSidecar()
}

export async function reconcileMainMetaAndSidecar(
  deps: MetaSyncReconcileDeps,
  ev: EditorSceneChangedEvent,
  syncCtrl: { readonly pause: (paused: boolean) => void; readonly markSynced: () => void }
): Promise<void> {
  syncCtrl.pause(true)
  try {
    await deps.rigPhysics.reloadSidecar()
    if (ev.scope === 'scene') await reconcileSceneScopeState(deps, ev)
    const metaRes = await studioEditorApi.syncAnimMeta({
      tabId: deps.tabId.value,
      notifyRenderer: false
    })
    if (metaRes.kind === 'ok') {
      await reconcilePreviewModel(deps, metaRes.value.previewModel)
      await reconcileAttachments(deps, metaRes.value.attachments)
    }
    syncCtrl.markSynced()
  } finally {
    syncCtrl.pause(false)
  }
}
