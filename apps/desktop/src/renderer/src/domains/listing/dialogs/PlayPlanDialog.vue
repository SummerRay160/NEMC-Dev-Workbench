<script setup lang="ts">
/** 批量加入模组畅玩计划：左侧可选（固定筛选）、右侧已选，选择期限后二次确认（components.md §4.4）。 */
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { NButton, NDataTable, NInput, NSelect, useMessage, type DataTableColumns } from 'naive-ui'
import { ArrowLeft, ArrowRight } from 'lucide-vue-next'
import type { PlayPlanCandidate } from '../../../../../shared/dto/listing'
import AppDialog from '../../../components/base/AppDialog.vue'
import { useLoader, useRequest } from '../../../composables/use-request'
import { listingApi } from '../listing-api'
import { typeLabel } from '../listing-format'
import { useConfirm } from '../../../composables/use-confirm'
import { tableScrollX } from '../../../components/base/table-width'

const MONTHS = [6, 12, 36, 0] as const

const props = defineProps<{ show: boolean; typeNames: Readonly<Record<number, string>> }>()
const emit = defineEmits<{ close: []; done: []; agreement: [] }>()
const { t } = useI18n()
const message = useMessage()
const confirm = useConfirm()
const { run } = useRequest()
const keyword = ref('')
const page = ref(1)
const pageSize = ref(5)
const leftChecked = ref<string[]>([])
const rightChecked = ref<string[]>([])
const selected = ref<PlayPlanCandidate[]>([])
const months = ref<number | null>(null)
const busy = ref(false)
const left = useLoader(() =>
  listingApi.candidates(keyword.value, (page.value - 1) * pageSize.value, pageSize.value)
)

const chosen = computed(() => new Set(selected.value.map((c) => c.id)))
const monthLabel = (m: number) => t(`listing.dialogs.playPlan.monthOptions.m${m}`)
const monthOptions = computed(() => MONTHS.map((m) => ({ value: m, label: monthLabel(m) })))

function columns(disabled: boolean): DataTableColumns<PlayPlanCandidate> {
  return [
    { type: 'selection', disabled: (r) => disabled && chosen.value.has(r.id) },
    {
      title: t('listing.columns.name'),
      key: 'name',
      minWidth: 200,
      render: (r) => `${r.name} (${r.id})`
    },
    {
      title: t('listing.columns.type'),
      key: 'type',
      width: 110,
      render: (r) => typeLabel(r.type, props.typeNames, t)
    }
  ]
}

const leftPagination = computed(() => ({
  page: page.value,
  pageSize: pageSize.value,
  pageSizes: [5, 10, 20, 50, 100],
  showSizePicker: true,
  itemCount: left.data.value?.total ?? 0,
  prefix: ({ itemCount }: { itemCount?: number }) => t('listing.total', { n: itemCount ?? 0 }),
  onUpdatePage: (p: number) => {
    page.value = p
    void left.load()
  },
  onUpdatePageSize: (size: number) => {
    pageSize.value = size
    page.value = 1
    void left.load()
  }
}))

function reset(): void {
  keyword.value = ''
  page.value = 1
  leftChecked.value = []
  rightChecked.value = []
  selected.value = []
  months.value = null
}

watch(
  () => props.show,
  (show) => {
    if (!show) return
    reset()
    void left.load()
  }
)

function search(): void {
  page.value = 1
  void left.load()
}

function add(): void {
  const rows = left.data.value?.items ?? []
  const picked = rows.filter((r) => leftChecked.value.includes(r.id) && !chosen.value.has(r.id))
  selected.value = [...selected.value, ...picked]
  leftChecked.value = []
}

function remove(): void {
  selected.value = selected.value.filter((r) => !rightChecked.value.includes(r.id))
  rightChecked.value = []
}

async function join(): Promise<void> {
  if (selected.value.length === 0)
    return void message.warning(t('listing.dialogs.playPlan.needItems'))
  if (months.value === null) return void message.warning(t('listing.dialogs.playPlan.needMonths'))
  const term = monthLabel(months.value)
  if (
    !(await confirm({
      content: t('listing.dialogs.playPlan.confirm', { n: selected.value.length, months: term })
    }))
  )
    return
  busy.value = true
  const ids = selected.value.map((r) => r.id)
  const done = await run(
    () => listingApi.joinPlayPlan({ months: months.value ?? 0, ids }),
    t('listing.dialogs.playPlan.done')
  )
  busy.value = false
  if (done === undefined) return
  reset()
  void left.load()
  emit('done')
}
</script>

