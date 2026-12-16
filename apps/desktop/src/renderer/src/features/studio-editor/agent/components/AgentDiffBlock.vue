<script setup lang="ts">
/** Agent 结构属性变更统一代码块：在回复卡片摘要与画布对比弹窗间复用。 */
import { computed } from 'vue'
import { formatAgentDiffLines } from '../session/agent-chat-state'
import type { EditorAgentDiffEntry } from '../adapter'

const props = withDefaults(
  defineProps<{
    readonly diffs: readonly EditorAgentDiffEntry[]
    readonly limit?: number
    readonly maxHeight?: number
  }>(),
  {
    limit: undefined,
    maxHeight: 140
  }
)

const lines = computed(() => formatAgentDiffLines(props.diffs, props.limit))
</script>

<template>
  <div v-if="lines.length > 0" class="diff-block" :style="{ maxHeight: `${maxHeight}px` }">
    <div
      v-for="(line, i) in lines"
      :key="i"
      class="diff-block__line"
      :class="line.sign === '+' ? 'is-add' : 'is-del'"
    >
      {{ line.text }}
    </div>
  </div>
</template>

<style scoped>
.diff-block {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 2px;
  min-width: 0;
  max-width: 100%;
  padding: 6px 8px;
  border: 1px solid var(--nw-border);
  border-radius: var(--nw-radius-sm);
  background: var(--nw-bg-base);
  font-family: var(--nw-mono);
  font-size: var(--nw-fs-xs);
  line-height: 1.5;
  overflow: auto;
}

.diff-block__line {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  word-break: break-word;
}

.diff-block__line.is-add {
  color: var(--nw-success);
}

.diff-block__line.is-del {
  color: var(--nw-error);
}
</style>
