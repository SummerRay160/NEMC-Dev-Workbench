<script setup lang="ts">
/**
 * 可收起的卡片：点击标题行展开或收起，正文高度过渡。收起时在标题旁显示摘要（summary 插槽），
 * 右侧的 extra 插槽放不随收起变化的操作或状态（点击不会切换）。
 */
import { ChevronRight } from 'lucide-vue-next'
import { NCard } from 'naive-ui'
import { collapseTransition } from '../../lib/collapse-transition'
import HelpTip from './HelpTip.vue'

defineProps<{ title: string; help?: string }>()
const open = defineModel<boolean>('open', { default: false })
</script>

<template>
  <NCard class="collapsible-card" :class="{ 'is-open': open }">
    <template #header>
      <button
        type="button"
        class="collapsible-card__head"
        :aria-expanded="open"
        @click="open = !open"
      >
        <ChevronRight :size="16" class="collapsible-card__chevron" />
        <span class="collapsible-card__title">{{ title }}</span>
        <HelpTip v-if="help" :text="help" />
        <span class="collapsible-card__summary"><slot name="summary" /></span>
      </button>
    </template>
    <template #header-extra>
      <slot name="extra" />
    </template>
    <Transition name="nw-collapse" v-bind="collapseTransition">
      <div v-if="open" class="collapsible-card__body"><slot /></div>
    </Transition>
  </NCard>
</template>

<style scoped>
/* 收起时只剩标题行；展开后以细分隔线切分头部与主体，保持规整内边距并严格裁剪圆角 */
.collapsible-card {
  overflow: hidden;
  transition: border-color var(--nw-dur) var(--nw-ease);
}

.collapsible-card.is-open {
  border-color: var(--nw-border-strong);
}

.collapsible-card > :deep(.n-card-header) {
  padding: 14px var(--nw-sp-5);
  transition:
    padding var(--nw-dur) var(--nw-ease),
    background-color var(--nw-dur-fast) var(--nw-ease);
}

.collapsible-card > :deep(.n-card-header:hover) {
  background: color-mix(in srgb, var(--nw-bg-strong) 48%, var(--nw-bg-raised));
}

.collapsible-card > :deep(.n-card-content) {
  padding: 0 var(--nw-sp-5) var(--nw-sp-5);
  transition: padding var(--nw-dur) var(--nw-ease);
}

.collapsible-card:not(.is-open) > :deep(.n-card-content) {
  padding-bottom: 0;
}

.collapsible-card__head {
  display: flex;
  align-items: center;
  gap: var(--nw-sp-2);
  width: 100%;
  min-width: 0;
  padding: 0;
  border: 0;
  background: none;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.collapsible-card__chevron {
  flex: none;
  color: var(--nw-text-3);
  transition:
    transform var(--nw-dur) var(--nw-ease),
    color var(--nw-dur-fast) var(--nw-ease);
}

.is-open .collapsible-card__chevron {
  transform: rotate(90deg);
  color: var(--nw-text);
}

.collapsible-card__title {
  flex: none;
  font-weight: 600;
}

.collapsible-card__summary {
  display: inline-flex;
  align-items: center;
  gap: var(--nw-sp-2);
  min-width: 0;
  font-size: var(--nw-fs-sm);
  font-weight: 400;
  color: var(--nw-text-3);
}

.collapsible-card__body {
  padding-top: var(--nw-sp-4);
  border-top: 1px solid var(--nw-border);
}
</style>
