<script setup lang="ts">
import { computed } from 'vue'
import { useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { NButton, NCard, NDataTable } from 'naive-ui'
import { Plus, RefreshCw } from 'lucide-vue-next'
import EmptyState from '../../../components/base/EmptyState.vue'
import PageHeader from '../../../components/base/PageHeader.vue'
import PageLayout from '../../../layouts/PageLayout.vue'
import { useSessionStore } from '../../../stores/session.store'
import AccountInfoModal from '../components/AccountInfoModal.vue'
import RenameAccountModal from '../components/RenameAccountModal.vue'
import { useAccountActions } from '../composables/use-account-actions'
import { useAccountColumns } from '../composables/use-account-columns'
import { tableScrollX } from '../../../components/base/table-width'

const { t } = useI18n()
const router = useRouter()
const session = useSessionStore()
const actions = useAccountActions()
const activeId = computed(() => session.view?.activeId ?? null)
const columns = useAccountColumns(actions, activeId)
const addAccount = (): void => void router.push({ name: 'login' })
</script>

<template>
  <PageLayout>
    <div class="accounts">
      <PageHeader :title="t('accounts.title')" :crumbs="[t('nav.groups.account')]">
        <template #meta>
          <span>{{ t('accounts.count', { count: session.accounts.length }) }}</span>
          <span>{{ t('accounts.removeHint') }}</span>
        </template>
        <template #actions>
          <NButton v-if="session.active" @click="actions.refresh">
            <template #icon><RefreshCw :size="16" /></template>
            {{ t('accounts.actions.refresh') }}
          </NButton>
          <NButton type="primary" @click="addAccount">
            <template #icon><Plus :size="16" /></template>
            {{ t('accounts.add') }}
          </NButton>
        </template>
      </PageHeader>
      <Transition name="nw-fade" mode="out-in">
        <NCard
          v-if="session.accounts.length"
          key="list"
          class="accounts__table nw-rise"
          content-style="padding: 0"
        >
          <NDataTable
            :columns="columns"
            :scroll-x="tableScrollX(columns)"
            :data="[...session.accounts]"
            :row-key="(a) => a.id"
          />
        </NCard>
        <NCard v-else key="empty" class="nw-rise">
          <EmptyState :title="t('accounts.empty.title')" :description="t('accounts.empty.desc')">
            <template #action>
              <NButton type="primary" @click="addAccount">{{ t('accounts.add') }}</NButton>
            </template>
          </EmptyState>
        </NCard>
      </Transition>
    </div>
    <AccountInfoModal :account="actions.viewing.value" @close="actions.viewing.value = null" />
    <RenameAccountModal
      :account="actions.renaming.value"
      @close="actions.renaming.value = null"
      @save="actions.saveAlias"
    />
  </PageLayout>
</template>

<style scoped>
.accounts {
  display: grid;
  gap: var(--nw-sp-4);
}

.accounts__table :deep(.account-cell) {
  display: flex;
  align-items: center;
  gap: var(--nw-sp-3);
}

.accounts__table :deep(.account-session) {
  display: flex;
  align-items: center;
  gap: var(--nw-sp-2);
  font-size: var(--nw-fs-sm);
  color: var(--nw-text-2);
}

.accounts__table :deep(.account-cell__main) {
  display: grid;
  line-height: 1.35;
}

.accounts__table :deep(.account-cell__main span) {
  font-size: var(--nw-fs-xs);
  color: var(--nw-text-3);
}

.accounts__table :deep(.account-actions) {
  display: flex;
  justify-content: flex-end;
  gap: var(--nw-sp-3);
}
</style>