<template>
  <AppDialog
    :show="show"
    :title="t('listing.dialogs.playPlan.title')"
    size="xl"
    :mask-closable="false"
    @close="emit('close')"
  >
    <div class="plan">
      <section class="plan__side">
        <h4>{{ t('listing.dialogs.playPlan.available') }}</h4>
        <div class="plan__search">
          <NInput
            v-model:value="keyword"
            size="small"
            clearable
            :placeholder="t('listing.dialogs.playPlan.keyword')"
            @keydown.enter="search"
          />
          <NButton size="small" @click="search">{{ t('listing.dialogs.playPlan.search') }}</NButton>
        </div>
        <NDataTable
          v-model:checked-row-keys="leftChecked"
          remote
          size="small"
          :columns="columns(true)"
          :scroll-x="tableScrollX(columns(true))"
          :data="[...(left.data.value?.items ?? [])]"
          :loading="left.loading.value"
          :row-key="(r: PlayPlanCandidate) => r.id"
          :row-class-name="(r: PlayPlanCandidate) => (chosen.has(r.id) ? 'is-chosen' : '')"
          :pagination="leftPagination"
          :max-height="320"
        />
      </section>
      <div class="plan__moves">
        <NButton size="small" :disabled="leftChecked.length === 0" @click="add">
          <template #icon><ArrowRight :size="14" /></template
          >{{ t('listing.dialogs.playPlan.add') }}
        </NButton>
        <NButton size="small" :disabled="rightChecked.length === 0" @click="remove">
          <template #icon><ArrowLeft :size="14" /></template
          >{{ t('listing.dialogs.playPlan.remove') }}
        </NButton>
      </div>
      <section class="plan__side">
        <h4>{{ t('listing.dialogs.playPlan.selected') }}</h4>
        <NDataTable
          v-model:checked-row-keys="rightChecked"
          size="small"
          :columns="columns(false)"
          :scroll-x="tableScrollX(columns(false))"
          :data="selected"
          :row-key="(r: PlayPlanCandidate) => r.id"
          :max-height="360"
        />
      </section>
    </div>
    <template #action>
      <div class="plan__footer">
        <p class="plan__agree">
          {{ t('listing.dialogs.playPlan.agreeBefore')
          }}<NButton text type="primary" @click="emit('agreement')">{{
            t('listing.dialogs.playPlan.agreement')
          }}</NButton>
        </p>
        <div class="actions">
          <NSelect
            v-model:value="months"
            class="plan__months"
            :options="monthOptions"
            :placeholder="t('listing.dialogs.playPlan.months')"
          />
          <NButton type="primary" :loading="busy" @click="join">{{
            t('listing.dialogs.playPlan.join')
          }}</NButton>
          <NButton @click="reset">{{ t('listing.dialogs.playPlan.reset') }}</NButton>
        </div>
      </div>
    </template>
  </AppDialog>
</template>

<style scoped>
.plan {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
  gap: var(--nw-sp-3);
  align-items: start;
}

.plan__side {
  display: grid;
  gap: var(--nw-sp-2);
  min-width: 0;
}

.plan__side h4 {
  margin: 0;
  font-size: var(--nw-fs-sm);
  font-weight: 500;
}

.plan__search {
  display: flex;
  gap: var(--nw-sp-2);
}

.plan__moves {
  display: grid;
  gap: var(--nw-sp-2);
  align-self: center;
}

.plan :deep(.is-chosen td) {
  color: var(--nw-info);
}

.plan__footer {
  display: grid;
  gap: var(--nw-sp-2);
}

.plan__agree {
  margin: 0;
  font-size: var(--nw-fs-sm);
  color: var(--nw-text-2);
}

.plan__months {
  width: 180px;
}

.actions {
  display: flex;
  justify-content: flex-end;
  align-items: center;
  gap: var(--nw-sp-2);
}
</style>
