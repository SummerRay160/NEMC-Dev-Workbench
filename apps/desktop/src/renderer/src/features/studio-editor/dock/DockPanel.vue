<script setup lang="ts" generic="TPanel extends string = DockPanelId">
/** 可拖拽停靠面板容器：提供统一标题栏、拖拽换位提示蒙层与面板折起切换。 */
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { ChevronUp, GripHorizontal } from 'lucide-vue-next'
import { NTooltip } from 'naive-ui'
import MarqueeText from '../../../components/base/MarqueeText.vue'
import type { DockPanelId, DockSlot } from './use-dock-layout'

const DOCK_MIME = 'application/x-nw-dock-panel'

const props = defineProps<{
  readonly panelId: TPanel
  readonly slotName: DockSlot
  readonly title: string
  readonly collapsed: boolean
  readonly draggingPanel: TPanel | null
}>()

const emit = defineEmits<{
  dragStart: [panelId: TPanel]
  dragEnd: []
  dropPanel: [panelId: TPanel, targetSlot: DockSlot]
  toggleCollapse: [panelId: TPanel]
}>()

const { t } = useI18n()
const isOver = ref(false)
const canAcceptDrop = computed(
  () => props.draggingPanel !== null && props.draggingPanel !== props.panelId
)

function onDragStart(e: DragEvent): void {
  e.dataTransfer?.setData(DOCK_MIME, props.panelId)
  if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move'
  emit('dragStart', props.panelId)
}

function onDragEnd(): void {
  isOver.value = false
  emit('dragEnd')
}

function onDragOver(e: DragEvent): void {
  if (!canAcceptDrop.value) return
  e.preventDefault()
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'
  isOver.value = true
}

function onDragLeave(e: DragEvent): void {
  const cur = e.currentTarget as HTMLElement | null
  if (cur && e.relatedTarget instanceof Node && cur.contains(e.relatedTarget)) return
  isOver.value = false
}

function onDrop(e: DragEvent): void {
  isOver.value = false
  const raw = e.dataTransfer?.getData(DOCK_MIME) || props.draggingPanel
  if (!raw || raw === props.panelId) return
  e.preventDefault()
  emit('dropPanel', raw as TPanel, props.slotName)
  emit('dragEnd')
}
</script>

<template>
  <section
    class="dock-panel"
    :class="{
      'dock-panel--collapsed': collapsed,
      'dock-panel--dragging': draggingPanel === panelId,
      'dock-panel--drop-ready': canAcceptDrop
    }"
    @dragover="onDragOver"
    @dragleave="onDragLeave"
    @drop="onDrop"
  >
    <header class="dock-panel__head" draggable="true" @dragstart="onDragStart" @dragend="onDragEnd">
      <NTooltip placement="bottom">
        <template #trigger>
          <GripHorizontal :size="14" class="dock-panel__grip" />
        </template>
        {{ t('studioEditor.dock.dragToDock') }}
      </NTooltip>
      <MarqueeText class="dock-panel__title" :text="title" />
      <div class="dock-panel__actions" @mousedown.stop>
        <slot name="actions" />
        <button
          type="button"
          class="dock-panel__btn"
          :class="{ 'dock-panel__btn--collapsed': collapsed }"
          :aria-label="collapsed ? t('studioEditor.dock.expand') : t('studioEditor.dock.collapse')"
          @click="emit('toggleCollapse', panelId)"
        >
          <ChevronUp :size="15" class="dock-panel__chev" />
        </button>
      </div>
    </header>

    <Transition name="nw-dock-body">
      <div v-if="!collapsed" class="dock-panel__body">
        <slot />
      </div>
    </Transition>

    <Transition name="nw-drop-zone">
      <div v-if="canAcceptDrop && isOver" class="dock-panel__drop">
        <span>{{ t('studioEditor.dock.dropHere') }}</span>
      </div>
    </Transition>
  </section>
</template>

<style scoped>
.dock-panel {
  position: relative;
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  width: 100%;
  height: 100%;
  background: var(--nw-bg-panel);
  overflow: hidden;
  transition: opacity var(--nw-dur-fast) var(--nw-ease);
}

.dock-panel--collapsed {
  height: auto;
  flex: 0 0 auto;
}

.dock-panel--dragging {
  opacity: 0.65;
}

.dock-panel__head {
  height: 36px;
  padding: 0 var(--nw-sp-3);
  background: var(--nw-bg-raised);
  border-bottom: 1px solid var(--nw-border);
  display: flex;
  align-items: center;
  gap: 8px;
  cursor: grab;
  user-select: none;
  flex-shrink: 0;
}

.dock-panel__head:active {
  cursor: grabbing;
}

.dock-panel__grip {
  color: var(--nw-text-3);
  flex-shrink: 0;
}

.dock-panel__title {
  font-size: var(--nw-fs-sm);
  font-weight: 600;
  color: var(--nw-text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dock-panel__actions {
  margin-left: auto;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}

.dock-panel__btn {
  width: 26px;
  height: 26px;
  padding: 0;
  border: none;
  border-radius: var(--nw-radius-sm);
  background: transparent;
  color: var(--nw-text-3);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition:
    background-color var(--nw-dur-fast) var(--nw-ease),
    color var(--nw-dur-fast) var(--nw-ease),
    transform var(--nw-dur-fast) var(--nw-ease);
}

.dock-panel__btn:hover {
  background: var(--nw-bg-strong);
  color: var(--nw-text);
}

.dock-panel__btn:active {
  transform: scale(0.92);
}

.dock-panel__chev {
  transition: transform var(--nw-dur-fast) var(--nw-ease-out);
}

.dock-panel__btn--collapsed .dock-panel__chev {
  transform: rotate(180deg);
}

.dock-panel__body {
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.dock-panel__drop {
  position: absolute;
  inset: 4px;
  border: 2px dashed var(--nw-primary);
  border-radius: var(--nw-radius-sm);
  background: color-mix(in srgb, var(--nw-primary) 16%, transparent);
  color: var(--nw-text);
  font-size: var(--nw-fs-xs);
  font-weight: 600;
  display: flex;
  align-items: center;
  justify-content: center;
  pointer-events: none;
  z-index: 12;
}

.nw-drop-zone-enter-active,
.nw-drop-zone-leave-active {
  transition:
    opacity var(--nw-dur-fast) var(--nw-ease-out),
    transform var(--nw-dur-fast) var(--nw-ease-out);
}

.nw-drop-zone-enter-from,
.nw-drop-zone-leave-to {
  opacity: 0;
  transform: scale(0.97);
}
</style>
