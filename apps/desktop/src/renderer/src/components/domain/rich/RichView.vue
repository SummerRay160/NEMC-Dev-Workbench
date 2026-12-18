<script setup lang="ts">
/** 只读展示富文本：经 Quill 解析后渲染，与 RichEditor 共用排版规则，不直接插入原始 HTML。 */
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { RICH_PAPER } from '../../../theme/tokens'
import { createRichQuill, type RichQuill, type RichToolset } from './rich-quill'

const props = withDefaults(
  defineProps<{
    html: string
    toolset?: RichToolset
    tone?: 'paper' | 'app'
    surface?: boolean
  }>(),
  { toolset: 'full', tone: 'paper', surface: false }
)
const host = ref<HTMLElement | null>(null)
const rich = shallowRef<RichQuill | null>(null)
const paper = computed(() =>
  props.tone === 'paper'
    ? {
        '--rich-content-ink': RICH_PAPER.text,
        '--rich-content-link': RICH_PAPER.link,
        '--rich-content-paper': RICH_PAPER.background
      }
    : {
        '--rich-content-ink': RICH_PAPER.idleText,
        '--rich-content-link': RICH_PAPER.idleLink,
        '--rich-content-paper': 'transparent'
      }
)

onMounted(() => {
  if (!host.value) return
  rich.value = createRichQuill(host.value, { toolset: props.toolset, readOnly: true })
  rich.value.load(props.html)
})

onBeforeUnmount(() => {
  rich.value = null
})

watch(
  () => props.html,
  (html) => rich.value?.load(html)
)
</script>

<template>
  <div
    ref="host"
    class="rich-view nw-rich-content"
    :class="{ 'rich-view--surface': surface && tone === 'paper' }"
    :style="paper"
  />
</template>

<style scoped>
.rich-view {
  color: var(--rich-content-ink);
  user-select: text;
  transition:
    background-color var(--nw-dur) var(--nw-ease),
    color var(--nw-dur) var(--nw-ease),
    border-color var(--nw-dur) var(--nw-ease);
}

.rich-view--surface {
  background: var(--rich-content-paper);
  border: 1px solid var(--nw-border);
  border-radius: var(--nw-radius-md);
}

.rich-view :deep(.ql-editor) {
  padding: 0;
}

.rich-view--surface :deep(.ql-editor) {
  padding: var(--nw-sp-3) var(--nw-sp-4);
}

.rich-view :deep(.ql-editor a) {
  cursor: pointer;
}

.rich-view :deep(.ql-editor img) {
  cursor: default;
}
</style>
