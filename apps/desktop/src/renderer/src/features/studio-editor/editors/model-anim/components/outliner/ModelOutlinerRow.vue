<script setup lang="ts">
/** 模型大纲单行：折叠箭头、语义色节点图标、MarqueeText/内联重命名、锁定/显隐/删除按钮。 */
import { ref, type Component } from 'vue'
import { useI18n } from 'vue-i18n'
import { NInput, NTag } from 'naive-ui'
import {
  Bone,
  Box,
  ChevronRight,
  Crosshair,
  Eye,
  EyeOff,
  Folder,
  Image,
  Lock,
  Scan,
  Shapes,
  Sparkles,
  Trash2,
  Unlock
} from 'lucide-vue-next'
import type { SceneNodeKind } from '@workbench/mc-model-anim-engine'
import MarqueeText from '../../../../../../components/base/MarqueeText.vue'
import type { FlatOutlinerItem } from '../outliner-ops'

const props = withDefaults(
  defineProps<{
    readonly item: FlatOutlinerItem
    readonly selected: boolean
    readonly primarySelected: boolean
    readonly expanded: boolean
    readonly readonly?: boolean
  }>(),
  { readonly: false }
)

const emit = defineEmits<{
  rowClick: [item: FlatOutlinerItem, e: MouseEvent]
  toggleExpand: [id: string]
  rename: [id: string, nextName: string]
  toggleLock: [id: string]
  toggleVisible: [id: string]
  delete: [id: string]
}>()

const { t } = useI18n()
const editing = ref(false)
const draftName = ref('')

const KIND_ICONS: Readonly<Record<SceneNodeKind, Component>> = {
  group: Folder,
  cube: Box,
  mesh: Shapes,
  armature: Bone,
  armature_bone: Bone,
  locator: Crosshair,
  null_object: Sparkles,
  texture_mesh: Image,
  bounding_box: Scan
}

function startRename(): void {
  if (props.readonly || props.item.locked) return
  editing.value = true
  draftName.value = props.item.name
}

function commitRename(): void {
  if (editing.value) {
    editing.value = false
    emit('rename', props.item.id, draftName.value)
  }
}
</script>

<template>
  <div
    class="outliner__row"
    :class="{
      'is-selected': selected,
      'is-primary-selected': primarySelected,
      'is-hidden': !item.visible,
      'is-locked': item.locked
    }"
    :style="{ paddingLeft: `${6 + item.depth * 14}px` }"
    @click="emit('rowClick', item, $event)"
    @dblclick="startRename"
  >
    <button
      type="button"
      class="outliner__chev"
      :class="{ 'is-leaf': !item.hasChildren, 'is-open': expanded }"
      :aria-label="
        expanded
          ? t('studioEditor.modelAnim.outliner.collapse')
          : t('studioEditor.modelAnim.outliner.expand')
      "
      @click.stop="emit('toggleExpand', item.id)"
    >
      <ChevronRight :size="12" class="outliner__chev-ico" />
    </button>

    <component
      :is="KIND_ICONS[item.kind]"
      :size="14"
      class="outliner__ico"
      :class="`outliner__ico--${item.kind}`"
      :title="t(`studioEditor.modelAnim.outliner.kinds.${item.kind}`)"
    />

    <NInput
      v-if="editing"
      v-model:value="draftName"
      size="small"
      class="outliner__edit"
      @click.stop
      @blur="commitRename"
      @keyup.enter="commitRename"
      @keyup.escape="editing = false"
    />
    <MarqueeText v-else class="outliner__name" :text="item.name" />

    <NTag v-if="item.isVirtual" size="small" type="info" :bordered="false" class="outliner__vtag">
      {{ t('studioEditor.modelAnim.outliner.virtualBoneBadge') }}
    </NTag>

    <div v-if="!readonly" class="outliner__ops" @click.stop>
      <button
        type="button"
        class="outliner__mini"
        :class="{ 'is-pinned is-warn': item.locked }"
        :aria-label="
          item.locked
            ? t('studioEditor.modelAnim.outliner.unlock')
            : t('studioEditor.modelAnim.outliner.lock')
        "
        @click="emit('toggleLock', item.id)"
      >
        <Lock v-if="item.locked" :size="12" />
        <Unlock v-else :size="12" />
      </button>
      <button
        type="button"
        class="outliner__mini"
        :class="{ 'is-pinned is-muted': !item.visible }"
        :aria-label="t('studioEditor.modelAnim.outliner.toggleVisible')"
        @click="emit('toggleVisible', item.id)"
      >
        <Eye v-if="item.visible" :size="12" />
        <EyeOff v-else :size="12" />
      </button>
      <button
        type="button"
        class="outliner__mini outliner__mini--danger"
        :aria-label="t('studioEditor.modelAnim.outliner.delete')"
        @click="emit('delete', item.id)"
      >
        <Trash2 :size="12" />
      </button>
    </div>
  </div>
