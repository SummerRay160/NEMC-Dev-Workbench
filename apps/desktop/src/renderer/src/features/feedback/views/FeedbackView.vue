<script setup lang="ts">
/** 玩家反馈管理：反馈、退款备注、评论三个子页，记住上次所在的子页。 */
import { computed, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { NButton, NCard, NTab, NTabs } from 'naive-ui'
import EmptyState from '../../../components/base/EmptyState.vue'
import PageHeader from '../../../components/base/PageHeader.vue'
import { useLoader } from '../../../composables/use-request'
import PageLayout from '../../../layouts/PageLayout.vue'
import { readStorageText, writeStorageText } from '../../../lib/web-storage'
import { useSessionStore } from '../../../stores/session.store'
import CommentPanel from '../components/CommentPanel.vue'
import FeedbackPanel from '../components/FeedbackPanel.vue'
import RefundPanel from '../components/RefundPanel.vue'
import { feedbackApi } from '../feedback-api'

const TABS = ['feedback', 'refund', 'comment'] as const
type Tab = (typeof TABS)[number]
const STORAGE_KEY = 'nw-feedback-tab'

const { t } = useI18n()
const route = useRoute()
const router = useRouter()
const session = useSessionStore()
const context = useLoader(() => feedbackApi.context())

const remembered = (): Tab =>
  TABS.find((x) => x === readStorageText(STORAGE_KEY, { area: 'session' })) ?? 'feedback'

/** 子页记在查询参数里，便于从其他页面直接跳转；同时存进会话存储，下次进入时恢复。 */
const tab = computed<Tab>({
  get: () => TABS.find((x) => x === route.query['tab']) ?? remembered(),
  set: (value) => {
    writeStorageText(STORAGE_KEY, value, { area: 'session' })
    void router.replace({ query: { tab: value } })
  }
})
const accountKey = computed(() => session.view?.activeId ?? null)

watch(
  accountKey,
  (key) => {
    context.reset()
    if (key) void context.load()
  },
  { immediate: true }
)
</script>

<template>
  <PageLayout>
    <PageHeader :title="t('nav.feedback')" :crumbs="[t('nav.groups.works'), t('nav.feedback')]">
      <template #meta>
        <span>{{ t('community.feedback.meta') }}</span>
      </template>
    </PageHeader>
    <template v-if="accountKey">
      <NTabs v-model:value="tab" type="line">
        <NTab
          v-for="key in TABS"
          :key="key"
          :name="key"
          :tab="t(`community.feedback.tabs.${key}`)"
        />
      </NTabs>
      <Transition name="nw-page" mode="out-in">
        <FeedbackPanel
          v-if="tab === 'feedback'"
          :key="`feedback-${accountKey}`"
          :tech-server="context.data.value?.techServer ?? false"
        />
        <RefundPanel v-else-if="tab === 'refund'" :key="`refund-${accountKey}`" />
        <CommentPanel v-else :key="`comment-${accountKey}`" />
      </Transition>
    </template>
    <NCard v-else-if="session.ready">
      <EmptyState
        :title="t('community.signedOut.title')"
        :description="t('community.signedOut.desc')"
      >
        <template #action>
          <NButton type="primary" @click="router.push({ name: 'login' })">{{
            t('community.signedOut.action')
          }}</NButton>
        </template>
      </EmptyState>
    </NCard>
  </PageLayout>
</template>
