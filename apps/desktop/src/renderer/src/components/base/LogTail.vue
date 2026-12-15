<script setup lang="ts">
/** 可复用尾流日志列表：支持级别着色、自动滚动跟随、复制与清空操作。 */
import { computed, nextTick, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Copy, Lock, LockOpen, Trash2 } from 'lucide-vue-next'
import { NButton, NTooltip, useMessage } from 'naive-ui'

const props = withDefaults(
  defineProps<{
    lines: readonly string[]
    title?: string
    maxLines?: number
    height?: number
    allowClear?: boolean
  }>(),
  {
    title: '',
    maxLines: 500,
    height: 220,
    allowClear: true
  }
)

const emit = defineEmits<{ clear: [] }>()
const { t } = useI18n()
const message = useMessage()
const follow = ref(true)
const bodyRef = ref<HTMLElement | null>(null)

type LogLevel = 'error' | 'warn' | 'debug' | 'success' | 'info'

function detectLevel(line: string): LogLevel {
  const lower = line.toLowerCase()
  if (lower.includes('[error]') || lower.includes('error:') || lower.includes('fatal')) {
    return 'error'
  }
  if (lower.includes('[warn]') || lower.includes('warning:') || lower.includes('warn:')) {
    return 'warn'
  }
  if (lower.includes('[debug]') || lower.includes('debug:')) return 'debug'
  if (lower.includes('[ok]') || lower.includes('success')) return 'success'
  return 'info'
}

const visibleLines = computed(() => {
  const limit = Math.max(1, props.maxLines)
  const slice = props.lines.length > limit ? props.lines.slice(-limit) : props.lines
  return slice.map((text, index) => ({
    key: `${props.lines.length - slice.length + index}:${text.slice(0, 24)}`,
    text,
    level: detectLevel(text)
  }))
})

function scrollToBottom(): void {
  const el = bodyRef.value
  if (el) el.scrollTop = el.scrollHeight
}

watch(
  () => [props.lines.length, props.lines[props.lines.length - 1]],
  () => {
    if (follow.value) void nextTick(scrollToBottom)
  },
  { immediate: true }
)

watch(follow, (on) => {
  if (on) void nextTick(scrollToBottom)
})

function onScroll(event: Event): void {
  const el = event.target as HTMLElement
  const atBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 24
  if (follow.value !== atBottom) follow.value = atBottom
}

async function copyAll(): Promise<void> {
  if (visibleLines.value.length === 0) return
  await navigator.clipboard.writeText(visibleLines.value.map((l) => l.text).join('\n'))
  message.success(t('plugins.logTail.copied', { n: visibleLines.value.length }))
}
</script>

<template>
  <div class="log-tail">
    <div class="log-tail__head">
      <span class="log-tail__title">{{ title || t('plugins.logTail.title') }}</span>
      <div class="log-tail__actions">
        <NTooltip>
          <template #trigger>
            <NButton
              size="tiny"
              quaternary
              :type="follow ? 'primary' : 'default'"
              :aria-label="t(follow ? 'plugins.logTail.pauseFollow' : 'plugins.logTail.follow')"
              @click="follow = !follow"
            >
              <template #icon>
                <Lock v-if="follow" :size="13" />
                <LockOpen v-else :size="13" />
              </template>
            </NButton>
          </template>
          {{ t(follow ? 'plugins.logTail.pauseFollow' : 'plugins.logTail.follow') }}
        </NTooltip>
        <NTooltip>
          <template #trigger>
            <NButton
              size="tiny"
              quaternary
              :disabled="visibleLines.length === 0"
              :aria-label="t('plugins.logTail.copy')"
              @click="copyAll"
            >
              <template #icon><Copy :size="13" /></template>
            </NButton>
          </template>
          {{ t('plugins.logTail.copy') }}
        </NTooltip>
        <NTooltip v-if="allowClear">
          <template #trigger>
            <NButton
              size="tiny"
              quaternary
              :disabled="visibleLines.length === 0"
              :aria-label="t('plugins.logTail.clear')"
              @click="emit('clear')"
            >
              <template #icon><Trash2 :size="13" /></template>
            </NButton>
          </template>
          {{ t('plugins.logTail.clear') }}
        </NTooltip>
      </div>
    </div>
    <div
      ref="bodyRef"
      class="log-tail__body"
      :style="{ maxHeight: `${height}px` }"
      @scroll="onScroll"
    >
      <div v-if="visibleLines.length === 0" class="log-tail__empty">
        {{ t('plugins.logTail.empty') }}
      </div>
      <div
        v-for="item in visibleLines"
        :key="item.key"
        class="log-tail__line"
        :class="`is-${item.level}`"
      >
        {{ item.text }}
      </div>
    </div>
  </div>
</template>

<style scoped>
.log-tail {
  border: 1px solid var(--nw-border);
  border-radius: var(--nw-radius-md);
  background: var(--nw-bg-base);
  overflow: hidden;
}

.log-tail__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--nw-sp-2);
  padding: var(--nw-sp-1) var(--nw-sp-3);
  border-bottom: 1px solid var(--nw-border);
  background: var(--nw-bg-panel);
}

.log-tail__title {
  font-size: var(--nw-fs-xs);
  font-weight: 600;
  color: var(--nw-text-2);
}

.log-tail__actions {
  display: inline-flex;
  align-items: center;
  gap: 2px;
}

.log-tail__body {
  min-height: 96px;
  overflow-y: auto;
  padding: var(--nw-sp-2) var(--nw-sp-3);
  font-family: var(--nw-mono);
  font-size: var(--nw-fs-xs);
  line-height: 1.55;
}

.log-tail__line {
  white-space: pre-wrap;
  word-break: break-all;
  color: var(--nw-text-2);
}

.log-tail__line.is-error {
  color: var(--nw-error);
}

.log-tail__line.is-warn {
  color: var(--nw-warning);
}

.log-tail__line.is-debug {
  color: var(--nw-info);
}

.log-tail__line.is-success {
  color: var(--nw-success);
}

.log-tail__empty {
  padding: var(--nw-sp-4) 0;
  text-align: center;
  color: var(--nw-text-3);
  font-family: var(--nw-font);
}
</style>
