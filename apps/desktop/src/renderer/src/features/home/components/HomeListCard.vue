<script setup lang="ts">
/** 首页的列表卡片：标题（可带数量）、右上角链接、逐项入场的列表；新闻与待处理共用。 */
import { useI18n } from 'vue-i18n'
import { NBadge, NCard } from 'naive-ui'
import { ChevronRight } from 'lucide-vue-next'

export interface HomeListItem {
  readonly key: string
  readonly text: string
  /** token 名，左侧圆点的颜色；不传则不显示圆点。 */
  readonly tone?: string
  readonly meta?: string
}

defineProps<{
  title: string
  items: readonly HomeListItem[]
  empty: string
  count?: number
  more?: string
}>()
const emit = defineEmits<{ open: [key: string]; more: [] }>()
const { t } = useI18n()
</script>

<template>
  <NCard size="small" class="list-card">
    <template #header>
      <span class="list-card__title">
        {{ title }}
        <NBadge v-if="count" :value="count" :max="99" />
      </span>
    </template>
    <template v-if="more" #header-extra>
      <button type="button" class="list-card__more" @click="emit('more')">{{ more }}</button>
    </template>
    <ul v-if="items.length" class="list-card__list">
      <li v-for="(item, i) in items" :key="item.key" class="nw-rise" :style="{ '--i': i }">
        <button type="button" class="list-card__item" @click="emit('open', item.key)">
          <i v-if="item.tone" :style="{ background: `var(--nw-${item.tone})` }" />
          <span class="list-card__text">{{ item.text }}</span>
          <small v-if="item.meta">{{ item.meta }}</small>
          <ChevronRight :size="14" class="list-card__chevron" :aria-label="t('home.open')" />
        </button>
      </li>
    </ul>
    <p v-else class="list-card__empty">{{ empty }}</p>
  </NCard>
</template>

<style scoped>
.list-card {
  overflow: hidden;
}

.list-card :deep(.n-card-header) {
  padding: 12px var(--nw-sp-4);
  border-bottom: 1px solid var(--nw-border);
}

.list-card :deep(.n-card-content) {
  padding: 0;
}

.list-card__title {
  display: inline-flex;
  align-items: center;
  gap: var(--nw-sp-2);
  font-size: var(--nw-fs-sm);
  font-weight: 600;
}

.list-card__more {
  padding: 0;
  border: 0;
  background: none;
  color: var(--nw-text-3);
  font: inherit;
  font-size: var(--nw-fs-xs);
  cursor: pointer;
  transition: color var(--nw-dur) var(--nw-ease);
}

.list-card__more:hover {
  color: var(--nw-primary-hover);
}

.list-card__list {
  display: grid;
  margin: 0;
  padding: 0;
  list-style: none;
}

.list-card__list > li + li {
  border-top: 1px solid var(--nw-border);
}

.list-card__item {
  display: flex;
  align-items: center;
  gap: var(--nw-sp-3);
  width: 100%;
  padding: 11px var(--nw-sp-4);
  border: 0;
  background: transparent;
  color: var(--nw-text);
  font: inherit;
  font-size: var(--nw-fs-sm);
  text-align: left;
  cursor: pointer;
  transition: background-color var(--nw-dur-fast) var(--nw-ease);
}

.list-card__item:hover {
  background: color-mix(in srgb, var(--nw-bg-strong) 48%, transparent);
}

.list-card__item i {
  flex: none;
  width: 6px;
  height: 6px;
  border-radius: 50%;
}

.list-card__text {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.list-card__item small {
  flex: none;
  font-size: var(--nw-fs-xs);
  color: var(--nw-text-3);
}

.list-card__chevron {
  flex: none;
  color: var(--nw-text-3);
  transition:
    transform var(--nw-dur-fast) var(--nw-ease),
    color var(--nw-dur-fast) var(--nw-ease);
}

.list-card__item:hover .list-card__chevron {
  transform: translateX(2px);
  color: var(--nw-text-2);
}

.list-card__empty {
  margin: 0;
  padding: var(--nw-sp-5) var(--nw-sp-4);
  text-align: center;
  font-size: var(--nw-fs-sm);
  color: var(--nw-text-3);
}
</style>
