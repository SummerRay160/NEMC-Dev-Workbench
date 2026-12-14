<script setup lang="ts">
/** 3D 视口画布容器：宿主单 WebGL2 Canvas 重挂载、多视口边框、参考图/视频叠放与框选矩形。 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { AlertTriangle } from 'lucide-vue-next'
import { NTag } from 'naive-ui'
import type { PerTab3DState } from '../rendering/types'
import {
  computeOverlayStyle,
  filterImagesForViewport,
  isAllowedReferenceMediaSrc,
  syncReferenceVideoElement,
  type ViewportSlotRect
} from '../viewport'
import type { MarqueeOverlayBox } from '../composables/viewport-pointer-controller'
import EmptyViewportGuide from './EmptyViewportGuide.vue'

const props = withDefaults(
  defineProps<{
    readonly hasModel: boolean
    readonly canPickPreviewRig?: boolean
    readonly rigLoading?: boolean
    readonly tabState: PerTab3DState
    readonly slots: readonly ViewportSlotRect[]
    readonly activeViewportIndex: number
    readonly marqueeBox: MarqueeOverlayBox | null
    readonly contextLost: boolean
    readonly outOfBoundsCount: number
  }>(),
  { canPickPreviewRig: false, rigLoading: false }
)

const emit = defineEmits<{
  mountViewport: [container: HTMLElement]
  unmountViewport: [container: HTMLElement]
  resizeViewport: [width: number, height: number]
  pickProjectRig: []
  useBuiltinRig: [variant: 'steve' | 'alex']
  importExternalRig: []
}>()

const { t } = useI18n()
const rootRef = ref<HTMLDivElement | null>(null)
const canvasHostRef = ref<HTMLDivElement | null>(null)
const videoRef = ref<HTMLVideoElement | null>(null)
let observer: ResizeObserver | null = null

const validVideoSrc = computed(() => {
  const src = props.tabState.referenceVideo?.src
  return src && isAllowedReferenceMediaSrc(src) ? src : null
})

const videoStyle = computed(() => {
  if (!props.tabState.referenceVideo) return undefined
  const s = computeOverlayStyle(props.tabState.referenceVideo)
  return { opacity: s.opacity, transform: s.transform, pointerEvents: s.pointerEvents }
})

function imageCssStyle(img: Parameters<typeof computeOverlayStyle>[0]) {
  const s = computeOverlayStyle(img)
  return { opacity: s.opacity, transform: s.transform, pointerEvents: s.pointerEvents }
}

function slotImages(slotId: string) {
  return filterImagesForViewport(props.tabState.referenceImages, slotId).filter((img) =>
    isAllowedReferenceMediaSrc(img.src)
  )
}

function isSlotActive(idx: number): boolean {
  if (props.slots.length <= 1 && !props.tabState.displayModeActive) return false
  return props.tabState.displayModeActive ? idx === 0 : idx === props.activeViewportIndex
}

function slotLabel(_slot: ViewportSlotRect, index: number): string {
  if (props.tabState.displayModeActive) {
    return index === 0
      ? t('studioEditor.modelAnim.viewport.splitThirdPerson')
      : t('studioEditor.modelAnim.viewport.splitFirstPerson')
  }
  const keys = [
    'studioEditor.modelAnim.viewport.slotPerspective',
    'studioEditor.modelAnim.viewport.slotNorth',
    'studioEditor.modelAnim.viewport.slotEast',
    'studioEditor.modelAnim.viewport.slotTop'
  ] as const
  return t(keys[index] ?? keys[0])
}

watch(
  () => [
    props.tabState.referenceVideo?.src,
    props.tabState.referenceVideo?.visible,
    props.tabState.referenceVideo?.playing,
    props.tabState.referenceVideo?.syncWithTimeline,
    props.tabState.referenceVideo?.playbackRate,
    props.tabState.timeline.currentTime,
    props.tabState.timeline.playing
  ],
  () => {
    const el = videoRef.value
    const cfg = props.tabState.referenceVideo
    if (!el || !cfg) return
    syncReferenceVideoElement(el, cfg, {
      timelineTime: props.tabState.timeline.currentTime,
      timelinePlaying: props.tabState.timeline.playing
    })
  }
)

onMounted(() => {
  const host = canvasHostRef.value
  const root = rootRef.value
  if (host) emit('mountViewport', host)
  if (root) {
    observer = new ResizeObserver(() => {
      emit('resizeViewport', root.clientWidth, root.clientHeight)
    })
    observer.observe(root)
  }
})

onBeforeUnmount(() => {
  observer?.disconnect()
  if (canvasHostRef.value) emit('unmountViewport', canvasHostRef.value)
})
</script>

<template>
  <div ref="rootRef" class="ma-vp" @contextmenu.prevent>
    <video
      v-if="validVideoSrc && tabState.referenceVideo?.visible"
      ref="videoRef"
      class="ma-vp__video"
      :src="validVideoSrc"
      :style="videoStyle"
      muted
      playsinline
    />

    <div ref="canvasHostRef" class="ma-vp__canvas" />

    <div
      v-for="(slot, idx) in slots"
      :key="slot.id"
      class="ma-vp__slot"
      :class="{ 'ma-vp__slot--active': isSlotActive(idx) }"
      :style="{
        left: `${slot.cssLeft}px`,
        top: `${slot.cssTop}px`,
        width: `${slot.width}px`,
        height: `${slot.height}px`
      }"
    >
      <img
        v-for="img in slotImages(slot.id)"
        :key="img.id"
        :src="img.src"
        :alt="img.name"
        class="ma-vp__ref-img"
        :style="imageCssStyle(img)"
      />
      <span
        v-if="slots.length > 1 || tabState.displayModeActive"
        class="ma-vp__slot-tag"
        :class="{ 'ma-vp__slot-tag--active': isSlotActive(idx) }"
      >
        {{ slotLabel(slot, idx) }}
      </span>
    </div>

    <div
      v-if="marqueeBox"
      class="ma-vp__marquee"
      :style="{
        left: `${marqueeBox.left}px`,
        top: `${marqueeBox.top}px`,
        width: `${marqueeBox.width}px`,
        height: `${marqueeBox.height}px`
      }"
    />

    <div v-if="outOfBoundsCount > 0" class="ma-vp__warn">
      <NTag size="small" type="warning" :bordered="false">
        <template #icon><AlertTriangle :size="12" /></template>
        {{ t('studioEditor.modelAnim.viewport.outOfBoundsWarn', { n: outOfBoundsCount }) }}
      </NTag>
    </div>

    <div v-if="contextLost" class="ma-vp__banner">
      {{ t('studioEditor.modelAnim.viewport.contextLost') }}
    </div>
    <EmptyViewportGuide
      v-else-if="!hasModel && canPickPreviewRig"
      :loading="rigLoading"
      @pick-project="emit('pickProjectRig')"
      @use-builtin="(v) => emit('useBuiltinRig', v)"
      @import-external="emit('importExternalRig')"
    />
    <div v-else-if="!hasModel" class="ma-vp__banner">
      {{ t('studioEditor.modelAnim.viewport.emptyModel') }}
    </div>
  </div>
</template>

<style scoped>
.ma-vp {
  position: relative;
  flex: 1;
  min-width: 160px;
  min-height: 180px;
  background: var(--nw-bg-base);
  overflow: hidden;
  user-select: none;
}
.ma-vp__canvas {
  position: relative;
  z-index: 2;
  width: 100%;
  height: 100%;
}
.ma-vp__video {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: contain;
  z-index: 1;
  pointer-events: none;
}
.ma-vp__slot {
  position: absolute;
  z-index: 3;
  pointer-events: none;
  border: 1px solid color-mix(in srgb, var(--nw-border-strong) 45%, transparent);
  box-sizing: border-box;
  overflow: hidden;
}
.ma-vp__slot--active {
  border: 1.5px solid var(--nw-primary);
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--nw-primary) 40%, transparent);
}
.ma-vp__ref-img {
  position: absolute;
  inset: 0;
  margin: auto;
  max-width: 100%;
  max-height: 100%;
}
.ma-vp__slot-tag {
  position: absolute;
  top: 6px;
  left: 8px;
  padding: 2px 6px;
  border: 1px solid transparent;
  border-radius: var(--nw-radius-sm);
  background: var(--nw-bg-overlay);
  color: var(--nw-text-2);
  font-size: var(--nw-fs-xs);
}
.ma-vp__slot-tag--active {
  border-color: color-mix(in srgb, var(--nw-primary) 55%, transparent);
  color: var(--nw-primary);
  font-weight: 600;
}
.ma-vp__marquee {
  position: absolute;
  z-index: 5;
  pointer-events: none;
  border: 1px dashed var(--nw-cyan);
  background: color-mix(in srgb, var(--nw-cyan) 14%, transparent);
}
.ma-vp__warn {
  position: absolute;
  top: 8px;
  right: 8px;
  z-index: 6;
}
.ma-vp__banner {
  position: absolute;
  inset: 0;
  z-index: 4;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--nw-text-3);
  font-size: var(--nw-fs-sm);
  pointer-events: none;
}
</style>
