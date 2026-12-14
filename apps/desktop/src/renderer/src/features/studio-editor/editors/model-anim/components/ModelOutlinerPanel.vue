<script setup lang="ts">
/** 模型大纲面板：筛选、单按钮新建菜单、层级折叠、多选与快捷行操作。 */
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { NButton, NDropdown, NInput, type DropdownOption } from 'naive-ui'
import { Plus } from 'lucide-vue-next'
import {
  supportsNodeKind,
  type ModelFormatProfile,
  type SceneDocument
} from '@workbench/mc-model-anim-engine'
import ModelOutlinerRow from './ModelOutlinerRow.vue'
import {
  addSceneNode,
  collectAncestorIds,
  collectContainerIds,
  deleteSceneNode,
  filterOutlinerTree,
  isVirtualOutlinerNode,
  renameSceneNode,
  resolveRangeSelection,
  toggleSceneNodeLocked,
  toggleSceneNodeVisible,
  type FlatOutlinerItem
} from './outliner-ops'

const props = withDefaults(
  defineProps<{
    readonly doc: SceneDocument | null
    readonly profile: ModelFormatProfile | null
    readonly selectedIds: readonly string[]
    readonly readonly?: boolean
  }>(),
  { readonly: false }
)

const emit = defineEmits<{
  select: [ids: readonly string[]]
  commit: [nextDoc: SceneDocument, selectedPath?: string | null]
}>()

const { t } = useI18n()
const query = ref('')
const anchorId = ref<string | null>(null)
const expandedIds = ref<Set<string>>(new Set())

const ADD_KIND_LABELS: ReadonlyArray<{
  readonly kind: 'group' | 'cube' | 'locator' | 'null_object' | 'bounding_box'
  readonly key: string
}> = [
  { kind: 'group', key: 'studioEditor.modelAnim.outliner.addGroup' },
  { kind: 'cube', key: 'studioEditor.modelAnim.outliner.addCube' },
  { kind: 'locator', key: 'studioEditor.modelAnim.outliner.addLocator' },
  { kind: 'null_object', key: 'studioEditor.modelAnim.outliner.addNull' },
  { kind: 'bounding_box', key: 'studioEditor.modelAnim.outliner.addBbox' }
]

watch(
  () => props.doc,
  (doc, prevDoc) => {
    if (!doc) {
      expandedIds.value = new Set()
      return
    }
    if (!prevDoc || doc.rootNodes !== prevDoc.rootNodes) {
      const next = new Set(expandedIds.value)
      for (const cid of collectContainerIds(doc)) next.add(cid)
      expandedIds.value = next
    }
  },
  { immediate: true }
)

watch(
  () => props.selectedIds,
  (ids) => {
    const ancestors = collectAncestorIds(props.doc, ids)
    if (ancestors.length === 0) return
    const next = new Set(expandedIds.value)
    let added = false
    for (const id of ancestors) {
      if (!next.has(id)) {
        next.add(id)
        added = true
      }
    }
    if (added) expandedIds.value = next
  }
)

const items = computed(() => {
  const doc = props.doc
  const raw = filterOutlinerTree(doc, query.value, expandedIds.value)
  if (!doc) return raw
  return raw.map((item) =>
    item.isVirtual || isVirtualOutlinerNode(doc, item, props.readonly)
      ? { ...item, isVirtual: true }
      : item
  )
})

const addOptions = computed<DropdownOption[]>(() =>
  ADD_KIND_LABELS.filter((entry) =>
    props.profile ? supportsNodeKind(props.profile, entry.kind) : false
  ).map((entry) => ({ label: t(entry.key), key: entry.kind }))
)

function handleAddSelect(key: string | number): void {
  if (props.readonly || !props.doc || !props.profile) return
  const kind = String(key) as 'group' | 'cube' | 'locator' | 'null_object' | 'bounding_box'
  const res = addSceneNode(props.doc, props.profile, {
    kind,
    selectedId: props.selectedIds[0] ?? null
  })
  if (!res) return
  if (kind === 'group') expandedIds.value = new Set([...expandedIds.value, res.addedId])
  emit('select', [res.addedId])
  emit('commit', res.doc, res.addedId)
}

