<script setup lang="ts">
/** 左侧节点树面板：合并可编辑节点与继承/展开只读子节点，支持拖拽重排/换父级、拖入 Agent 对话框与右键操作。 */
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { NButton, NDropdown, NInput, useMessage, type DropdownOption } from 'naive-ui'
import { ChevronsDownUp, ChevronsUpDown } from 'lucide-vue-next'
import type {
  JsonUiControlKind,
  JsonUiDiagnostic,
  JsonUiEditableNode,
  JsonUiMutationInput,
  JsonUiSceneNode
} from '../../../../../../../shared/dto/studio-editor'
import {
  AGENT_NODE_DRAG_MIME,
  type AgentDragNodePayload,
  type EditorAgentAttachment
} from '../../../agent/adapter'
import JsonUiNodeHoverPreview from './JsonUiNodeHoverPreview.vue'
import JsonUiNodeRow from './JsonUiNodeRow.vue'
import { findSceneNodeForTreePath, type AnchorBox } from './node-hover-card'
import {
  collectDisplayPaths,
  filterDisplayTree,
  formatControlTreePath,
  mergeDisplayTree,
  type TreeDisplayNode
} from './tree-display'
import { isScreenNodeType, type DraggingTreeNode } from './tree-dnd'
import { CONTROL_DRAG_MIME } from '../jsonui-shortcuts'

const props = defineProps<{
  readonly nodes: readonly JsonUiEditableNode[]
  readonly sceneNodes: readonly JsonUiSceneNode[]
  readonly activeFilePath: string | null
  readonly selectedPath: string | null
  readonly hasClipboard: boolean
  readonly diagnostics: readonly JsonUiDiagnostic[]
}>()

const emit = defineEmits<{
  select: [path: string | null]
  hover: [path: string | null]
  mutate: [mutation: JsonUiMutationInput]
  copy: [path: string]
  cut: [path: string]
  paste: [parentPath: string]
  sendToAgent: [attachment: EditorAgentAttachment, draft?: string]
}>()

const { t } = useI18n()
const message = useMessage()
const filter = ref('')
const expanded = ref<Set<string>>(new Set())
const scrollRef = ref<HTMLDivElement | null>(null)
const isRootDropOver = ref(false)
const draggingNode = ref<DraggingTreeNode | null>(null)
const ctxMenu = ref<{
  readonly node: TreeDisplayNode
  readonly x: number
  readonly y: number
} | null>(null)

const ctxOptions = computed<DropdownOption[]>(() => {
  const target = ctxMenu.value?.node
  if (!target) return []
  const base: DropdownOption[] = [
    { key: 'sendToAgent', label: t('studioEditor.agentChat.sendToAgent') },
    { key: 'copyPath', label: t('studioEditor.tree.copyPath') }
  ]
  if (!target.editable) return base
  return [
    ...base,
    { type: 'divider', key: 'd0' },
    { key: 'copy', label: t('studioEditor.tree.copy') },
    { key: 'cut', label: t('studioEditor.tree.cut') },
    { key: 'paste', label: t('studioEditor.tree.paste'), disabled: !props.hasClipboard },
    {
      key: 'duplicate',
      label: t('studioEditor.tree.duplicate'),
      disabled: target.type === 'screen'
    },
    { type: 'divider', key: 'd1' },
    { key: 'toggleVisible', label: t('studioEditor.tree.toggleVisible') },
    { key: 'delete', label: t('studioEditor.tree.delete') }
  ]
})

const HOVER_OPEN_DELAY_MS = 450
const previewTarget = ref<{ readonly node: TreeDisplayNode; readonly rect: AnchorBox } | null>(null)
let hoverTimer: ReturnType<typeof setTimeout> | null = null
let pendingHoverPath: string | null = null

function clearHoverPreview(): void {
  if (hoverTimer !== null) {
    clearTimeout(hoverTimer)
    hoverTimer = null
  }
  pendingHoverPath = null
  previewTarget.value = null
}

function onRowHoverEnter(node: TreeDisplayNode, rect: AnchorBox): void {
  if (draggingNode.value || ctxMenu.value) return
  clearHoverPreview()
  pendingHoverPath = node.path
  hoverTimer = setTimeout(() => {
    hoverTimer = null
    if (pendingHoverPath === node.path && !draggingNode.value && !ctxMenu.value) {
      previewTarget.value = { node, rect }
    }
  }, HOVER_OPEN_DELAY_MS)
}

