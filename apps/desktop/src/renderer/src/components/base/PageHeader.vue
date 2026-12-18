<script setup lang="ts">
/** 页面头部：面包屑、标题、元信息与操作区。文本由调用方翻译后传入。 */
defineProps<{
  title: string
  crumbs?: string[]
}>()
</script>

<template>
  <header class="page-header">
    <div class="page-header__main">
      <nav v-if="crumbs?.length" class="page-header__crumbs">
        <span v-for="crumb in crumbs" :key="crumb">{{ crumb }}</span>
      </nav>
      <h1 class="page-header__title">{{ title }}</h1>
      <div v-if="$slots.meta" class="page-header__meta"><slot name="meta" /></div>
    </div>
    <div v-if="$slots.actions" class="page-header__actions"><slot name="actions" /></div>
  </header>
</template>

<style scoped>
.page-header {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: var(--nw-sp-4);
  flex-wrap: wrap;
}

.page-header__crumbs {
  display: flex;
  gap: var(--nw-sp-1);
  font-size: var(--nw-fs-sm);
  color: var(--nw-text-3);
}

.page-header__crumbs span + span::before {
  content: '/';
  margin-right: var(--nw-sp-1);
}

.page-header__title {
  margin: 2px 0;
  font-size: var(--nw-fs-xl);
  font-weight: 600;
  line-height: 1.25;
  letter-spacing: -0.02em;
}

.page-header__meta {
  display: flex;
  gap: 14px;
  flex-wrap: wrap;
  font-size: var(--nw-fs-sm);
  color: var(--nw-text-2);
}

.page-header__actions {
  display: flex;
  gap: var(--nw-sp-2);
}
</style>
