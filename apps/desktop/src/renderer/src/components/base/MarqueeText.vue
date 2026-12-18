<script lang="ts">
/** 全局两阶段 rAF 合批队列：多个 MarqueeText 同时挂载或缩放时合并为单次布局读取，避免强制同步回流。 */
interface MarqueeBatchJob {
  read: () => number
  write: (next: number) => void
}

const pendingJobs = new Set<MarqueeBatchJob>()
let batchRaf: number | null = null

function flushMarqueeBatch(): void {
  batchRaf = null
  const jobs = [...pendingJobs]
  pendingJobs.clear()
  const values = jobs.map((job) => job.read())
  for (let i = 0; i < jobs.length; i++) {
    jobs[i]?.write(values[i] ?? 0)
  }
}

function enqueueMarqueeJob(job: MarqueeBatchJob): void {
  pendingJobs.add(job)
  if (batchRaf === null) {
    batchRaf = requestAnimationFrame(flushMarqueeBatch)
  }
}
</script>

<script setup lang="ts">
/**
 * 单行文字：放得下时静止；放不下时停顿片刻后缓慢向左滚动，首尾相接循环，悬停时暂停。
 * 系统要求减少动态效果时不滚动，改为省略号。内容可以用默认插槽 (例如哈希加说明)。
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'

const props = withDefaults(defineProps<{ text?: string; title?: string }>(), {
  text: '',
  title: undefined
})

/** 每秒移动的像素、两份内容之间的间距、每圈开头的停顿与窗口缩放防抖。 */
const SPEED = 26
const GAP = 40
const HOLD_MS = 1800
const RESIZE_DEBOUNCE_MS = 140
const reducedQuery =
  typeof window !== 'undefined' ? window.matchMedia('(prefers-reduced-motion: reduce)') : null

const box = ref<HTMLElement | null>(null)
const copy = ref<HTMLElement | null>(null)
const track = ref<HTMLElement | null>(null)
const distance = ref(0)
const reduced = ref(reducedQuery?.matches ?? false)
let observer: ResizeObserver | null = null
let animation: Animation | null = null
let resizeTimer: ReturnType<typeof setTimeout> | null = null

const moving = computed(() => distance.value > 0 && !reduced.value)

const job: MarqueeBatchJob = {
  read() {
    const width = copy.value?.scrollWidth ?? 0
    const room = box.value?.clientWidth ?? 0
    return room > 0 && width - room > 1 ? width + GAP : 0
  },
  write(next) {
    if (distance.value !== next) distance.value = next
  }
}

function scheduleMeasure(): void {
  if (resizeTimer !== null) clearTimeout(resizeTimer)
  resizeTimer = setTimeout(() => {
    resizeTimer = null
    enqueueMarqueeJob(job)
  }, RESIZE_DEBOUNCE_MS)
}

function restart(): void {
  animation?.cancel()
  animation = null
  if (!moving.value || !track.value) return
  const travel = (distance.value / SPEED) * 1000
  const total = travel + HOLD_MS
  animation = track.value.animate(
    [
      { transform: 'translateX(0)', offset: 0 },
      { transform: 'translateX(0)', offset: HOLD_MS / total },
      { transform: `translateX(-${distance.value}px)`, offset: 1 }
    ],
    { duration: total, iterations: Infinity, easing: 'linear' }
  )
}

function onReducedChange(): void {
  reduced.value = reducedQuery?.matches ?? false
}

watch([distance, moving], () => void nextTick(restart))
watch(
  () => props.text,
  () => void nextTick(() => enqueueMarqueeJob(job))
)

onMounted(() => {
  if (typeof ResizeObserver !== 'undefined') {
    observer = new ResizeObserver(scheduleMeasure)
    if (box.value) observer.observe(box.value)
  }
  reducedQuery?.addEventListener('change', onReducedChange)
  enqueueMarqueeJob(job)
})

onBeforeUnmount(() => {
  if (resizeTimer !== null) clearTimeout(resizeTimer)
  pendingJobs.delete(job)
  observer?.disconnect()
  reducedQuery?.removeEventListener('change', onReducedChange)
  animation?.cancel()
})
</script>

<template>
  <span
    ref="box"
    class="marquee"
    :class="{ 'is-moving': moving }"
    :title="title ?? text"
    @mouseenter="animation?.pause()"
    @mouseleave="animation?.play()"
  >
    <span ref="track" class="marquee__track">
      <span ref="copy" class="marquee__copy"
        ><slot>{{ text }}</slot></span
      >
      <span v-if="moving" class="marquee__copy" aria-hidden="true"
        ><slot>{{ text }}</slot></span
      >
    </span>
  </span>
</template>

<style scoped>
.marquee {
  display: block;
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
}

/* 静止时内容可以收窄并显示省略号；滚动时两份内容并排，左右边缘渐隐 */
.marquee__track {
  display: inline-flex;
  max-width: 100%;
  vertical-align: top;
}

.marquee__copy {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.marquee.is-moving {
  mask-image: linear-gradient(
    90deg,
    transparent,
    var(--nw-text) 10px,
    var(--nw-text) calc(100% - 16px),
    transparent
  );
}

.marquee.is-moving .marquee__track {
  gap: 40px;
  max-width: none;
  will-change: transform;
}

.marquee.is-moving .marquee__copy {
  flex: none;
  overflow: visible;
}
</style>