function onRowHoverLeave(path: string): void {
  if (pendingHoverPath === path || previewTarget.value?.node.path === path) {
    clearHoverPreview()
  }
}

const previewSceneNode = computed(() =>
  previewTarget.value
    ? findSceneNodeForTreePath(previewTarget.value.node.path, props.sceneNodes)
    : null
)

onBeforeUnmount(clearHoverPreview)

function openContextMenu(node: TreeDisplayNode, x: number, y: number): void {
  clearHoverPreview()
  ctxMenu.value = { node, x, y }
}

function onContextAction(key: string): void {
  const target = ctxMenu.value?.node
  ctxMenu.value = null
  if (!target) return
  if (key === 'sendToAgent') {
    emit('sendToAgent', {
      id: `node:${target.path}`,
      kind: 'node',
      label: target.name,
      path: target.path,
      nodeType: target.type,
      detail: formatControlTreePath(target.path)
    })
    return
  }
  if (key === 'copyPath') {
    const relPath = formatControlTreePath(target.path)
    void navigator.clipboard.writeText(relPath)
    message.success(t('studioEditor.tree.copyPathCopied', { path: relPath }))
    return
  }
  if (key === 'copy') emit('copy', target.path)
  else if (key === 'cut') emit('cut', target.path)
  else if (key === 'paste') emit('paste', target.path)
  else if (key === 'duplicate') emit('mutate', { kind: 'duplicate', targetPath: target.path })
  else if (key === 'toggleVisible')
    emit('mutate', { kind: 'toggleVisible', targetPath: target.path })
  else if (key === 'delete') emit('mutate', { kind: 'delete', targetPath: target.path })
}

const displayTree = computed(() =>
  mergeDisplayTree(props.nodes, props.sceneNodes, props.activeFilePath)
)

watch(
  () => props.selectedPath,
  async (path) => {
    if (!path) return
    const segs = path.split('/').filter(Boolean)
    if (segs.length > 1) {
      const next = new Set(expanded.value)
      let cur = ''
      let changed = false
      for (const seg of segs.slice(0, -1)) {
        cur += `/${seg}`
        if (!next.has(cur)) {
          next.add(cur)
          changed = true
        }
      }
      if (changed) expanded.value = next
    }
    await nextTick()
    const el = scrollRef.value?.querySelector(`[data-node-path="${CSS.escape(path)}"]`)
    el?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }
)

const diagPaths = computed(() => new Set(props.diagnostics.map((d) => d.nodePath)))

const visibleNodes = computed(() =>
  filterDisplayTree(displayTree.value, filter.value.trim().toLowerCase())
)

function toggleExpand(path: string): void {
  const next = new Set(expanded.value)
  if (next.has(path)) next.delete(path)
  else next.add(path)
  expanded.value = next
}

function expandAll(): void {
  const next = new Set<string>()
  collectDisplayPaths(displayTree.value, next, false)
  expanded.value = next
}

function collapseAll(): void {
  expanded.value = new Set()
}

function onRootDragOver(e: DragEvent): void {
  const types = e.dataTransfer?.types
  if (!types) return
  if (types.includes(CONTROL_DRAG_MIME)) {
    e.preventDefault()
    e.dataTransfer.dropEffect = 'copy'
    isRootDropOver.value = true
    return
  }
  if (
    types.includes(AGENT_NODE_DRAG_MIME) &&
    draggingNode.value &&
    !isScreenNodeType(draggingNode.value.type)
  ) {
    e.preventDefault()
    e.dataTransfer.dropEffect = 'move'
    isRootDropOver.value = true
  }
}

function onRootDragLeave(e: DragEvent): void {
  const cur = e.currentTarget as HTMLElement | null
  if (cur && e.relatedTarget instanceof Node && cur.contains(e.relatedTarget)) return
  isRootDropOver.value = false
}

function onRootDrop(e: DragEvent): void {
  isRootDropOver.value = false
  if (!e.dataTransfer) return
  const raw = e.dataTransfer.getData(CONTROL_DRAG_MIME) as JsonUiControlKind | undefined
  if (raw) {
    e.preventDefault()
    const parentPath =
      raw === 'screen' || raw === 'base_screen' ? '/' : (props.nodes[0]?.path ?? '/')
    emit('mutate', { kind: 'add', parentPath, controlType: raw })
    return
  }
  const rawNode = e.dataTransfer.getData(AGENT_NODE_DRAG_MIME)
  if (!rawNode) return
  try {
    const dragged = JSON.parse(rawNode) as AgentDragNodePayload
    if (!dragged.editable || isScreenNodeType(dragged.type)) return
    e.preventDefault()
    emit('mutate', { kind: 'move', targetPath: dragged.path, newParentPath: '/' })
  } catch {
    // 忽略非结构化拖拽载荷
  }
}
</script>