</template>

<style scoped>
.outliner__row {
  position: relative;
  height: 32px;
  padding-right: 6px;
  border: 1px solid transparent;
  border-radius: var(--nw-radius-sm);
  display: flex;
  align-items: center;
  gap: 6px;
  cursor: pointer;
  color: var(--nw-text-2);
  font-size: var(--nw-fs-sm);
  transition:
    background-color var(--nw-dur-fast) var(--nw-ease),
    color var(--nw-dur-fast) var(--nw-ease),
    border-color var(--nw-dur-fast) var(--nw-ease);
}
.outliner__row:hover {
  background: var(--nw-bg-raised);
  color: var(--nw-text);
}
.outliner__row.is-selected {
  background: var(--nw-bg-strong);
  border-color: var(--nw-border-strong);
  color: var(--nw-text);
  font-weight: 500;
}
.outliner__row.is-primary-selected {
  border-color: color-mix(in srgb, var(--nw-primary) 55%, transparent);
}
.outliner__row.is-hidden .outliner__ico,
.outliner__row.is-hidden .outliner__name {
  opacity: 0.48;
}
.outliner__chev {
  width: 18px;
  height: 18px;
  padding: 0;
  border: none;
  background: transparent;
  color: var(--nw-text-3);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  flex-shrink: 0;
}
.outliner__chev.is-leaf {
  visibility: hidden;
  pointer-events: none;
}
.outliner__chev-ico {
  transition: transform var(--nw-dur-fast) var(--nw-ease-out);
}
.outliner__chev.is-open .outliner__chev-ico {
  transform: rotate(90deg);
}
.outliner__ico {
  flex-shrink: 0;
}
.outliner__ico--group,
.outliner__ico--armature,
.outliner__ico--armature_bone {
  color: var(--nw-primary);
}
.outliner__ico--cube {
  color: var(--nw-cyan);
}
.outliner__ico--mesh,
.outliner__ico--texture_mesh {
  color: var(--nw-purple);
}
.outliner__ico--locator,
.outliner__ico--null_object {
  color: var(--nw-info);
}
.outliner__ico--bounding_box {
  color: var(--nw-warning);
}
.outliner__row.is-primary-selected .outliner__ico {
  color: var(--nw-primary);
}
.outliner__name,
.outliner__edit {
  flex: 1 1 0;
  min-width: 0;
  font-family: var(--nw-mono);
}
.outliner__vtag {
  flex-shrink: 0;
  font-size: var(--nw-fs-xs);
}
.outliner__ops {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  flex-shrink: 0;
}
.outliner__mini {
  width: 24px;
  height: 24px;
  padding: 0;
  border: none;
  border-radius: var(--nw-radius-sm);
  background: transparent;
  color: var(--nw-text-3);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  opacity: 0;
  pointer-events: none;
}
.outliner__row:hover .outliner__mini,
.outliner__row.is-selected .outliner__mini,
.outliner__row:focus-within .outliner__mini,
.outliner__mini.is-pinned {
  opacity: 1;
  pointer-events: auto;
}
.outliner__mini.is-warn {
  color: var(--nw-warning);
}
.outliner__mini.is-muted {
  color: var(--nw-text-3);
}
.outliner__mini:hover {
  background: var(--nw-bg-strong);
  color: var(--nw-text);
}
.outliner__mini--danger:hover {
  background: var(--nw-error-soft);
  color: var(--nw-error);
}
</style>
