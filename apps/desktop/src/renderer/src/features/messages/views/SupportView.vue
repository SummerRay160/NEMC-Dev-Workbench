<script setup lang="ts">
/** 问题与反馈中心：常见问题、向官方反馈、反馈沟通记录（网页端的弹窗与两个独立页合为一页）。 */
import { computed, watch } from 'vue'
import { useRoute, useRouter, type LocationQueryRaw } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { NButton, NCard, NTab, NTabs } from 'naive-ui'
import EmptyState from '../../../components/base/EmptyState.vue'
import PageHeader from '../../../components/base/PageHeader.vue'
import PageLayout from '../../../layouts/PageLayout.vue'
import { useSessionStore } from '../../../stores/session.store'
import DevFeedbackForm from '../components/DevFeedbackForm.vue'
import FaqPanel from '../components/FaqPanel.vue'
import FeedbackHistory from '../components/FeedbackHistory.vue'

const TABS = ['faq', 'submit', 'record'] as const
type Tab = (typeof TABS)[number]

const { t } = useI18n()
const route = useRoute()
const router = useRouter()
const session = useSessionStore()
const accountKey = computed(() => session.view?.activeId ?? null)

const text = (key: string): string => {
  const value = route.query[key]
  return typeof value === 'string' ? value : ''
}
const go = (query: LocationQueryRaw) => void router.replace({ query })

/** 当前标签与参数都记在查询参数里，系统消息中的“继续沟通”“沟通记录”可以直接跳到对应位置。 */
const tab = computed<Tab>({
  get: () => TABS.find((x) => x === route.query['tab']) ?? 'faq',
  set: (value) => go({ tab: value })
})
const continueId = computed(() => text('continue') || null)
const recordId = computed(() => text('id'))
// 继续沟通与沟通记录的 ID 属于上一个账号，切换账号时去掉
watch(accountKey, () => (continueId.value || recordId.value) && go({ tab: tab.value }))
</script>

<template>
  <PageLayout>
    <PageHeader
      :title="t('community.support.title')"
      :crumbs="[t('nav.messages'), t('community.support.title')]"
    >
      <template #meta>
        <span>{{ t('community.support.meta') }}</span>
      </template>
    </PageHeader>
    <NCard v-if="session.ready && !accountKey">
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
    <template v-else-if="accountKey">
      <NTabs v-model:value="tab" type="line">
        <NTab
          v-for="key in TABS"
          :key="key"
          :name="key"
          :tab="t(`community.support.tabs.${key}`)"
        />
      </NTabs>
      <NCard :key="accountKey">
        <Transition name="nw-page" mode="out-in">
          <FaqPanel v-if="tab === 'faq'" @feedback="go({ tab: 'submit' })" />
          <DevFeedbackForm
            v-else-if="tab === 'submit'"
            :continue-id="continueId"
            @history="(id) => go({ tab: 'record', id })"
            @restart="go({ tab: 'submit' })"
          />
          <FeedbackHistory
            v-else
            :feedback-id="recordId"
            @search="(id) => go({ tab: 'record', id })"
            @continue="(id) => go({ tab: 'submit', continue: id })"
          />
        </Transition>
      </NCard>
    </template>
  </PageLayout>
</template>
