<script setup lang="ts">
/** 检查器可折叠分组外壳：使用 grid-collapse 动画，仅展开时渲染内部表单。 */
import { ChevronRight } from 'lucide-vue-next'

defineProps<{
  readonly title: string
  readonly open: boolean
}>()

const emit = defineEmits<{
  toggle: []
}>()
</script>

<template>
  <div class="group">
    <button type="button" class="sec-head" @click="emit('toggle')">
      <ChevronRight :size="13" class="sec-head__chev" :class="{ 'is-open': open }" />
      <span>{{ title }}</span>
    </button>
    <Transition name="nw-grid-collapse">
      <div v-if="open" class="nw-grid-collapse">
        <div class="nw-grid-collapse__inner sec-body">
          <slot />
        </div>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
.group {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding-bottom: var(--nw-sp-3);
  border-bottom: 1px solid var(--nw-border);
  flex-shrink: 0;
}
.sec-head {
  height: var(--nw-h-sm);
  padding: 0 2px;
  border: none;
  background: transparent;
  color: var(--nw-text-2);
  font-size: var(--nw-fs-xs);
  font-weight: 600;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  cursor: pointer;
  text-align: left;
}
.sec-head:hover {
  color: var(--nw-text);
}
.sec-head__chev {
  color: var(--nw-text-3);
  transition: transform var(--nw-dur-fast) var(--nw-ease-out);
}
.sec-head__chev.is-open {
  transform: rotate(90deg);
}
.sec-body {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
</style>
