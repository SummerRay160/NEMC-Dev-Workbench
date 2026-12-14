<script setup lang="ts">
/** 底部停靠抽屉：支持按类型/按目录双视图浏览项目资源、右键文件菜单与静态诊断联动。 */
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { NButton, NDropdown, NInput, NTag } from 'naive-ui'
import { AlertTriangle, FolderOpen, Plus } from 'lucide-vue-next'
import type { JsonUiDiagnostic, ProjectAssetEntry } from '../../../../../shared/dto/studio-editor'
import type { EditorAgentAttachment } from '../agent/session/editor-agent-adapter'
import {
  buildFileMenuOptions,
  matchesCategoryFilter,
  matchesDirectory,
  textureRefOf,
  type AssetBrowseMode,
  type AssetFilterCat
} from './asset-drawer-tree'
import StudioAssetFileGrid from './StudioAssetFileGrid.vue'
import StudioAssetSidebar from './StudioAssetSidebar.vue'
import StudioDiagnosticsList from './StudioDiagnosticsList.vue'

type DrawerTab = 'assets' | 'diagnostics'

const props = defineProps<{
  readonly projectFiles: readonly ProjectAssetEntry[]
  readonly diagnostics: readonly JsonUiDiagnostic[]
  readonly activeFilePath: string | null
  readonly workspaceMode?: boolean
  readonly initialCategory?: AssetFilterCat
}>()

const emit = defineEmits<{
  openFile: [filePath: string]
  revealFile: [filePath: string]
  openExternal: [filePath: string]
  openLauncher: []
  selectNode: [nodePath: string]
  sendToAgent: [attachment: EditorAgentAttachment, draft?: string]
}>()

const { t } = useI18n()
const activeTab = ref<DrawerTab>('assets')
const browseMode = ref<AssetBrowseMode>('type')
const category = ref<AssetFilterCat>(props.initialCategory ?? 'all')
const selectedDir = ref('')
const query = ref('')

watch(
  () => props.initialCategory,
  (next) => {
    if (next) {
      browseMode.value = 'type'
      category.value = next
    }
  }
)
const menuState = ref<{
  readonly show: boolean
  readonly x: number
  readonly y: number
  readonly file: ProjectAssetEntry | null
}>({ show: false, x: 0, y: 0, file: null })

const filteredFiles = computed(() => {
  const q = query.value.trim().toLowerCase()
  return props.projectFiles.filter((f) => {
    if (browseMode.value === 'type' && !matchesCategoryFilter(f, category.value)) {
      return false
    }
    if (browseMode.value === 'dir' && !matchesDirectory(f.dir, selectedDir.value)) return false
    if (!q) return true
    return f.relativePath.toLowerCase().includes(q) || f.name.toLowerCase().includes(q)
  })
})

const filterResetKey = computed(
  () => `${browseMode.value}|${category.value}|${selectedDir.value}|${query.value}`
)

const menuOptions = computed(() => buildFileMenuOptions(menuState.value.file, t))

function openContextMenu(file: ProjectAssetEntry, e: MouseEvent): void {
  menuState.value = { show: true, x: e.clientX, y: e.clientY, file }
}

function handleMenuSelect(key: string): void {
  const file = menuState.value.file
  menuState.value = { ...menuState.value, show: false }
  if (!file) return
  if (key === 'openEditor') emit('openFile', file.filePath)
  else if (key === 'sendToAgent') {
    emit('sendToAgent', {
      id: `file:${file.relativePath}`,
      kind: 'file',
      label: file.name,
      relativePath: file.relativePath
    })
  } else if (key === 'openExternal') emit('openExternal', file.filePath)
  else if (key === 'reveal') emit('revealFile', file.filePath)
  else if (key === 'copyRelPath') void navigator.clipboard?.writeText(file.relativePath)
  else if (key === 'copyTex') {
    const refPath = textureRefOf(file.relativePath)
    if (refPath) void navigator.clipboard?.writeText(refPath)
  }
}
</script>

