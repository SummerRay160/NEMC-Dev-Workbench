<script setup lang="ts">
/** 关联平台组件：搜索当前账号的上架列表，选择一个组件；已关联与类别和项目类型不一致的组件不可选。 */
import { ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { NButton, NRadio, NRadioGroup, NSpin, NTag } from 'naive-ui'
import type { ProjectType } from '@workbench/shared'
import AppDialog from '../../../../components/base/AppDialog.vue'
import SearchInput from '../../../../components/base/SearchInput.vue'
import { categoryMismatch } from '../../composables/eligibility'
import { useComponentPicker } from '../../composables/use-component-picker'
import { categoryKey } from '../../labels'

const props = defineProps<{
  show: boolean
  busy: boolean
  bound: readonly string[]
  /** 项目类型：类别不一致的组件锁定。 */
  projectType: ProjectType | null
}>()
const emit = defineEmits<{ close: []; submit: [componentId: string] }>()
const { t } = useI18n()
const { keyword, items, loading, search } = useComponentPicker()
const picked = ref<string | null>(null)

const mismatch = (category: number): boolean => categoryMismatch(props.projectType, category)

watch(
  () => props.show,
  (show) => {
    if (!show) return
    picked.value = null
    void search()
  }
)

function submit(): void {
  if (picked.value && !props.busy) emit('submit', picked.value)
}
</script>
<template>
  <AppDialog
    :show="show"
    :title="t('projects.detail.picker.title')"
    size="md"
    @close="emit('close')"
  >
    <div class="picker">
      <SearchInput
        v-model:value="keyword"
        :placeholder="t('projects.detail.picker.search')"
        @keyup.enter="search"
        @clear="search"
      />
      <NSpin :show="loading" size="small">
        <NRadioGroup v-if="items.length" v-model:value="picked" class="picker__list">
          <NRadio
            v-for="item in items"
            :key="item.id"
            :value="item.id"
            :disabled="bound.includes(item.id) || mismatch(item.category)"
            class="picker__row"
          >
            <span class="picker__item">
              <span class="picker__name">{{ item.name }}</span>
              <span class="picker__id">{{ item.id }}</span>
              <NTag size="small" :bordered="false">{{ t(categoryKey(item.category)) }}</NTag>
              <NTag v-if="bound.includes(item.id)" size="small" :bordered="false">
                {{ t('projects.detail.picker.bound') }}
              </NTag>
              <NTag
                v-else-if="mismatch(item.category)"
                size="small"
                :bordered="false"
                type="warning"
              >
                {{ t('projects.detail.picker.mismatch') }}
              </NTag>
            </span>
          </NRadio>
        </NRadioGroup>
        <p v-else-if="!loading" class="picker__empty">{{ t('projects.detail.picker.empty') }}</p>
      </NSpin>
    </div>
    <template #action>
      <div class="actions">
        <NButton :disabled="busy" @click="emit('close')">{{ t('common.cancel') }}</NButton>
        <NButton type="primary" :disabled="!picked" :loading="busy" @click="submit">
          {{ t('projects.detail.picker.submit') }}
        </NButton>
      </div>
    </template>
  </AppDialog>
</template>

<style scoped>
.picker {
  display: grid;
  gap: var(--nw-sp-3);
}

.picker__list {
  display: grid;
  gap: var(--nw-sp-1);
  min-height: 120px;
}

.picker__row {
  padding: var(--nw-sp-2) var(--nw-sp-3);
  border: 1px solid var(--nw-border);
  border-radius: var(--nw-radius-md);
}

.picker__item {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--nw-sp-2);
}

.picker__id {
  font-family: var(--nw-mono);
  font-size: var(--nw-fs-sm);
  color: var(--nw-text-3);
}

.picker__empty {
  margin: 0;
  padding: var(--nw-sp-6) 0;
  text-align: center;
  color: var(--nw-text-3);
}

.actions {
  display: flex;
  justify-content: flex-end;
  gap: var(--nw-sp-2);
}
</style>
