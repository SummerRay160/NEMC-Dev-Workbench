/** 贴图检索与匹配排序状态控制器：封装防抖搜索、候选分组、缩略图分批缓存与生命周期清理。 */
import { computed, onBeforeUnmount, ref, shallowRef, watch, type Ref, type ShallowRef } from 'vue'
import type { SceneDocument } from '@workbench/mc-model-anim-engine'
import { isOk } from '@workbench/shared'
import type {
  AssetTexturePreviewItem,
  AssetTextureSearchItem,
  ModelContextRelatedAsset
} from '../../../../../../../shared/dto/studio-editor'
import { useRequest } from '../../../../../composables/use-request'
import { studioEditorApi } from '../../../studio-editor-api'
import { bytesToPreviewDataUrl } from '../composables/session-texture-helpers'
import {
  buildModelMatchContext,
  extractModelNameHints,
  rankTextureCandidates,
  type RankedTextureCandidate
} from './texture-match-rank'

export interface TexturePreviewCacheApi {
  readonly cache: ShallowRef<Readonly<Record<string, string>>>
  previewOf(item: AssetTextureSearchItem): string | undefined
  fetchBatch(projectId: string | null, candidates: readonly RankedTextureCandidate[]): Promise<void>
  clear(): void
  dispose(): void
}

function decodePreviewEntry(prev: AssetTexturePreviewItem, revokeSet: Set<string>): string {
  try {
    const url = bytesToPreviewDataUrl(prev.bytes, prev.ext)
    if (url.startsWith('blob:')) revokeSet.add(url)
    return url
  } catch {
    return ''
  }
}

function createTexturePreviewCache(batchSize = 30): TexturePreviewCacheApi {
  const cache = shallowRef<Readonly<Record<string, string>>>({})
  const inFlight = new Set<string>()
  const blobUrls = new Set<string>()
  let disposed = false
  let generation = 0
  const keyOf = (item: AssetTextureSearchItem): string => `${item.filePath}:${item.byteLength}`

  function clear(): void {
    generation += 1
    for (const url of blobUrls) URL.revokeObjectURL(url)
    blobUrls.clear()
    inFlight.clear()
    cache.value = {}
  }

  function dispose(): void {
    disposed = true
    clear()
  }

  async function fetchBatch(
    projectId: string | null,
    candidates: readonly RankedTextureCandidate[]
  ): Promise<void> {
    if (disposed || !projectId) return
    const pending = candidates
      .map((c) => c.item)
      .filter((i) => !cache.value[keyOf(i)] && !inFlight.has(keyOf(i)))
      .slice(0, batchSize)
    if (pending.length === 0) return
    const reqGen = generation
    pending.forEach((i) => inFlight.add(keyOf(i)))
    const byPath = new Map(pending.map((i) => [i.filePath, i]))
    try {
      const res = await studioEditorApi.assetTexturePreviews({
        projectId,
        filePaths: pending.map((i) => i.filePath)
      })
      if (disposed || reqGen !== generation || !isOk(res) || res.value.previews.length === 0) return
      const next = { ...cache.value }
      for (const prev of res.value.previews) {
        const item = byPath.get(prev.filePath)
        const url = item ? decodePreviewEntry(prev, blobUrls) : ''
        if (item && url) next[keyOf(item)] = url
      }
      cache.value = next
    } finally {
      pending.forEach((i) => inFlight.delete(keyOf(i)))
    }
  }

  return { cache, previewOf: (item) => cache.value[keyOf(item)], fetchBatch, clear, dispose }
}

function bindPickerWatchers(opts: {
  readonly projectId: () => string | null
  readonly activeFilePath: () => string | null | undefined
  readonly doc: () => SceneDocument | null
  readonly relatedAssets: () => readonly ModelContextRelatedAsset[]
  readonly includeBasePacks: Ref<boolean>
  readonly query: Ref<string>
  readonly rankedCandidates: Ref<readonly RankedTextureCandidate[]>
  readonly previews: TexturePreviewCacheApi
  readonly runSearch: () => Promise<void>
  readonly scheduleSearch: () => void
}): void {
  watch(
    opts.projectId,
    () => {
      opts.previews.clear()
      void opts.runSearch()
    },
    { immediate: true }
  )
  watch(
    [
      opts.includeBasePacks,
      () => opts.doc()?.modelIdentifier,
      opts.activeFilePath,
      opts.relatedAssets
    ],
    () => void opts.runSearch()
  )
  watch(opts.query, opts.scheduleSearch)
  watch(opts.rankedCandidates, (list) => void opts.previews.fetchBatch(opts.projectId(), list), {
    immediate: true
  })
}

function buildCandidateGroups(ranked: readonly RankedTextureCandidate[]) {
  return [
    {
      key: 'rec',
      titleKey: 'studioEditor.modelAnim.textures.recommendedHeader',
      items: ranked.filter((c) => c.tier !== 'other')
    },
    {
      key: 'all',
      titleKey: 'studioEditor.modelAnim.textures.allTexturesHeader',
      items: ranked.filter((c) => c.tier === 'other')
    }
  ]
}

export function useTextureUvPicker(opts: {
  readonly projectId: () => string | null
  readonly activeFilePath: () => string | null | undefined
  readonly doc: () => SceneDocument | null
  readonly relatedAssets: () => readonly ModelContextRelatedAsset[]
}) {
  const { run } = useRequest()
  const query = ref('')
  const includeBasePacks = ref(false)
  const searchItems = ref<readonly AssetTextureSearchItem[]>([])
  const previews = createTexturePreviewCache(30)
  let searchTimer: ReturnType<typeof setTimeout> | null = null
  let searchSeq = 0

  const matchContext = computed(() =>
    buildModelMatchContext(opts.doc(), opts.activeFilePath(), opts.relatedAssets())
  )
  const rankedCandidates = computed(() =>
    rankTextureCandidates(searchItems.value, matchContext.value, query.value)
  )
  const candidateGroups = computed(() => buildCandidateGroups(rankedCandidates.value))

  async function runSearch(): Promise<void> {
    const pid = opts.projectId()
    if (!pid) return
    const seq = ++searchSeq
    const hints = extractModelNameHints(matchContext.value)
    const res = await run(() =>
      studioEditorApi.assetSearchTextures({
        projectId: pid,
        query: query.value.trim() || undefined,
        includeBasePacks: includeBasePacks.value,
        limit: 200,
        ...(hints.length > 0 ? { nameHints: hints } : {})
      })
    )
    if (res && seq === searchSeq) searchItems.value = res.items
  }

  function scheduleSearch(): void {
    if (searchTimer) clearTimeout(searchTimer)
    searchTimer = setTimeout(() => {
      searchTimer = null
      void runSearch()
    }, 150)
  }

  bindPickerWatchers({
    ...opts,
    includeBasePacks,
    query,
    rankedCandidates,
    previews,
    runSearch,
    scheduleSearch
  })
  onBeforeUnmount(() => {
    if (searchTimer) clearTimeout(searchTimer)
    previews.dispose()
  })

  return { query, includeBasePacks, rankedCandidates, candidateGroups, previews, runSearch }
}
