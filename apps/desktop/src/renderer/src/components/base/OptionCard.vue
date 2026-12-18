<script setup lang="ts">
/** 选项卡片：在几种方式或模板中单选一项（组件规范「选项卡片」）。文本由调用方翻译后传入。 */
import type { Component } from 'vue'

defineProps<{
  icon: Component
  title: string
  description?: string
  active?: boolean
}>()
const emit = defineEmits<{ select: [] }>()
</script>

<template>
  <button
    type="button"
    role="radio"
    class="option nw-pressable"
    :class="{ 'is-active nw-grad-frame nw-beam-top': active }"
    :aria-checked="active"
    @click="emit('select')"
  >
    <span class="option__icon"><component :is="icon" :size="18" /></span>
    <span class="option__main">
      <b>{{ title }}</b>
      <span v-if="description">{{ description }}</span>
    </span>
  </button>
</template>

<style scoped>
.option {
  display: flex;
  align-items: flex-start;
  gap: var(--nw-sp-3);
  width: 100%;
  padding: var(--nw-sp-3) var(--nw-sp-4);
  overflow: hidden;
  border: 1px solid var(--nw-border);
  border-radius: var(--nw-radius-lg);
  background: var(--nw-bg-raised);
  color: var(--nw-text-2);
  text-align: left;
  font: inherit;
  cursor: pointer;
  transition:
    border-color var(--nw-dur) var(--nw-ease),
    background-color var(--nw-dur) var(--nw-ease),
    transform var(--nw-dur-fast) var(--nw-ease);
}

.option:hover {
  border-color: var(--nw-border-control);
  background: color-mix(in srgb, var(--nw-bg-strong) 38%, var(--nw-bg-raised));
}

.option.is-active {
  border-color: transparent;
  background:
    radial-gradient(280px 120px at 0% 0%, var(--nw-primary-soft), transparent 72%) padding-box,
    linear-gradient(var(--nw-bg-raised), var(--nw-bg-raised)) padding-box,
    var(--nw-border-grad) border-box;
}

.option.is-active .option__icon,
.option__icon {
  transition:
    background-color var(--nw-dur) var(--nw-ease),
    color var(--nw-dur) var(--nw-ease);
}

.option__icon {
  width: 32px;
  height: 32px;
  display: grid;
  place-items: center;
  flex: none;
  border-radius: var(--nw-radius-md);
  background: var(--nw-bg-strong);
  color: var(--nw-text);
}

.option.is-active .option__icon {
  background: var(--nw-primary);
  color: var(--nw-on-primary);
}

.option__main {
  display: grid;
  gap: 2px;
  min-width: 0;
}

.option__main b {
  color: var(--nw-text);
  font-weight: 600;
}

.option__main span {
  font-size: var(--nw-fs-sm);
  color: var(--nw-text-3);
}
</style>
