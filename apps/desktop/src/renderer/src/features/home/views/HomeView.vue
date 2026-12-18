<script setup lang="ts">
/**
 * 首页：问候与计数、最新数据；下方两列各自堆叠且底部对齐，左列最近作品与新闻，右列待处理与平台活动。
 * 数据来自网页端广场与上架管理（docs/internal/platform/features/feedback-messages.md §7.12）。
 */
import { computed } from 'vue'
import { useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { NButton, NCard } from 'naive-ui'
import { ArrowRight } from 'lucide-vue-next'
import EmptyState from '../../../components/base/EmptyState.vue'
import PageHeader from '../../../components/base/PageHeader.vue'
import StatCard from '../../../components/base/StatCard.vue'
import DownloadCountIcon from '../../../components/base/icons/DownloadCountIcon.vue'
import GemIcon from '../../../components/base/icons/GemIcon.vue'
import PageLayout from '../../../layouts/PageLayout.vue'
import { useSessionStore } from '../../../stores/session.store'
import BannerCarousel from '../components/BannerCarousel.vue'
import HomeHero from '../components/HomeHero.vue'
import HomeListCard, { type HomeListItem } from '../components/HomeListCard.vue'
import RecentWorks from '../components/RecentWorks.vue'
import { useHome } from '../composables/use-home'
import { useSquareLink } from '../composables/use-square-link'

const STAT_TONES = ['primary', 'info', 'purple', 'cyan']
// 钻石收益与下载数各用一个图标（工作台自绘，不用网页端的素材）
const statIcon = (key: string) => (key.includes('Diamond') ? GemIcon : DownloadCountIcon)
const COUNTER_ROUTES: Readonly<Record<string, { name: string; query?: Record<string, string> }>> = {
  online: { name: 'listing', query: { status: 'online' } },
  reviewing: { name: 'listing', query: { status: 'reviewing' } },
  mail: { name: 'messages' }
}

const { t } = useI18n()
const router = useRouter()
const session = useSessionStore()
const openLink = useSquareLink()
const { accountKey, square, news, stats, todos, counters, works } = useHome()
const newsItems = computed<HomeListItem[]>(() =>
  (news.data.value?.items ?? []).map((n, i) => ({ key: String(i), text: n.text, tone: 'info' }))
)
const todoItems = computed<HomeListItem[]>(() =>
  todos.value.map((x) => ({ key: x.key, text: x.text, tone: x.tone }))
)

function openNews(key: string): void {
  const item = news.data.value?.items[Number(key)]
  if (item) openLink(item.target)
}
function openTodo(key: string): void {
  const item = todos.value.find((x) => x.key === key)
  if (item) void router.push(item.to)
}
function openCounter(key: string): void {
  const to = COUNTER_ROUTES[key]
  if (to) void router.push(to)
}
</script>

<template>
  <PageLayout>
    <div v-if="accountKey" class="home">
      <HomeHero :account="session.active" :counters="counters" @open="openCounter" />

      <section class="home__data">
        <div class="home__head">
          <h3>{{ t('home.dataTitle') }}</h3>
          <NButton
            text
            type="primary"
            size="small"
            icon-placement="right"
            @click="router.push({ name: 'analytics' })"
          >
            <template #icon><ArrowRight :size="14" /></template>
            {{ t('home.dataMore') }}
          </NButton>
        </div>
        <div class="home__stats">
          <StatCard
            v-for="(s, i) in stats"
            :key="s.key"
            class="nw-rise"
            :style="{ '--i': i + 2 }"
            :label="s.label"
            :value="s.value"
            :delta="s.delta"
            :down="s.down"
            :tone="STAT_TONES[i]"
            :icon="statIcon(s.key)"
          />
        </div>
      </section>

      <section v-nw-reflow class="home__grid nw-rise" :style="{ '--i': 6 }">
        <div class="home__col">
          <RecentWorks
            :items="works"
            @open="(id) => router.push({ name: 'listingDetail', params: { id } })"
            @all="router.push({ name: 'listing' })"
          />
          <HomeListCard
            class="home__fill"
            :title="t('home.newsTitle')"
            :items="newsItems"
            :empty="t('home.newsEmpty')"
            :more="news.data.value?.more?.text"
            @open="openNews"
            @more="news.data.value?.more && openLink(news.data.value.more.target)"
          />
        </div>
        <div class="home__col">
          <HomeListCard
            :title="t('home.todoTitle')"
            :count="todoItems.length"
            :items="todoItems"
            :empty="t('home.todoEmpty')"
            @open="openTodo"
          />
          <NCard size="small" :title="t('home.activityTitle')" class="home__fill home__activity">
            <BannerCarousel
              :items="square.data.value?.banners ?? []"
              @open="(b) => openLink(b.target)"
            />
          </NCard>
        </div>
      </section>
    </div>
    <template v-else-if="session.ready">
      <PageHeader :title="t('nav.home')" :crumbs="[t('nav.groups.create'), t('nav.home')]" />
      <NCard>
        <EmptyState :title="t('home.signedOut.title')" :description="t('home.signedOut.desc')">
          <template #action>
            <NButton type="primary" @click="router.push({ name: 'login' })">{{
              t('home.signedOut.action')
            }}</NButton>
          </template>
        </EmptyState>
      </NCard>
    </template>
  </PageLayout>
</template>

<style scoped>
.home {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--nw-sp-5);
}

.home__data {
  display: grid;
  gap: var(--nw-sp-3);
}

.home__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--nw-sp-3);
}

.home__head h3 {
  margin: 0;
  font-size: var(--nw-fs-md);
}

/* 固定四列：最小窗口下每格约 190px，不会出现 3 + 1 的孤行 */
.home__stats {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: var(--nw-sp-3);
}

/* 左宽右窄（3 : 2）；两列各自堆叠、底部对齐，每列最后一张卡片撑满剩余高度 */
.home__grid {
  display: grid;
  grid-template-columns: minmax(0, 3fr) minmax(0, 2fr);
  gap: var(--nw-sp-4);
  align-items: stretch;
}

.home__col {
  display: flex;
  flex-direction: column;
  gap: var(--nw-sp-4);
  min-width: 0;
}

.home__fill {
  flex: 1;
}

/* 活动轮播在撑高的卡片里垂直居中 */
.home__activity :deep(.n-card-content) {
  display: flex;
  flex-direction: column;
  justify-content: center;
}

@media (max-width: 1280px) {
  .home__grid {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
