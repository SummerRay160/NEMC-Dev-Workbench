<script setup lang="ts">
/** 手机版组件上架管理：筛选、组件列表与按状态的操作（docs/internal/platform/features/components.md §4）。 */
import { computed, onActivated, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { NAlert, NButton, NCard, NSelect, NTab, NTabs } from 'naive-ui'
import { ListChecks, Plus, RefreshCw } from 'lucide-vue-next'
import { isOk } from '@workbench/shared'
import type { ListingCounts, MaintainItem } from '../../../../../shared/dto/listing'
import EmptyState from '../../../components/base/EmptyState.vue'
import PageHeader from '../../../components/base/PageHeader.vue'
import SearchInput from '../../../components/base/SearchInput.vue'
import { useLoader } from '../../../composables/use-request'
import PageLayout from '../../../layouts/PageLayout.vue'
import { useItemBriefsStore } from '../../../stores/item-briefs.store'
import { useSessionStore } from '../../../stores/session.store'
import ListingTabs from '../tabs/ListingTabs.vue'
import { useListingTabs } from '../tabs/use-listing-tabs'
import ListingDialogs from '../../../domains/listing/actions/ListingDialogs.vue'
import ListingTable from '../components/ListingTable.vue'
import MaintainNoticeDialog from '../components/dialogs/MaintainNoticeDialog.vue'
import { listingApi } from '../../../domains/listing/listing-api'
import { FILTER_TYPES, PREREQUISITE_TYPE, typeLabel } from '../../../domains/listing/listing-format'
import { useListingActions } from '../../../domains/listing/actions/use-listing-actions'
import { useListingQuery, type StatusOption } from '../composables/use-listing-query'
import { useProjectLinks } from '../composables/use-project-links'

const STATUSES = [
  'online',
  'accepted',
  'rejected',
  'reviewing',
  'preparing',
  'draft',
  'scheduled'
] as const

const { t } = useI18n()
const route = useRoute()
const router = useRouter()
const tabs = useListingTabs()
const briefsStore = useItemBriefsStore()
const context = useLoader(() => listingApi.context())
const query = useListingQuery()
const actions = useListingActions({
  context: context.data,
  refresh: () => {
    briefsStore.invalidate()
    void query.load()
    void loadCounts()
  },
  refreshContext: () => void context.load()
})
const maintain = ref<MaintainItem[] | null>(null)
let timer: ReturnType<typeof setTimeout> | undefined

const statusOptions = computed(() => [
  { value: 'all', label: t('listing.filters.allStatus') },
  ...STATUSES.map((s) => ({ value: s, label: t(`listing.status.${s}`) }))
])
const counts = ref<ListingCounts | null>(null)
const typeList = computed<number[]>(() => [
  ...FILTER_TYPES,
  ...(context.data.value?.account.prerequisiteSwitch ? [PREREQUISITE_TYPE] : [])
])
/** 分类分段：全部与各资源类别，数量来自不带筛选的计数。 */
const categories = computed(() => [
  { key: 'all', label: t('listing.filters.allType'), count: counts.value?.total ?? null },
  ...typeList.value.map((type) => ({
    key: String(type),
    label: typeLabel(type, context.data.value?.typeNames ?? {}, t),
    count: counts.value?.types[type] ?? null
  }))
])
const category = computed(() => {
  const types = query.filters.types
  return types.length === 1 && types[0] !== 'all' ? String(types[0]) : 'all'
})
const playPlanOptions = computed(() => [
  { value: 1, label: t('listing.filters.yes') },
  { value: 0, label: t('listing.filters.no') }
])
const playPlan = computed({
  get: () => (query.filters.playPlan === null ? null : Number(query.filters.playPlan)),
  set: (value: number | null) => {
    query.filters.playPlan = value === null ? null : value === 1
    searchSoon()
  }
})

/** 下拉选择后稍等再搜索，连续选择只发一次请求。 */
function searchSoon(): void {
  clearTimeout(timer)
  timer = setTimeout(query.search, 500)
}

/** “所有”与具体项互斥：选了“所有”就清掉其余项。 */
function exclusive<T>(next: (T | 'all')[], previous: (T | 'all')[]): (T | 'all')[] {
  const added = next.find((v) => !previous.includes(v))
  return added === 'all' ? ['all'] : next.filter((v) => v !== 'all')
}

function onStatuses(next: StatusOption[]): void {
  query.filters.statuses = exclusive(next, query.filters.statuses)
  searchSoon()
}

function pickCategory(key: string): void {
  query.filters.types = key === 'all' ? [] : [Number(key)]
  query.search()
}

let countsAt = 0
const COUNTS_FRESH_MS = 60_000

const session = useSessionStore()
const accountKey = computed(() => session.view?.activeId ?? null)

async function loadCounts(): Promise<void> {
  const key = accountKey.value
  if (!key) return
  const result = await listingApi.counts({ types: typeList.value, statuses: [] })
  if (!isOk(result) || key !== accountKey.value) return
  counts.value = result.value
  countsAt = Date.now()
}

async function showMaintain(): Promise<void> {
  if (!context.data.value?.account.maintainRedDot) return
  const key = accountKey.value
  const items = await listingApi.maintainItems()
  if (key !== accountKey.value) return
  if (isOk(items) && items.value.length > 0) maintain.value = items.value
}

function closeMaintain(): void {
  maintain.value = null
  void context.load()
}

function refresh(): void {
  if (!accountKey.value) return
  void context.load()
  void query.load()
  void loadCounts()
}

async function loadInitial(): Promise<void> {
  if (!accountKey.value) return
  const list = query.load()
  if (!(await context.load())) return
  void list
  void loadCounts()
  void showMaintain()
}

/** 从首页的计数或待处理进入时带 ?status=，只看该状态的组件。 */
function applyRouteStatus(): boolean {
  const wanted = route.query['status']
  const status = STATUSES.find((s) => s === wanted)
  if (!status) return false
  query.filters.statuses = [status]
  query.filters.types = []
  query.page.value = 1
  return true
}

const projectLinks = useProjectLinks()

// 列表不依赖页面配置，与配置同时请求；计数要按配置决定是否包含前置模组，等配置回来再读
onMounted(() => {
  applyRouteStatus()
  void loadInitial()
})

// 页面被缓存（KeepAlive）：从详情、编辑页或首页状态跳转返回时同步筛选并刷新列表
let mounted = false
onActivated(() => {
  if (!mounted) return void (mounted = true)
  if (!accountKey.value) return
  applyRouteStatus()
  if (!context.data.value) return void loadInitial()
  void query.load()
  if (Date.now() - countsAt > COUNTS_FRESH_MS) void loadCounts()
})
watch(
  () => route.query['status'],
  () => {
    if (route.name === 'listing' && accountKey.value && applyRouteStatus()) void query.load()
  }
)
onBeforeUnmount(() => clearTimeout(timer))

// 切换账号：清掉上一个账号的配置、计数、列表与提示；页面在缓存中时由 onActivated 重新读取
watch(accountKey, (key) => {
  context.reset()
  query.reset()
  counts.value = null
  countsAt = 0
  maintain.value = null
  if (key && route.name === 'listing') void loadInitial()
})
</script>

<template>
  <PageLayout>
    <div class="listing">
      <PageHeader :title="t('nav.listing')" :crumbs="[t('nav.groups.works'), t('nav.listing')]">
        <template #meta>
          <span>{{ t('listing.meta', { n: counts?.total ?? query.data.value?.total ?? 0 }) }}</span>
          <span v-if="context.data.value?.queueNotice" class="listing__queue">{{
            context.data.value.queueNotice
          }}</span>
        </template>
        <template #actions>
          <NButton :disabled="!accountKey" :loading="query.loading.value" @click="refresh">
            <template #icon><RefreshCw :size="14" /></template>{{ t('listing.refresh') }}
          </NButton>
          <NButton :disabled="!context.data.value" @click="actions.dialogs.playPlan = true">
            <template #icon><ListChecks :size="14" /></template>{{ t('listing.playPlan') }}
          </NButton>
          <NButton
            type="primary"
            :disabled="!context.data.value"
            @click="router.push({ name: 'listingEdit', params: { id: 'new' } })"
          >
            <template #icon><Plus :size="14" /></template>{{ t('listing.publish') }}
          </NButton>
        </template>
      </PageHeader>
      <ListingTabs :combos="tabs.combos" :persona="tabs.persona" />
      <template v-if="accountKey && context.data.value">
        <NAlert v-if="context.data.value.demo" type="info" class="nw-rise">{{
          t('listing.demoNotice')
        }}</NAlert>
        <div class="toolbar nw-rise" :style="{ '--i': 1 }">
          <NTabs
            :value="category"
            type="segment"
            size="small"
            class="toolbar__cats"
            @update:value="pickCategory"
          >
            <NTab v-for="c in categories" :key="c.key" :name="c.key">
              {{ c.label }}
              <span v-if="c.count !== null" class="toolbar__count">{{ c.count }}</span>
            </NTab>
          </NTabs>
          <span class="toolbar__grow" />
          <SearchInput
            v-model:value="query.filters.keyword"
            class="toolbar__search"
            :placeholder="t('listing.filters.keyword')"
            @keydown.enter="query.search"
            @clear="query.search"
          />
          <NSelect
            :value="query.filters.statuses"
            class="toolbar__status"
            multiple
            clearable
            max-tag-count="responsive"
            :options="statusOptions"
            :placeholder="t('listing.filters.status')"
            @update:value="onStatuses"
          />
          <NSelect
            v-model:value="playPlan"
            class="toolbar__plan"
            clearable
            :options="playPlanOptions"
            :placeholder="t('listing.filters.playPlan')"
          />
        </div>
        <div class="nw-rise" :style="{ '--i': 2 }">
          <ListingTable
            :rows="query.data.value?.items ?? []"
            :total="query.data.value?.total ?? 0"
            :page="query.page.value"
            :page-size="query.pageSize"
            :loading="query.loading.value"
            :failed="query.failed.value"
            :show-rating="query.showRating.value"
            :sort="query.sort.value"
            :context="context.data.value"
            :links="projectLinks.links.value"
            @action="actions.handle"
            @page="query.setPage"
            @sort="query.setSort"
          />
        </div>
        <ListingDialogs :actions="actions" :context="context.data.value" />
      </template>
      <NCard v-else-if="session.ready && !accountKey">
        <EmptyState
          :title="t('listing.signedOut.title')"
          :description="t('listing.signedOut.desc')"
        >
          <template #action>
            <NButton type="primary" @click="router.push({ name: 'login' })">{{
              t('listing.signedOut.action')
            }}</NButton>
          </template>
        </EmptyState>
      </NCard>
      <NCard v-else-if="accountKey && !context.loading.value">
        <EmptyState :title="t('listing.loadFailed')">
          <template #action>
            <NButton @click="refresh">{{ t('listing.refresh') }}</NButton>
          </template>
        </EmptyState>
      </NCard>
      <MaintainNoticeDialog :items="maintain" @close="closeMaintain" />
    </div>
  </PageLayout>
</template>

<style scoped>
.listing {
  display: grid;
  gap: var(--nw-sp-4);
}

.listing__queue {
  color: var(--nw-warning);
}

.toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--nw-sp-2);
}

.toolbar__cats {
  width: auto;
}

.toolbar__count {
  margin-left: 6px;
  font-family: var(--nw-mono);
  font-size: var(--nw-fs-xs);
  color: var(--nw-text-3);
}

.toolbar__grow {
  flex: 1;
}

.toolbar__search {
  width: 220px;
}

.toolbar__status {
  width: 180px;
}

.toolbar__plan {
  width: 120px;
}
</style>
