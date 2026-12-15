<script setup lang="ts">
/** 声明式项目与资产节点桥接：按需经受控通道拉取项目摘要、资产列表及可见光栅缩略图。 */
import { computed, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { isOk, type Failure } from '@workbench/shared'
import { NAlert } from 'naive-ui'
import type {
  DeclarativeAssetGridNode,
  DeclarativeProjectCardNode,
  DeclarativeProjectPickerNode,
  PluginProjectAssetEntry,
  ProjectSnapshot
} from '@workbench/plugin-contract'
import EmptyState from '../../components/base/EmptyState.vue'
import LoadingSkeleton from '../../components/base/LoadingSkeleton.vue'
import PluginAssetGrid from '../../components/domain/PluginAssetGrid.vue'
import PluginProjectCard from '../../components/domain/PluginProjectCard.vue'
import PluginProjectPicker from '../../components/domain/PluginProjectPicker.vue'
import { useRequest } from '../../composables/use-request'
import { pluginsApi } from './plugins-api'

type BridgeNode =
  DeclarativeProjectPickerNode | DeclarativeProjectCardNode | DeclarativeAssetGridNode

const props = defineProps<{
  node: BridgeNode
  pluginId: string
  viewId: string
  busy?: boolean
}>()

const emit = defineEmits<{
  action: [action: string, payload?: unknown]
}>()

const { t } = useI18n()
const { failureText } = useRequest()

const RASTER_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp'])
const MEDIA_CONCURRENCY = 6

const projects = shallowRef<readonly ProjectSnapshot[]>([])
const projectSnapshot = shallowRef<ProjectSnapshot | null>(null)
const assets = shallowRef<readonly PluginProjectAssetEntry[]>([])
const mediaUrls = ref<Record<string, string>>({})
const loading = ref(false)
const permissionDenied = ref(false)
const errorText = ref<string | null>(null)
const selectedProjectId = ref<string | null>(null)
const selectedAssetPath = ref<string | null>(null)

const pendingMedia = new Set<string>()
let loadGen = 0
let mediaGen = 0

function resetErrors(): void {
  permissionDenied.value = false
  errorText.value = null
}

function handleFailure(failure: Failure): void {
  if (failure.code === 'plugin_permission_denied') {
    permissionDenied.value = true
    return
  }
  errorText.value = failureText(failure) ?? t('plugins.declarative.loadFailed')
}

async function loadPicker(gen: number): Promise<void> {
  const res = await pluginsApi.projectList(props.pluginId)
  if (gen !== loadGen) return
  loading.value = false
  if (isOk(res)) projects.value = res.value
  else handleFailure(res)
}

async function loadCard(projectId: string, gen: number): Promise<void> {
  const res = await pluginsApi.projectSnapshot(props.pluginId, projectId)
  if (gen !== loadGen) return
  loading.value = false
  if (isOk(res)) projectSnapshot.value = res.value
  else handleFailure(res)
}

async function loadAssetGrid(node: DeclarativeAssetGridNode, gen: number): Promise<void> {
  const res = await pluginsApi.projectAssets({
    pluginId: props.pluginId,
    projectId: node.projectId,
    filter: {
      categories: node.categories,
      limit: node.maxItems ?? 200
    }
  })
  if (gen !== loadGen) return
  loading.value = false
  if (isOk(res)) assets.value = res.value
  else handleFailure(res)
}

function syncNodeSelection(node: BridgeNode): void {
  if (node.type === 'projectPicker') {
    selectedProjectId.value = node.selectedProjectId ?? null
  } else if (node.type === 'assetGrid') {
    selectedAssetPath.value = node.selectedPath ?? null
  }
}

const loadSignature = computed(() => {
  const n = props.node
  if (n.type === 'projectPicker') return `${props.pluginId}:picker`
  if (n.type === 'projectCard') return `${props.pluginId}:card:${n.projectId}`
  const cats = n.categories?.join(',') ?? ''
  return `${props.pluginId}:assets:${n.projectId}:${cats}:${n.maxItems ?? 200}`
})

watch(
  () => props.node,
  (node) => syncNodeSelection(node),
  { immediate: true }
)

watch(
  loadSignature,
  () => {
    const gen = ++loadGen
    mediaGen += 1
    pendingMedia.clear()
    mediaUrls.value = {}
    resetErrors()
    loading.value = true
    const n = props.node
    if (n.type === 'projectPicker') {
      void loadPicker(gen)
    } else if (n.type === 'projectCard') {
      projectSnapshot.value = null
      void loadCard(n.projectId, gen)
    } else {
      assets.value = []
      void loadAssetGrid(n, gen)
    }
  },
  { immediate: true }
)

async function resolveOneMedia(
  projectId: string,
  relativePath: string,
  gen: number
): Promise<void> {
  try {
    const res = await pluginsApi.projectAssetMedia({
      pluginId: props.pluginId,
      projectId,
      relativePath,
      viewId: props.viewId
    })
    if (gen !== mediaGen) return
    if (!isOk(res)) {
      if (res.code === 'plugin_permission_denied') permissionDenied.value = true
      return
    }
    if (res.value && res.value.startsWith('nw-media://')) {
      mediaUrls.value = { ...mediaUrls.value, [relativePath]: res.value }
    }
  } finally {
    pendingMedia.delete(relativePath)
  }
}

async function resolveVisibleThumbnails(
  visible: readonly PluginProjectAssetEntry[]
): Promise<void> {
  if (props.node.type !== 'assetGrid' || props.node.showPreview === false) return
  if (permissionDenied.value) return
  const projectId = props.node.projectId
  const gen = mediaGen
  const queue = visible.filter((item) => {
    if (!RASTER_EXTS.has(item.ext.toLowerCase())) return false
    if (item.relativePath in mediaUrls.value || pendingMedia.has(item.relativePath)) return false
    pendingMedia.add(item.relativePath)
    return true
  })
  for (let i = 0; i < queue.length; i += MEDIA_CONCURRENCY) {
    if (gen !== mediaGen || permissionDenied.value) return
    const batch = queue.slice(i, i + MEDIA_CONCURRENCY)
    await Promise.all(batch.map((item) => resolveOneMedia(projectId, item.relativePath, gen)))
  }
}

function handlePickerSelect(projectId: string | null): void {
  if (props.node.type !== 'projectPicker') return
  selectedProjectId.value = projectId
  emit('action', props.node.action, { projectId })
}

function handleCardAction(projectId: string): void {
  if (props.node.type !== 'projectCard' || !props.node.action) return
  emit('action', props.node.action, { projectId })
}

function handleAssetSelect(asset: PluginProjectAssetEntry): void {
  if (props.node.type !== 'assetGrid') return
  selectedAssetPath.value = asset.relativePath
  if (props.node.action) {
    emit('action', props.node.action, {
      projectId: props.node.projectId,
      relativePath: asset.relativePath,
      asset
    })
  }
}
</script>

<template>
  <NAlert
    v-if="permissionDenied"
    type="warning"
    :title="t('plugins.projectBridge.permissionDeniedTitle')"
  >
    {{ t('plugins.projectBridge.permissionDeniedDesc') }}
  </NAlert>
  <NAlert v-else-if="errorText" type="error" :title="t('plugins.declarative.loadFailed')">
    {{ errorText }}
  </NAlert>
  <PluginProjectPicker
    v-else-if="node.type === 'projectPicker'"
    :projects="projects"
    :model-value="selectedProjectId"
    :label="node.label"
    :placeholder="node.placeholder"
    :filter-kinds="node.filterKinds"
    :allow-clear="node.allowClear ?? true"
    :loading="loading"
    :disabled="busy"
    @update:model-value="handlePickerSelect"
  />
  <template v-else-if="node.type === 'projectCard'">
    <LoadingSkeleton v-if="loading && !projectSnapshot" :count="1" :height="76" />
    <EmptyState
      v-else-if="!projectSnapshot"
      :title="t('plugins.projectBridge.projectMissing', { projectId: node.projectId })"
    />
    <PluginProjectCard
      v-else
      :project="projectSnapshot"
      :title="node.title"
      :subtitle="node.subtitle"
      :show-packs="node.showPacks ?? true"
      :show-path="node.showPath ?? false"
      :show-action="Boolean(node.action)"
      :action-label="node.actionLabel"
      :busy="busy"
      @action="handleCardAction"
    />
  </template>
  <PluginAssetGrid
    v-else
    :assets="assets"
    :media-urls="mediaUrls"
    :categories="node.categories"
    :selected-path="selectedAssetPath"
    :columns="node.columns"
    :show-filter="node.showFilter ?? true"
    :show-preview="node.showPreview ?? true"
    :loading="loading"
    @select="handleAssetSelect"
    @visible-change="resolveVisibleThumbnails"
  />
</template>
