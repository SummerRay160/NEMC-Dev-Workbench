<script setup lang="ts">
/** 节点树单行（递归渲染子节点）：支持拖拽重排/换父级、拖进 Agent 对话框引用与只读继承醒目标记。 */
import { computed, nextTick, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { ChevronRight, Lock } from 'lucide-vue-next'
import type { JsonUiControlKind } from '../../../../../../../shared/dto/studio-editor'
import { AGENT_NODE_DRAG_MIME } from '../../../agent/adapter'
import JsonUiNodeRowOps from './JsonUiNodeRowOps.vue'
import type { AnchorBox } from './node-hover-card'
import { formatControlTreePath, type TreeDisplayNode } from './tree-display'
import {
  canAcceptNodeDrop,
  parseRowDropResult,
  resolveRowDropPosition,
  writeNodeDragData,
  type DraggingTreeNode,
  type NodeDropPosition
} from './tree-dnd'
import { CONTROL_DRAG_MIME } from '../jsonui-shortcuts'

defineOptions({ name: 'JsonUiNodeRow' })

const props = defineProps<{
  readonly node: TreeDisplayNode
  readonly depth: number
  readonly siblingIndex: number
  readonly parentPath: string
  readonly selectedPath: string | null
  readonly draggingNode: DraggingTreeNode | null
  readonly expandedSet: ReadonlySet<string>
  readonly filter: string
  readonly diagPaths: ReadonlySet<string>
}>()

const emit = defineEmits<{
  select: [path: string]
  hover: [path: string | null]
  hoverEnter: [node: TreeDisplayNode, rect: AnchorBox]
  hoverLeave: [path: string]
  toggleExpand: [path: string]
  addChild: [parentPath: string, kind: JsonUiControlKind]
  moveNode: [targetPath: string, newParentPath: string, index?: number]
  nodeDragStart: [node: DraggingTreeNode]
  nodeDragEnd: []
  rename: [path: string, nextName: string]
  duplicate: [path: string]
  delete: [path: string]
  toggleVisible: [path: string]
  contextMenu: [node: TreeDisplayNode, x: number, y: number]
}>()

const { t } = useI18n()
const editing = ref(false)
const hovered = ref(false)
const dropPos = ref<NodeDropPosition | null>(null)
const draftName = ref('')
const inputRef = ref<HTMLInputElement | null>(null)

const hasChildren = computed(() => props.node.children.length > 0)
const isScreen = computed(() => props.node.type === 'screen')
const badgeText = computed(() =>
  props.node.type === 'screen' && props.node.inheritsBaseScreen ? 'base_screen' : props.node.type
)
const expanded = computed(() => Boolean(props.filter) || props.expandedSet.has(props.node.path))
const showOps = computed(
  () => props.node.editable && (props.selectedPath === props.node.path || hovered.value)
)

function onRowMouseEnter(e: MouseEvent): void {
  hovered.value = true
  emit('hover', props.node.path)
  const el = e.currentTarget as HTMLElement | null
  if (!el) return
  const r = el.getBoundingClientRect()
  emit('hoverEnter', props.node, { left: r.left, right: r.right, top: r.top, bottom: r.bottom })
}

function onRowMouseLeave(): void {
  hovered.value = false
  emit('hover', null)
  emit('hoverLeave', props.node.path)
}

function onRowDragStart(e: DragEvent): void {
  if (editing.value || !e.dataTransfer) {
    e.preventDefault()
    return
  }
  const dragNode = writeNodeDragData(e.dataTransfer, {
    path: props.node.path,
    name: props.node.name,
    type: badgeText.value,
    editable: props.node.editable,
    displayPath: formatControlTreePath(props.node.path)
  })
  if (dragNode) emit('nodeDragStart', dragNode)
}

function onRowDragOver(e: DragEvent): void {
  const types = e.dataTransfer?.types
  if (!types) return
  if (props.node.editable && types.includes(CONTROL_DRAG_MIME)) {
    e.preventDefault()
    e.stopPropagation()
    e.dataTransfer.dropEffect = 'copy'
    dropPos.value = 'inside'
    return
  }
  if (
    types.includes(AGENT_NODE_DRAG_MIME) &&
    canAcceptNodeDrop(props.node.editable, props.node.path, props.draggingNode)
  ) {
    e.preventDefault()
    e.stopPropagation()
    e.dataTransfer.dropEffect = 'move'
    dropPos.value = resolveRowDropPosition(e, props.parentPath)
  }
}

function onRowDrop(e: DragEvent): void {
  const pos = dropPos.value ?? 'inside'
  dropPos.value = null
  const result = parseRowDropResult({
    e,
    targetPath: props.node.path,
    targetEditable: props.node.editable,
    parentPath: props.parentPath,
    siblingIndex: props.siblingIndex,
    pos
  })
  if (!result) return
  e.preventDefault()
  e.stopPropagation()
  if (result.kind === 'add') emit('addChild', result.parentPath, result.controlType)
  else emit('moveNode', result.targetPath, result.newParentPath, result.index)
}

async function beginRename(): Promise<void> {
  if (!props.node.editable) return
  editing.value = true
  draftName.value = props.node.name
  await nextTick()
  inputRef.value?.focus()
  inputRef.value?.select()
}

function finishRename(): void {
  if (!editing.value) return
  editing.value = false
  const clean = draftName.value.trim()
  if (clean && clean !== props.node.name) emit('rename', props.node.path, clean)
}
</script>

<template>
  <div>
    <div
      class="row"
      :class="{
        'row--selected': selectedPath === node.path,
        'row--readonly': !node.editable,
        'row--hidden': !node.visible,
        'row--drop-inside': dropPos === 'inside',
        'row--drop-before': dropPos === 'before',
        'row--drop-after': dropPos === 'after'
      }"
      :draggable="!editing"
      :data-node-path="node.path"
      :style="{ paddingLeft: `${6 + depth * 14}px` }"
      @click="emit('select', node.path)"
      @contextmenu.prevent.stop="
        (e) => {
          emit('select', node.path)
          emit('contextMenu', node, e.clientX, e.clientY)
        }
      "
      @mouseenter="onRowMouseEnter"
      @mouseleave="onRowMouseLeave"
      @dragstart="onRowDragStart"
      @dragend="
        () => {
          dropPos = null
          emit('nodeDragEnd')
        }
      "
      @dragover="onRowDragOver"
      @dragleave="dropPos = null"
      @drop="onRowDrop"
    >
      <button
        type="button"
        class="row__chev"
        :class="{ 'row__chev--leaf': !hasChildren, 'row__chev--open': expanded }"
        @click.stop="emit('toggleExpand', node.path)"
      >
        <ChevronRight :size="12" class="row__chev-ico" />
      </button>
      <span class="row__badge" :class="{ 'row__badge--readonly': !node.editable }">
        {{ badgeText }}
      </span>
      <input
        v-if="editing"
        ref="inputRef"
        v-model="draftName"
        class="row__input"
        @click.stop
        @blur="finishRename"
        @keydown.enter="finishRename"
        @keydown.escape="editing = false"
      />
      <span v-else class="row__name" @dblclick.stop="beginRename">{{ node.name }}</span>
      <span v-if="!node.editable" class="row__ro-tag">
        <Lock :size="10" />
        <span>{{ t('studioEditor.tree.readOnlyBadge') }}</span>
      </span>
      <span v-if="diagPaths.has(node.path)" class="row__warn" />
      <Transition name="nw-fade">
        <JsonUiNodeRowOps
          v-if="showOps"
          :visible="node.visible"
          :is-screen="isScreen"
          @toggle-visible="emit('toggleVisible', node.path)"
          @duplicate="emit('duplicate', node.path)"
          @delete="emit('delete', node.path)"
        />
      </Transition>
    </div>

    <Transition name="nw-grid-collapse">
      <div v-if="hasChildren && expanded" class="nw-grid-collapse">
        <div class="nw-grid-collapse__inner row__children">
          <JsonUiNodeRow
            v-for="(child, idx) in node.children"
            :key="child.path"
            :node="child"
            :depth="depth + 1"
            :sibling-index="idx"
            :parent-path="node.path"
            :selected-path="selectedPath"
            :dragging-node="draggingNode"
            :expanded-set="expandedSet"
            :filter="filter"
            :diag-paths="diagPaths"
            @select="(p) => emit('select', p)"
            @hover="(p) => emit('hover', p)"
            @hover-enter="(n, r) => emit('hoverEnter', n, r)"
            @hover-leave="(p) => emit('hoverLeave', p)"
            @toggle-expand="(p) => emit('toggleExpand', p)"
            @add-child="(p, k) => emit('addChild', p, k)"
            @move-node="(tp, np, i) => emit('moveNode', tp, np, i)"
            @node-drag-start="(n) => emit('nodeDragStart', n)"
            @node-drag-end="emit('nodeDragEnd')"
            @rename="(p, n) => emit('rename', p, n)"
            @duplicate="(p) => emit('duplicate', p)"
            @delete="(p) => emit('delete', p)"
            @toggle-visible="(p) => emit('toggleVisible', p)"
            @context-menu="(n, x, y) => emit('contextMenu', n, x, y)"
          />
        </div>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
