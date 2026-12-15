/** 预览载体运行时状态构建与动画控制器短名称上下文装配辅助。 */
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
import { computed, ref, shallowRef, type ComputedRef, type Ref } from 'vue'
import type {
  ExternalPreviewModelResult,
  ModelContextBundle,
  PreviewRigCandidateSummary,
  ProjectAssetEntry,
  ProjectAssetSemanticKind
} from '../../../../../../../../shared/dto/studio-editor'
import { useRequest } from '../../../../../../composables/use-request'
import { studioEditorApi } from '../../../../studio-editor-api'
import type { GpuTextureCache } from '../../rendering'
import { createTextureRegistry } from '../session/session-texture-registry'
import {
  rankPreviewRigCandidates,
  readPreviewPrefsEntry,
  writePreviewPrefsEntry,
  type ModelAnimPreviewPrefsEntry,
  type RankedPreviewRigCandidate
} from './preview-rig-ranking'
import { mergeUniqueAnimationClips } from './preview-rig-skins'

export type PreviewRigSource =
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
  | {
      readonly kind: 'external'
      readonly name: string
      readonly assetKind: 'model' | 'bbmodel'
      readonly contentHash: string
      readonly rawText: string
      readonly fileExt: '.geo.json' | '.bbmodel'
    }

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

export function createPreviewRigState(opts: UsePreviewRigOptions) {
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

export type PreviewRigState = ReturnType<typeof createPreviewRigState>

export const setActivePreviewRig = (
  st: PreviewRigState,
  doc: SceneDocument | null,
  src: PreviewRigSource
) => (st.texReg.bumpVersion(), (st.rigDoc.value = doc), (st.rigSource.value = src))

export const savePreviewRigPref = (st: PreviewRigState, rig: ModelAnimPreviewPrefsEntry['rig']) =>
  !st.restoring &&
  writePreviewPrefsEntry(st.opts.projectId.value, st.opts.hostRelativePath.value, { rig })

export function persistControllerContext(st: PreviewRigState): void {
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

export function runAutoMatchShortNames(st: PreviewRigState, preserveExisting = true): void {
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

export async function mountStandaloneAnimFile(
  st: PreviewRigState,
  filePath: string
): Promise<boolean> {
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