<template>
  <div class="tree">
    <div class="tree__bar">
      <NInput
        v-model:value="filter"
        size="small"
        clearable
        :placeholder="t('studioEditor.tree.search')"
      />
      <NButton
        size="small"
        quaternary
        class="tree__icon-btn"
        :aria-label="t('studioEditor.tree.expandAll')"
        @click="expandAll"
      >
        <template #icon><ChevronsUpDown :size="13" /></template>
      </NButton>
      <NButton
        size="small"
        quaternary
        class="tree__icon-btn"
        :aria-label="t('studioEditor.tree.collapseAll')"
        @click="collapseAll"
      >
        <template #icon><ChevronsDownUp :size="13" /></template>
      </NButton>
    </div>

    <div
      ref="scrollRef"
      class="tree__scroll"
      :class="{ 'tree__scroll--dropping': isRootDropOver }"
      @click.self="emit('select', null)"
      @mouseleave="clearHoverPreview"
      @scroll.passive="clearHoverPreview"
      @dragover.self="onRootDragOver"
      @dragleave="onRootDragLeave"
      @drop.self="onRootDrop"
    >
      <JsonUiNodeRow
        v-for="(node, idx) in visibleNodes"
        :key="node.path"
        :node="node"
        :depth="0"
        :sibling-index="idx"
        parent-path="/"
        :selected-path="selectedPath"
        :dragging-node="draggingNode"
        :expanded-set="expanded"
        :filter="filter.trim()"
        :diag-paths="diagPaths"
        @select="
          (p) => {
            clearHoverPreview()
            emit('select', p)
          }
        "
        @hover="(p) => emit('hover', p)"
        @hover-enter="onRowHoverEnter"
        @hover-leave="onRowHoverLeave"
        @toggle-expand="toggleExpand"
        @add-child="
          (parentPath, controlType) => emit('mutate', { kind: 'add', parentPath, controlType })
        "
        @move-node="
          (targetPath, newParentPath, index) =>
            emit('mutate', { kind: 'move', targetPath, newParentPath, index })
        "
        @node-drag-start="
          (n) => {
            clearHoverPreview()
            draggingNode = n
          }
        "
        @node-drag-end="draggingNode = null"
        @rename="(targetPath, nextName) => emit('mutate', { kind: 'rename', targetPath, nextName })"
        @duplicate="(targetPath) => emit('mutate', { kind: 'duplicate', targetPath })"
        @delete="(targetPath) => emit('mutate', { kind: 'delete', targetPath })"
        @toggle-visible="(targetPath) => emit('mutate', { kind: 'toggleVisible', targetPath })"
        @context-menu="openContextMenu"
      />
    </div>

    <JsonUiNodeHoverPreview
      :node="previewTarget?.node ?? null"
      :scene-node="previewSceneNode"
      :anchor-rect="previewTarget?.rect ?? null"
    />

    <NDropdown
      placement="bottom-start"
      trigger="manual"
      :show="ctxMenu !== null"
      :x="ctxMenu?.x ?? 0"
      :y="ctxMenu?.y ?? 0"
      :options="ctxOptions"
      @select="(k) => onContextAction(String(k))"
      @clickoutside="ctxMenu = null"
    />
  </div>
</template>

<style scoped>
.tree {
  flex: 1;
  width: 100%;
  background: var(--nw-bg-panel);
  display: flex;
  flex-direction: column;
  min-height: 0;
}
.tree__bar {
  padding: 8px 10px;
  border-bottom: 1px solid var(--nw-border);
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}
.tree__icon-btn {
  width: 28px;
  height: 28px;
  padding: 0;
  flex-shrink: 0;
}
.tree__scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 8px;
  transition: background-color var(--nw-dur-fast) var(--nw-ease);
}
.tree__scroll--dropping {
  background: color-mix(in srgb, var(--nw-primary) 10%, transparent);
  outline: 1px dashed var(--nw-primary);
  outline-offset: -3px;
}
</style>