.row {
  position: relative;
  height: 32px;
  display: flex;
  align-items: center;
  gap: 6px;
  padding-right: 6px;
  border-radius: var(--nw-radius-sm);
  border: 1px solid transparent;
  cursor: pointer;
  color: var(--nw-text-2);
  font-size: var(--nw-fs-sm);
  transition:
    background-color var(--nw-dur-fast) var(--nw-ease),
    color var(--nw-dur-fast) var(--nw-ease),
    border-color var(--nw-dur-fast) var(--nw-ease);
}
.row:hover {
  background: var(--nw-bg-raised);
  color: var(--nw-text);
}
.row--readonly {
  color: var(--nw-warning);
  background: color-mix(in srgb, var(--nw-warning) 6%, transparent);
}
.row--readonly:hover {
  background: color-mix(in srgb, var(--nw-warning) 14%, transparent);
  color: var(--nw-warning);
}
.row--selected {
  background: var(--nw-bg-strong);
  color: var(--nw-text);
  font-weight: 500;
}
.row--readonly.row--selected {
  background: color-mix(in srgb, var(--nw-warning) 20%, var(--nw-bg-raised));
  border-color: color-mix(in srgb, var(--nw-warning) 65%, transparent);
  color: var(--nw-warning);
  font-weight: 600;
}
.row--hidden {
  opacity: 0.45;
}
.row--drop-inside {
  background: color-mix(in srgb, var(--nw-primary) 18%, var(--nw-bg-raised));
  border-color: var(--nw-primary);
  color: var(--nw-text);
}
.row--drop-before::before,
.row--drop-after::after {
  content: '';
  position: absolute;
  left: 8px;
  right: 8px;
  height: 2px;
  border-radius: 2px;
  background: var(--nw-primary);
  pointer-events: none;
}
.row--drop-before::before {
  top: -1px;
}
.row--drop-after::after {
  bottom: -1px;
}
.row__chev {
  width: 18px;
  height: 18px;
  padding: 0;
  margin: 0;
  border: none;
  background: transparent;
  color: var(--nw-text-3);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  line-height: 0;
  cursor: pointer;
  flex-shrink: 0;
  transition: color var(--nw-dur-fast) var(--nw-ease);
}
.row__chev:hover {
  color: var(--nw-text);
}
.row__chev-ico {
  transition: transform var(--nw-dur-fast) var(--nw-ease-out);
}
.row__chev--open .row__chev-ico {
  transform: rotate(90deg);
}
.row__chev--leaf {
  visibility: hidden;
}
.row__badge {
  font-family: var(--nw-mono);
  font-size: var(--nw-fs-xs);
  padding: 1px 6px;
  border-radius: var(--nw-radius-sm);
  background: var(--nw-bg-base);
  color: var(--nw-text-3);
  flex-shrink: 0;
}
.row__badge--readonly {
  background: color-mix(in srgb, var(--nw-warning) 16%, var(--nw-bg-base));
  color: var(--nw-warning);
}
.row__name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-family: var(--nw-mono);
}
.row__ro-tag {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 1px 6px;
  border-radius: var(--nw-radius-sm);
  background: color-mix(in srgb, var(--nw-warning) 16%, transparent);
  color: var(--nw-warning);
  font-size: var(--nw-fs-xs);
  flex-shrink: 0;
}
.row__input {
  flex: 1;
  min-width: 0;
  height: 24px;
  padding: 0 6px;
  border: 1px solid var(--nw-primary);
  border-radius: var(--nw-radius-sm);
  background: var(--nw-bg-base);
  color: var(--nw-text);
  font-family: var(--nw-mono);
  font-size: var(--nw-fs-sm);
  outline: none;
}
.row__warn {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--nw-warning);
  flex-shrink: 0;
}
</style>