function toggleExpand(id: string): void {
  const next = new Set(expandedIds.value)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  expandedIds.value = next
}

function handleRowClick(item: FlatOutlinerItem, e: MouseEvent): void {
  if (e.shiftKey) {
    const range = resolveRangeSelection(
      items.value,
      anchorId.value ?? props.selectedIds[0] ?? null,
      item.id
    )
    emit('select', range.length > 0 ? range : [item.id])
    return
  }
  anchorId.value = item.id
  if (e.ctrlKey || e.metaKey) {
    const exists = props.selectedIds.includes(item.id)
    const next = exists
      ? props.selectedIds.filter((id) => id !== item.id)
      : [...props.selectedIds, item.id]
    emit('select', next)
    return
  }
  emit('select', [item.id])
}

function commitRename(id: string, nextName: string): void {
  if (props.readonly || !props.doc) return
  const next = renameSceneNode(props.doc, id, nextName)
  if (next !== props.doc) emit('commit', next, id)
}

function handleToggleLock(id: string): void {
  if (!props.readonly && props.doc) emit('commit', toggleSceneNodeLocked(props.doc, id), id)
}

function handleToggleVisible(id: string): void {
  if (!props.readonly && props.doc) emit('commit', toggleSceneNodeVisible(props.doc, id), id)
}

function handleDeleteNode(id: string): void {
  if (!props.readonly && props.doc) emit('commit', deleteSceneNode(props.doc, id), null)
}

function isExpanded(id: string): boolean {
  return Boolean(query.value.trim()) || expandedIds.value.has(id)
}
</script>

<template>
  <div class="outliner">
    <div class="outliner__bar">
      <NInput
        v-model:value="query"
        size="small"
        clearable
        class="outliner__search"
        :placeholder="t('studioEditor.modelAnim.outliner.search')"
      />
      <NDropdown
        trigger="click"
        placement="bottom-end"
        :options="addOptions"
        :disabled="readonly || addOptions.length === 0 || !doc"
        @select="handleAddSelect"
      >
        <NButton
          size="small"
          secondary
          class="outliner__add-btn"
          :disabled="readonly || addOptions.length === 0 || !doc"
          :aria-label="t('studioEditor.modelAnim.outliner.addTitle')"
        >
          <template #icon><Plus :size="14" /></template>
        </NButton>
      </NDropdown>
    </div>

    <div v-if="items.length > 0" class="outliner__list">
      <ModelOutlinerRow
        v-for="item in items"
        :key="item.id"
        :item="item"
        :selected="selectedIds.includes(item.id)"
        :primary-selected="selectedIds[0] === item.id"
        :expanded="isExpanded(item.id)"
        :readonly="readonly"
        @row-click="handleRowClick"
        @toggle-expand="toggleExpand"
        @rename="commitRename"
        @toggle-lock="handleToggleLock"
        @toggle-visible="handleToggleVisible"
        @delete="handleDeleteNode"
      />
    </div>
    <p v-else class="outliner__empty">
      {{ t('studioEditor.modelAnim.outliner.empty') }}
    </p>
  </div>
</template>

<style scoped>
.outliner {
  flex: 1;
  width: 100%;
  background: var(--nw-bg-panel);
  min-height: 0;
  display: flex;
  flex-direction: column;
}
.outliner__bar {
  padding: 8px 10px;
  border-bottom: 1px solid var(--nw-border);
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}
.outliner__search {
  flex: 1;
  min-width: 0;
}
.outliner__add-btn {
  width: 28px;
  height: 28px;
  padding: 0;
  flex-shrink: 0;
}
.outliner__list {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 8px;
  display: flex;
  flex-direction: column;
}
.outliner__empty {
  margin: 28px 16px;
  text-align: center;
  font-size: var(--nw-fs-sm);
  color: var(--nw-text-3);
}
</style>
