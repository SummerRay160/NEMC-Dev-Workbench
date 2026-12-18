<script setup lang="ts">
/** 通用搜索框：占位文案支持多条轮播，单条超宽时自动走马灯滚动并渐隐边缘，避免窄宽度下裁切。 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useSlots, watch } from 'vue'
import { NInput } from 'naive-ui'
import { Search } from 'lucide-vue-next'
import MarqueeText from './MarqueeText.vue'

const props = withDefaults(
  defineProps<{
    placeholder?: string
    placeholders?: readonly string[]
    size?: 'tiny' | 'small' | 'medium' | 'large'
    clearable?: boolean
    readonly?: boolean
    disabled?: boolean
    status?: 'success' | 'warning' | 'error'
    iconSize?: number
    intervalMs?: number
  }>(),
  {
    placeholder: '',
    placeholders: undefined,
    size: 'medium',
    clearable: true,
    readonly: false,
    disabled: false,
    status: undefined,
    iconSize: 14,
    intervalMs: 3400
  }
)

const emit = defineEmits<{
  keydown: [event: KeyboardEvent]
  keyup: [event: KeyboardEvent]
  clear: []
  focus: [event: FocusEvent]
  blur: [event: FocusEvent]
}>()

const value = defineModel<string>('value', { default: '' })

const slots = useSlots()
const root = ref<HTMLElement | null>(null)
const index = ref(0)
const focused = ref(false)
const hovered = ref(false)
const composing = ref(false)
const boxLeft = ref<number | null>(null)
const boxWidth = ref<number | null>(null)

const BOUNDS_DEBOUNCE_MS = 120
let observer: ResizeObserver | null = null
let boundsTimer: ReturnType<typeof setTimeout> | null = null
let timer: ReturnType<typeof setInterval> | null = null

const reducedQuery =
  typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-reduced-motion: reduce)')
    : null

const hints = computed<readonly string[]>(() => {
  const list = props.placeholders?.map((item) => item.trim()).filter(Boolean)
  if (list && list.length > 0) return list
  const single = props.placeholder.trim()
  return single ? [single] : []
})

const activeHint = computed(() => {
  if (hints.value.length === 0) return ''
  return hints.value[index.value % hints.value.length] ?? ''
})

const showOverlay = computed(() => !value.value && !composing.value && Boolean(activeHint.value))

const overlayStyle = computed(() => {
  if (boxLeft.value === null || boxWidth.value === null) return undefined
  return {
    left: `${boxLeft.value}px`,
    right: 'auto',
    width: `${boxWidth.value}px`
  }
})

function syncOverlayBounds(): void {
  const host = root.value
  if (!host) return
  const inputBox = host.querySelector<HTMLElement>('.n-input__input')
  if (!inputBox) return
  const hostRect = host.getBoundingClientRect()
  const boxRect = inputBox.getBoundingClientRect()
  if (boxRect.width <= 0) return
  const nextLeft = Math.max(0, Math.round(boxRect.left - hostRect.left))
  const nextWidth = Math.max(0, Math.floor(boxRect.width))
  if (nextLeft !== boxLeft.value) boxLeft.value = nextLeft
  if (nextWidth !== boxWidth.value) boxWidth.value = nextWidth
}

function scheduleBoundsSync(): void {
  if (boundsTimer !== null) clearTimeout(boundsTimer)
  boundsTimer = setTimeout(() => {
    boundsTimer = null
    syncOverlayBounds()
  }, BOUNDS_DEBOUNCE_MS)
}

function stopCarousel(): void {
  if (timer !== null) {
    clearInterval(timer)
    timer = null
  }
}

function syncCarousel(): void {
  stopCarousel()
  if (
    hints.value.length <= 1 ||
    !showOverlay.value ||
    focused.value ||
    hovered.value ||
    props.disabled ||
    (reducedQuery?.matches ?? false)
  ) {
    return
  }
  timer = setInterval(() => {
    index.value = (index.value + 1) % hints.value.length
  }, props.intervalMs)
}

watch(hints, () => {
  index.value = 0
  syncCarousel()
})

watch([showOverlay, focused, hovered, () => props.disabled, () => props.intervalMs], syncCarousel)

function onFocus(event: FocusEvent): void {
  focused.value = true
  emit('focus', event)
}

function onBlur(event: FocusEvent): void {
  focused.value = false
  composing.value = false
  emit('blur', event)
}

let unmounted = false

onMounted(() => {
  if (slots.suffix) {
    void nextTick(() => {
      if (unmounted) return
      syncOverlayBounds()
      const inputBox = root.value?.querySelector<HTMLElement>('.n-input__input')
      if (inputBox && typeof ResizeObserver !== 'undefined') {
        observer = new ResizeObserver(scheduleBoundsSync)
        observer.observe(inputBox)
      }
    })
  }
  reducedQuery?.addEventListener('change', syncCarousel)
  syncCarousel()
})

onBeforeUnmount(() => {
  unmounted = true
  stopCarousel()
  if (boundsTimer !== null) clearTimeout(boundsTimer)
  observer?.disconnect()
  reducedQuery?.removeEventListener('change', syncCarousel)
})
</script>

<template>
  <div
    ref="root"
    class="search-input"
    :class="`is-${size}`"
    @mouseenter="hovered = true"
    @mouseleave="hovered = false"
    @compositionstart="composing = true"
    @compositionend="composing = false"
  >
    <NInput
      v-model:value="value"
      :size="size"
      :clearable="clearable"
      :readonly="readonly"
      :disabled="disabled"
      :status="status"
      placeholder=""
      :input-props="activeHint ? { 'aria-label': activeHint } : undefined"
      @keydown="(e) => emit('keydown', e)"
      @keyup="(e) => emit('keyup', e)"
      @clear="emit('clear')"
      @focus="onFocus"
      @blur="onBlur"
    >
      <template #prefix><Search :size="iconSize" /></template>
      <template v-if="$slots.suffix" #suffix><slot name="suffix" /></template>
    </NInput>
    <div v-if="showOverlay" class="search-input__overlay" :style="overlayStyle" aria-hidden="true">
      <Transition v-if="hints.length > 1" name="nw-ph-cycle" mode="out-in">
        <MarqueeText
          :key="`${index}-${activeHint}`"
          class="search-input__marquee"
          :text="activeHint"
          title=""
        />
      </Transition>
      <MarqueeText v-else class="search-input__marquee" :text="activeHint" title="" />
    </div>
  </div>
</template>

<style scoped>
:where(.search-input) {
  width: 100%;
}

.search-input {
  position: relative;
  display: inline-flex;
  min-width: 0;
}

.search-input :deep(.n-input) {
  width: 100%;
}

.search-input__overlay {
  position: absolute;
  top: 0;
  bottom: 0;
  left: 30px;
  right: 12px;
  display: flex;
  align-items: center;
  overflow: hidden;
  pointer-events: none;
  user-select: none;
  color: var(--nw-text-3);
}

.search-input.is-tiny .search-input__overlay {
  font-size: var(--nw-fs-xs);
}

.search-input.is-small .search-input__overlay {
  font-size: var(--nw-fs-sm);
}

.search-input.is-medium .search-input__overlay {
  left: 32px;
  font-size: var(--nw-fs);
}

.search-input.is-large .search-input__overlay {
  left: 32px;
  font-size: var(--nw-fs-md);
}

.search-input__marquee {
  width: 100%;
}

.nw-ph-cycle-enter-active,
.nw-ph-cycle-leave-active {
  transition:
    opacity var(--nw-dur) var(--nw-ease),
    transform var(--nw-dur) var(--nw-ease);
}

.nw-ph-cycle-enter-from {
  opacity: 0;
  transform: translateY(5px);
}

.nw-ph-cycle-leave-to {
  opacity: 0;
  transform: translateY(-5px);
}
</style>
