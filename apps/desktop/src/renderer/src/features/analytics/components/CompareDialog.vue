<script setup lang="ts">
/** 对比项设置：左侧按名称搜索、滚动加载，右侧为已选资源；确认后回传（docs/internal/platform/features/data-income.md §4.2）。 */
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { NButton, NCheckbox, NSpin, NTabs, NTab, useMessage } from 'naive-ui'
import { X } from 'lucide-vue-next'
import type { AnalyticsItemRef, AnalyticsTab } from '../../../../../shared/dto/analytics'
import AppDialog from '../../../components/base/AppDialog.vue'
import SearchInput from '../../../components/base/SearchInput.vue'
import { useRequest } from '../../../composables/use-request'
import { analyticsApi } from '../analytics-api'
import { toneAt, type SelectedItem } from '../composables/metrics'

const props = defineProps<{
  show: boolean
  tab: AnalyticsTab
  initial: readonly SelectedItem[]
  limit: number
  source: 'recent' | 'mine'
}>()
const emit = defineEmits<{ close: []; confirm: [items: SelectedItem[]] }>()
const { t } = useI18n()
const message = useMessage()
const { run } = useRequest()

const keyword = ref('')
const list = ref<AnalyticsItemRef[]>([])
const total = ref(0)
const loading = ref(false)
const picked = ref<SelectedItem[]>([])
let timer: ReturnType<typeof setTimeout> | undefined
let token = 0

const pickedIds = computed(() => new Set(picked.value.map((p) => p.id)))
const placeholder = computed(() =>
  t(props.tab === 'lobby' ? 'analytics.compare.lobbyPlaceholder' : 'analytics.compare.placeholder')
)

async function load(reset: boolean): Promise<void> {
  const current = ++token
  loading.value = true
  const start = reset ? 0 : list.value.length
  const page = await run(() => analyticsApi.pick(props.tab, keyword.value, start))
  if (current !== token) return
  loading.value = false
  if (!page) return
  list.value = reset ? [...page.items] : [...list.value, ...page.items]
  total.value = page.total
}

/** 距底部 15px 时加载下一页。 */
function onScroll(e: Event): void {
  const el = e.target as HTMLElement
  const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 15
  if (nearBottom && !loading.value && list.value.length < total.value) void load(false)
}

function toggle(item: AnalyticsItemRef, checked: boolean): void {
  if (!checked) {
    picked.value = picked.value.filter((p) => p.id !== item.id)
    return
  }
  if (picked.value.length >= props.limit) {
    message.warning(t('analytics.compare.overLimit', { n: props.limit }))
    return
  }
  picked.value = [...picked.value, { id: item.id, name: item.name }]
}

watch(keyword, () => {
  clearTimeout(timer)
  timer = setTimeout(() => void load(true), 500)
})

watch(
  () => props.show,
  (show) => {
    if (!show) return
    picked.value = [...props.initial]
    keyword.value = ''
    void load(true)
  },
  { immediate: true }
)
</script>

<template>
  <AppDialog :show="show" :title="t('analytics.compare.title')" size="lg" @close="emit('close')">
    <div class="pick">
      <SearchInput v-model:value="keyword" :placeholder="placeholder" />
      <div class="pick__count">
        <span>{{ t('analytics.compare.selected', { n: picked.length, max: limit }) }}</span>
        <NButton v-if="picked.length" text type="primary" size="small" @click="picked = []">{{
          t('analytics.compare.clear')
        }}</NButton>
      </div>
      <div class="pick__body">
        <section class="pick__source">
          <NTabs size="small" type="line" :value="source">
            <NTab :name="source">{{ t(`analytics.compare.${source}`) }}</NTab>
          </NTabs>
          <div class="pick__list" @scroll="onScroll">
            <label
              v-for="(item, i) in list"
              :key="item.id"
              class="pick__row nw-rise"
              :style="{ '--i': i % 10 }"
            >
              <NCheckbox
                :checked="pickedIds.has(item.id)"
                @update:checked="(v: boolean) => toggle(item, v)"
              />
              <span>{{ item.name || item.id }}</span>
            </label>
            <div v-if="loading" class="pick__hint">
              <NSpin size="small" />{{ t('analytics.compare.loading') }}
            </div>
            <div v-else-if="list.length === 0" class="pick__hint">
              {{ t('analytics.common.noData') }}
            </div>
          </div>
        </section>
        <section class="pick__chosen">
          <TransitionGroup name="nw-fade" tag="ul">
            <li v-for="(item, i) in picked" :key="item.id">
              <i :style="{ background: `var(--nw-${toneAt(i)})` }" />
              <span>{{ item.name || item.id }}</span>
              <button
                type="button"
                :aria-label="t('analytics.compare.remove')"
                @click="picked = picked.filter((p) => p.id !== item.id)"
              >
                <X :size="12" />
              </button>
            </li>
          </TransitionGroup>
        </section>
      </div>
    </div>
    <template #action>
      <NButton @click="emit('close')">{{ t('analytics.compare.cancel') }}</NButton>
      <NButton type="primary" @click="emit('confirm', picked)">{{
        t('analytics.compare.confirm')
      }}</NButton>
    </template>
  </AppDialog>
</template>

<style scoped>
.pick {
  display: grid;
  gap: var(--nw-sp-3);
}

.pick__count {
  display: flex;
  align-items: center;
  gap: var(--nw-sp-3);
  font-size: var(--nw-fs-sm);
  color: var(--nw-text-2);
}

.pick__body {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: var(--nw-sp-3);
}

.pick__source,
.pick__chosen {
  min-height: 320px;
  border: 1px solid var(--nw-border);
  border-radius: var(--nw-radius-md);
  background: var(--nw-bg-raised);
}

.pick__source {
  display: grid;
  grid-template-rows: auto minmax(0, 1fr);
  padding: 0 var(--nw-sp-3);
}

.pick__list {
  height: 300px;
  overflow-y: auto;
  padding: var(--nw-sp-2) 0;
}

.pick__row {
  display: flex;
  align-items: center;
  gap: var(--nw-sp-2);
  padding: 6px var(--nw-sp-1);
  border-radius: var(--nw-radius-sm);
  cursor: pointer;
  transition: background-color var(--nw-dur) var(--nw-ease);
}

.pick__row:hover {
  background: var(--nw-bg-strong);
}

.pick__hint {
  display: flex;
  justify-content: center;
  gap: var(--nw-sp-2);
  padding: var(--nw-sp-4) 0;
  font-size: var(--nw-fs-sm);
  color: var(--nw-text-3);
}

.pick__chosen ul {
  display: grid;
  gap: var(--nw-sp-1);
  margin: 0;
  padding: var(--nw-sp-3);
  list-style: none;
}

.pick__chosen li {
  display: flex;
  align-items: center;
  gap: var(--nw-sp-2);
  font-size: var(--nw-fs-sm);
}

.pick__chosen li i {
  flex: none;
  width: 10px;
  height: 10px;
  border-radius: 2px;
}

.pick__chosen li span {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.pick__chosen li button {
  display: inline-flex;
  padding: 2px;
  border: 0;
  border-radius: var(--nw-radius-sm);
  background: none;
  color: var(--nw-text-3);
  cursor: pointer;
  transition: color var(--nw-dur) var(--nw-ease);
}

.pick__chosen li button:hover {
  color: var(--nw-text);
}
</style>
