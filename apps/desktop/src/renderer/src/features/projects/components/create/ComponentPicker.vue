<script setup lang="ts">
/** 从当前账号的上架列表中选择一个组件（按名称或 ID 搜索第一页）。 */
import { onMounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { NButton, NSpin } from 'naive-ui'
import SearchInput from '../../../../components/base/SearchInput.vue'
import { useComponentPicker, type PickerItem } from '../../composables/use-component-picker'

const emit = defineEmits<{ pick: [component: PickerItem] }>()
const { t } = useI18n()
const picker = useComponentPicker()
const { keyword, items, loading } = picker

onMounted(picker.search)
</script>

<template>
  <div class="picker">
    <SearchInput
      v-model:value="keyword"
      :placeholder="t('projects.detail.picker.search')"
      @keyup.enter="picker.search"
    />
    <NSpin :show="loading" size="small">
      <ul v-if="items.length" class="picker__list">
        <li v-for="item in items" :key="item.id">
          <button type="button" class="picker__item" @click="emit('pick', item)">
            <span class="picker__name">{{ item.name }}</span>
            <span class="picker__id">{{ item.id }}</span>
          </button>
        </li>
      </ul>
      <p v-else-if="!loading" class="picker__empty">{{ t('projects.detail.picker.empty') }}</p>
    </NSpin>
    <NButton text size="small" class="picker__more" @click="picker.search">
      {{ t('projects.actions.refresh') }}
    </NButton>
  </div>
</template>

<style scoped>
.picker {
  display: grid;
  gap: var(--nw-sp-2);
}

.picker__list {
  display: grid;
  max-height: 260px;
  margin: 0;
  padding: 0;
  overflow-y: auto;
  list-style: none;
}

.picker__item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--nw-sp-3);
  width: 100%;
  padding: 8px 10px;
  border: 0;
  border-radius: var(--nw-radius-sm);
  background: transparent;
  color: var(--nw-text);
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.picker__item:hover {
  background: var(--nw-bg-strong);
}

.picker__name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.picker__id {
  color: var(--nw-text-3);
  font-family: var(--nw-mono);
  font-size: var(--nw-fs-sm);
}

.picker__empty {
  margin: 0;
  padding: var(--nw-sp-3);
  color: var(--nw-text-3);
}

.picker__more {
  justify-self: start;
}
</style>
