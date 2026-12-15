<script setup lang="ts">
/** Agent 对话内联视觉设计稿预览卡片：零脚本沙箱缩放预览、告警角标、查看弹窗与一键按稿生成草稿。 */
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { AlertTriangle, Maximize2, Sparkles } from 'lucide-vue-next'
import { NButton, NTag, NTooltip } from 'naive-ui'
import type { EditorDesignMockup } from '../../../../../../shared/dto/studio-editor'

const props = defineProps<{
  readonly mockup: EditorDesignMockup
  readonly disabled?: boolean
}>()

const emit = defineEmits<{
  open: [mockupId: string]
  implement: [mockup: EditorDesignMockup]
}>()

const { t } = useI18n()
const stageRef = ref<HTMLElement | null>(null)
const stageWidth = ref(320)
let ro: ResizeObserver | null = null

const scale = computed(() => {
  const maxW = Math.max(160, stageWidth.value)
  const maxH = 190
  return Math.min(maxW / props.mockup.width, maxH / props.mockup.height, 1)
})

const boxHeight = computed(() => Math.max(90, Math.round(props.mockup.height * scale.value)))

onMounted(() => {
  if (!stageRef.value) return
  stageWidth.value = stageRef.value.clientWidth || 320
  ro = new ResizeObserver((entries) => {
    const w = entries[0]?.contentRect.width
    if (w && w > 0) stageWidth.value = w
  })
  ro.observe(stageRef.value)
})

onBeforeUnmount(() => {
  ro?.disconnect()
  ro = null
})
</script>

<template>
  <section class="mockup-card">
    <header class="mockup-card__head">
      <div class="mockup-card__title-wrap">
        <NTag size="small" type="info" :bordered="false">{{ mockup.variantId }}</NTag>
        <span class="mockup-card__title">{{ mockup.title }}</span>
      </div>
      <div class="mockup-card__meta">
        <span class="mockup-card__dim">{{ `${mockup.width}×${mockup.height}` }}</span>
        <NTooltip v-if="mockup.warningCount > 0" placement="top">
          <template #trigger>
            <NTag size="small" type="warning" :bordered="false">
              <template #icon><AlertTriangle :size="11" /></template>
              {{ mockup.warningCount }}
            </NTag>
          </template>
          {{ t('studioEditor.agentChat.mockupWarningsTip', { n: mockup.warningCount }) }}
        </NTooltip>
      </div>
    </header>

    <div ref="stageRef" class="mockup-card__stage" :style="{ height: `${boxHeight}px` }">
      <div
        class="mockup-card__frame-wrap"
        :style="{
          width: `${mockup.width}px`,
          height: `${mockup.height}px`,
          transform: `scale(${scale})`
        }"
      >
        <iframe
          class="mockup-card__iframe"
          sandbox=""
          referrerpolicy="no-referrer"
          :width="mockup.width"
          :height="mockup.height"
          :srcdoc="mockup.compiledHtml"
          :aria-label="mockup.title"
        />
      </div>
      <button
        type="button"
        class="mockup-card__hit"
        :aria-label="t('studioEditor.agentChat.viewMockup')"
        @click="emit('open', mockup.id)"
      />
    </div>

    <p v-if="mockup.notes" class="mockup-card__notes">{{ mockup.notes }}</p>

    <footer class="mockup-card__foot">
      <NButton size="small" secondary @click="emit('open', mockup.id)">
        <template #icon><Maximize2 :size="12" /></template>
        {{ t('studioEditor.agentChat.viewMockup') }}
      </NButton>
      <NButton
        size="small"
        type="primary"
        secondary
        :disabled="disabled"
        @click="emit('implement', mockup)"
      >
        <template #icon><Sparkles :size="12" /></template>
        {{ t('studioEditor.agentChat.implementMockup') }}
      </NButton>
    </footer>
  </section>
</template>

<style scoped>
.mockup-card {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 6px;
  min-width: 0;
  max-width: 100%;
  padding: 8px;
  border: 1px solid var(--nw-border);
  border-radius: var(--nw-radius-md);
  background: var(--nw-bg-panel);
  overflow: hidden;
}

.mockup-card__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  min-width: 0;
}

.mockup-card__title-wrap {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.mockup-card__title {
  font-size: var(--nw-fs-xs);
  font-weight: 600;
  color: var(--nw-text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mockup-card__meta {
  display: flex;
  align-items: center;
  gap: 5px;
  flex-shrink: 0;
}

.mockup-card__dim {
  font-family: var(--nw-mono);
  font-size: var(--nw-fs-xs);
  color: var(--nw-text-3);
}

.mockup-card__stage {
  position: relative;
  width: 100%;
  border: 1px solid var(--nw-border);
  border-radius: var(--nw-radius-sm);
  background: var(--nw-bg-base);
  overflow: hidden;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: border-color var(--nw-dur-fast) var(--nw-ease);
}

.mockup-card__stage:hover {
  border-color: var(--nw-primary);
}

.mockup-card__frame-wrap {
  flex: none;
  transform-origin: center center;
  pointer-events: none;
}

.mockup-card__iframe {
  display: block;
  border: none;
  background: transparent;
}

.mockup-card__hit {
  position: absolute;
  inset: 0;
  border: none;
  padding: 0;
  background: transparent;
  cursor: pointer;
}

.mockup-card__hit:hover {
  background: color-mix(in srgb, var(--nw-primary) 6%, transparent);
}

.mockup-card__notes {
  margin: 0;
  font-size: var(--nw-fs-xs);
  color: var(--nw-text-2);
  line-height: 1.45;
  overflow-wrap: anywhere;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.mockup-card__foot {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}
</style>
