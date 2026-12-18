<script setup lang="ts">
/** 系统消息（docs/internal/platform/features/feedback-messages.md §5.2）：网页端的顶栏弹窗改为独立页面。 */
import { computed, onBeforeUnmount, watch } from 'vue'
import { useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { NBadge, NButton, NCard, NCheckbox, NTab, NTabs } from 'naive-ui'
import { LifeBuoy } from 'lucide-vue-next'
import EmptyState from '../../../components/base/EmptyState.vue'
import PageHeader from '../../../components/base/PageHeader.vue'
import SearchInput from '../../../components/base/SearchInput.vue'
import PageLayout from '../../../layouts/PageLayout.vue'
import { useSessionStore } from '../../../stores/session.store'
import MailDetail from '../components/MailDetail.vue'
import MailList from '../components/MailList.vue'
import { useMailbox } from '../composables/use-mailbox'
import { MAIL_TABS } from '../composables/use-mail-list'
import { messagesApi } from '../messages-api'

const { t } = useI18n()
const router = useRouter()
const session = useSessionStore()
const m = useMailbox()
const list = m.list
const accountKey = computed(() => session.view?.activeId ?? null)
const searching = computed(() => list.keyword.value.trim() !== '')
const nothing = computed(() => m.counts.value?.total === 0 && !searching.value)
const empty = computed(
  () => list.mainLoaded.value && !m.list.important.value.length && !list.items.value.length
)
const indeterminate = computed(() => m.selected.value.length > 0 && !m.allChecked.value)

let timer: ReturnType<typeof setTimeout> | undefined
// 搜索框停顿 500 毫秒后重新加载当前标签
watch(list.keyword, () => {
  clearTimeout(timer)
  timer = setTimeout(() => void m.reset(), 500)
})
watch(list.tab, () => void m.reset())
watch(accountKey, (key) => key && void m.reset(), { immediate: true })
onBeforeUnmount(() => clearTimeout(timer))

const toHistory = (id: string) => router.push({ name: 'support', query: { tab: 'record', id } })
const toContinue = (id: string) =>
  router.push({ name: 'support', query: { tab: 'submit', continue: id } })
</script>

<template>
  <PageLayout>
    <PageHeader :title="t('nav.messages')">
      <template #meta>
        <span>{{ t('community.mail.meta') }}</span>
      </template>
      <template #actions>
        <NButton size="small" @click="router.push({ name: 'support' })">
          <template #icon><LifeBuoy :size="14" /></template>
          {{ t('community.support.title') }}
        </NButton>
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
    <NCard v-else-if="accountKey && nothing">
      <EmptyState :title="t('community.mail.nothing')" />
    </NCard>
    <NCard v-else-if="accountKey" class="box" content-style="padding: 0">
      <div class="box__bar">
        <NTabs v-model:value="list.tab.value" type="line" size="small" class="box__tabs">
          <NTab v-for="tab in MAIL_TABS" :key="tab" :name="tab">
            <span class="box__tab">
              {{ t(`community.mail.tabs.${tab}`) }}
              <NBadge v-if="m.badge(tab)" :value="m.badge(tab)" :max="99" />
            </span>
          </NTab>
        </NTabs>
        <SearchInput
          v-model:value="list.keyword.value"
          size="small"
          class="box__search"
          :placeholder="t('community.mail.search')"
        />
      </div>
      <div class="box__ops">
        <NCheckbox
          :checked="m.allChecked.value"
          :indeterminate="indeterminate"
          @update:checked="m.toggleAll"
        />
        <span class="box__total">{{ t('community.common.total', { n: m.shownTotal.value }) }}</span>
        <NButton size="tiny" :disabled="m.shownTotal.value === 0" @click="m.markRead">{{
          m.selected.value.length ? t('community.mail.markSelected') : t('community.mail.markAll')
        }}</NButton>
        <NButton size="tiny" :disabled="!m.canDeleteRead.value" @click="m.deleteRead">{{
          t('community.mail.deleteRead')
        }}</NButton>
      </div>
      <div class="box__body">
        <MailList
          class="box__list"
          :grouped="list.grouped.value"
          :important="list.important.value"
          :items="list.items.value"
          :selected="m.selected.value"
          :active-id="m.active.value?.id ?? null"
          :loading="list.loading.value"
          :done="list.done.value"
          @update:selected="(ids) => (m.selected.value = ids)"
          @open="m.open"
          @more="list.more"
        />
        <div class="box__detail">
          <Transition name="nw-page" mode="out-in">
            <MailDetail
              v-if="m.active.value"
              :key="m.active.value.id"
              :mail="m.active.value"
              :detail="m.detail.value"
              :loading="m.detailLoading.value"
              @delete="m.deleteCurrent"
              @link="messagesApi.openExternal"
              @history="toHistory"
              @continue="toContinue"
            />
            <EmptyState
              v-else-if="empty"
              key="empty"
              :title="searching ? t('community.mail.noMatch') : t('community.mail.noneOfType')"
            />
            <EmptyState v-else key="pick" :title="t('community.mail.pick')" />
          </Transition>
        </div>
      </div>
    </NCard>
  </PageLayout>
</template>

<style scoped>
.box__bar {
  display: flex;
  align-items: center;
  gap: var(--nw-sp-3);
  padding: var(--nw-sp-2) var(--nw-sp-4) 0;
  border-bottom: 1px solid var(--nw-border);
}

.box__tabs {
  flex: 1;
  min-width: 0;
}

.box__tab {
  display: inline-flex;
  align-items: center;
  gap: var(--nw-sp-1);
}

.box__search {
  width: 200px;
}

.box__ops {
  display: flex;
  align-items: center;
  gap: var(--nw-sp-2);
  padding: var(--nw-sp-2) var(--nw-sp-4);
  border-bottom: 1px solid var(--nw-border);
}

.box__total {
  margin-right: auto;
  font-size: var(--nw-fs-sm);
  color: var(--nw-text-2);
}

.box__body {
  display: grid;
  grid-template-columns: minmax(280px, 360px) minmax(0, 1fr);
  height: calc(100vh - 300px);
  min-height: 420px;
}

.box__list {
  border-right: 1px solid var(--nw-border);
}

.box__detail {
  min-height: 0;
  overflow-y: auto;
  padding: var(--nw-sp-4) var(--nw-sp-5);
}
</style>