<template>
  <div class="drawer">
    <div class="drawer__toolbar">
      <div class="drawer__tabs">
        <button
          type="button"
          class="drawer__tab"
          :class="{ 'drawer__tab--active': activeTab === 'assets' }"
          @click="activeTab = 'assets'"
        >
          <FolderOpen :size="13" />
          <span>{{ t('studioEditor.drawer.assets') }}</span>
          <NTag size="small" :bordered="false">{{ projectFiles.length }}</NTag>
        </button>

        <button
          v-if="!workspaceMode"
          type="button"
          class="drawer__tab"
          :class="{ 'drawer__tab--active': activeTab === 'diagnostics' }"
          @click="activeTab = 'diagnostics'"
        >
          <AlertTriangle :size="13" />
          <span>{{ t('studioEditor.drawer.diagnostics') }}</span>
          <NTag
            size="small"
            :bordered="false"
            :type="diagnostics.length > 0 ? 'warning' : 'default'"
          >
            {{ diagnostics.length }}
          </NTag>
        </button>
      </div>

      <div v-if="activeTab === 'assets'" class="drawer__controls">
        <div class="mode-switch">
          <button
            type="button"
            class="mode-switch__btn"
            :class="{ 'mode-switch__btn--active': browseMode === 'type' }"
            @click="browseMode = 'type'"
          >
            {{ t('studioEditor.drawer.viewByType') }}
          </button>
          <button
            type="button"
            class="mode-switch__btn"
            :class="{ 'mode-switch__btn--active': browseMode === 'dir' }"
            @click="browseMode = 'dir'"
          >
            {{ t('studioEditor.drawer.viewByDir') }}
          </button>
        </div>

        <NInput
          v-model:value="query"
          size="small"
          clearable
          class="drawer__search"
          :placeholder="t('studioEditor.drawer.searchFiles')"
        />
        <NButton
          size="small"
          type="primary"
          :secondary="!workspaceMode"
          @click="emit('openLauncher')"
        >
          <template #icon><Plus :size="12" /></template>
          {{ t('studioEditor.drawer.newAsset') }}
        </NButton>
      </div>
    </div>

    <Transition name="nw-fade" mode="out-in">
      <div v-if="activeTab === 'assets'" key="assets" class="drawer__assets">
        <StudioAssetSidebar
          :mode="browseMode"
          :category="category"
          :selected-dir="selectedDir"
          :project-files="projectFiles"
          @update:category="(v) => (category = v)"
          @update:selected-dir="(v) => (selectedDir = v)"
        />

        <StudioAssetFileGrid
          :files="filteredFiles"
          :active-file-path="activeFilePath"
          :reset-key="filterResetKey"
          @open-file="(fp) => emit('openFile', fp)"
          @context-menu="openContextMenu"
        />
      </div>

      <StudioDiagnosticsList
        v-else
        key="diagnostics"
        :diagnostics="diagnostics"
        @select-node="(np) => emit('selectNode', np)"
        @send-to-agent="(att, draft) => emit('sendToAgent', att, draft)"
      />
    </Transition>

    <NDropdown
      placement="bottom-start"
      trigger="manual"
      :x="menuState.x"
      :y="menuState.y"
      :options="menuOptions"
      :show="menuState.show"
      @clickoutside="menuState = { ...menuState, show: false }"
      @select="(k) => handleMenuSelect(String(k))"
    />
  </div>
</template>

<style scoped>
.drawer {
  display: flex;
  flex-direction: column;
  min-width: 0;
  flex: 1;
  min-height: 0;
  background: var(--nw-bg-panel);
}
.drawer__toolbar {
  height: 42px;
  padding: 0 var(--nw-sp-3);
  border-bottom: 1px solid var(--nw-border);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--nw-sp-2);
  flex-shrink: 0;
  overflow-x: auto;
  overflow-y: hidden;
  scrollbar-width: none;
}
.drawer__toolbar::-webkit-scrollbar {
  display: none;
}
.drawer__tabs,
.drawer__controls {
  display: flex;
  align-items: center;
  gap: 5px;
  flex-shrink: 0;
  white-space: nowrap;
}
.drawer__tab,
.mode-switch__btn {
  white-space: nowrap;
  flex-shrink: 0;
  cursor: pointer;
  background: transparent;
  transition:
    background-color var(--nw-dur-fast) var(--nw-ease),
    color var(--nw-dur-fast) var(--nw-ease),
    border-color var(--nw-dur-fast) var(--nw-ease);
}
.drawer__tab {
  height: 28px;
  padding: 0 10px;
  border: 1px solid transparent;
  border-radius: var(--nw-radius-sm);
  color: var(--nw-text-2);
  font-size: var(--nw-fs-sm);
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.drawer__tab:hover,
.drawer__tab--active,
.mode-switch__btn--active {
  background: var(--nw-bg-raised);
  color: var(--nw-text);
}
.drawer__tab--active {
  border-color: var(--nw-border);
  font-weight: 600;
}
.mode-switch {
  display: inline-flex;
  padding: 2px;
  border-radius: var(--nw-radius-sm);
  background: var(--nw-bg-base);
  border: 1px solid var(--nw-border);
  flex-shrink: 0;
}
.mode-switch__btn {
  height: 24px;
  padding: 0 9px;
  border: none;
  border-radius: 2px;
  color: var(--nw-text-3);
  font-size: var(--nw-fs-xs);
}
.mode-switch__btn--active {
  font-weight: 600;
}
.drawer__search {
  width: 186px;
  flex-shrink: 0;
}
.drawer__assets {
  flex: 1;
  min-height: 0;
  display: flex;
  overflow: hidden;
}
</style>
