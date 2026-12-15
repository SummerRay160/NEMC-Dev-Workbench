<script setup lang="ts">
/** 画布选中框、锚点线、Agent 修改脉冲与控件投放提示覆盖层。 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { JsonUiSceneNode } from '../../../../../../../shared/dto/studio-editor'
import { previewNodeRect, type computeAnchorLine, type DragDelta } from './math/canvas-geometry'

type AnchorLine = NonNullable<ReturnType<typeof computeAnchorLine>>

const props = defineProps<{
  readonly anchorLine: AnchorLine | null
  readonly highlightedNodes: readonly JsonUiSceneNode[]
  readonly hoveredNode: JsonUiSceneNode | null
  readonly selectedNode: JsonUiSceneNode | null
  readonly editablePaths: ReadonlySet<string>
  readonly canDragSelected: boolean
  readonly dragPreview: DragDelta | null
  readonly isControlDragOver: boolean
  readonly dropTargetPath: string
  readonly zoom: number
}>()

const emit = defineEmits<{ startResize: [node: JsonUiSceneNode, ev: MouseEvent] }>()
const { t } = useI18n()

function boxStyle(node: JsonUiSceneNode, applyDrag: boolean): Record<string, string> {
  const [x, y, w, h] = previewNodeRect(node, applyDrag ? props.dragPreview : null)
  return {
    left: `${x * props.zoom}px`,
    top: `${y * props.zoom}px`,
    width: `${w * props.zoom}px`,
    height: `${h * props.zoom}px`
  }
}

const selTagText = computed(() => {
  const n = props.selectedNode
  if (!n) return ''
  const [, , w, h] = previewNodeRect(n, props.dragPreview)
  return `${n.name} · ${Math.round(w)}×${Math.round(h)}`
})
</script>

<template>
  <Transition name="nw-fade">
    <svg v-if="anchorLine" class="overlay__svg">
      <line
        :x1="anchorLine.x1"
        :y1="anchorLine.y1"
        :x2="anchorLine.x2"
        :y2="anchorLine.y2"
        class="overlay__anchor-line"
      />
      <circle :cx="anchorLine.x1" :cy="anchorLine.y1" r="3.5" class="overlay__anchor-from" />
      <circle :cx="anchorLine.x2" :cy="anchorLine.y2" r="3.5" class="overlay__anchor-to" />
    </svg>
  </Transition>

  <div
    v-for="hn in highlightedNodes"
    :key="`pulse:${hn.path}`"
    class="overlay__pulse"
    :style="boxStyle(hn, false)"
  />

  <Transition name="nw-fade">
    <div v-if="hoveredNode" class="overlay__hover" :style="boxStyle(hoveredNode, false)" />
  </Transition>

  <div
    v-if="selectedNode"
    class="overlay__select"
    :class="{
      'overlay__select--readonly': !editablePaths.has(selectedNode.path),
      'overlay__select--dragging': dragPreview !== null
    }"
    :style="boxStyle(selectedNode, true)"
  >
    <span class="overlay__tag">{{ selTagText }}</span>
    <div
      v-if="canDragSelected"
      class="overlay__handle"
      @mousedown.stop="(ev) => selectedNode && emit('startResize', selectedNode, ev)"
    />
  </div>

  <Transition name="nw-fade">
    <div v-if="isControlDragOver" class="overlay__drop">
      {{ t('studioEditor.canvas.dropControlHint', { path: dropTargetPath }) }}
    </div>
  </Transition>
</template>

<style scoped>
.overlay__svg {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
  overflow: visible;
}
.overlay__anchor-line {
  stroke: var(--nw-cyan);
  stroke-width: 1.5;
  stroke-dasharray: 4 3;
}
.overlay__anchor-from {
  fill: var(--nw-cyan);
}
.overlay__anchor-to {
  fill: var(--nw-gold);
}
.overlay__hover {
  position: absolute;
  border: 1px dashed var(--nw-info);
  pointer-events: none;
}
.overlay__pulse {
  position: absolute;
  border: 2px solid var(--nw-cyan);
  background: color-mix(in srgb, var(--nw-cyan) 14%, transparent);
  pointer-events: none;
  animation: nw-agent-pulse 0.9s var(--nw-ease) 2;
}
@keyframes nw-agent-pulse {
  0% {
    opacity: 0.95;
  }
  50% {
    opacity: 0.35;
  }
  100% {
    opacity: 0.95;
  }
}
.overlay__select {
  position: absolute;
  border: 2px solid var(--nw-primary);
  pointer-events: none;
  transition: border-color var(--nw-dur-fast) var(--nw-ease);
}
.overlay__select--dragging {
  transition: none;
}
.overlay__select--readonly {
  border-color: var(--nw-warning);
  border-style: dashed;
}
.overlay__select--readonly .overlay__tag {
  background: var(--nw-warning);
}
.overlay__tag {
  position: absolute;
  top: -20px;
  left: -2px;
  background: var(--nw-primary);
  color: var(--nw-on-primary);
  font-family: var(--nw-mono);
  font-size: var(--nw-fs-xs);
  font-weight: 600;
  padding: 1px 6px;
  border-radius: var(--nw-radius-sm);
  white-space: nowrap;
}
.overlay__handle {
  position: absolute;
  bottom: -5px;
  right: -5px;
  width: 9px;
  height: 9px;
  background: var(--nw-bg-raised);
  border: 1.5px solid var(--nw-primary);
  border-radius: 2px;
  cursor: nwse-resize;
  pointer-events: auto;
  transition: transform var(--nw-dur-fast) var(--nw-ease);
}
.overlay__handle:hover {
  transform: scale(1.25);
  background: var(--nw-primary);
}
.overlay__drop {
  position: absolute;
  inset: 6px;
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
}
</style>
