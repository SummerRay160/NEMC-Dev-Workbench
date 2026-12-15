<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { NTab, NTabs } from 'naive-ui'
import PageHeader from '../../../components/base/PageHeader.vue'
import PageLayout from '../../../layouts/PageLayout.vue'
import AboutPanel from '../components/AboutPanel.vue'
import GeneralPanel from '../components/GeneralPanel.vue'
import GitCard from '../components/GitCard.vue'
import LibraryCard from '../components/LibraryCard.vue'
import McdkCard from '../components/McdkCard.vue'
import TracyCard from '../components/TracyCard.vue'
import PythonEnvCard from '../components/PythonEnvCard.vue'
import DevPacksCard from '../components/DevPacksCard.vue'
import McdkOptionsCard from '../components/mcdk-options/McdkOptionsCard.vue'
import StorageCard from '../components/StorageCard.vue'
import GithubCard from '../components/GithubCard.vue'

const { t } = useI18n()
const route = useRoute()
const router = useRouter()

const TABS = ['general', 'tools', 'vcs', 'about'] as const
const libraryRevision = ref(0)

/** 当前标签页记录在查询参数中，便于从其他页面直接跳到“关于”或“版本控制”。 */
const tab = computed({
  get: () => TABS.find((t) => t === route.query['tab']) ?? 'general',
  set: (value: string) => void router.replace({ query: { tab: value } })
})
</script>

<template>
  <PageLayout>
    <PageHeader :title="t('nav.settings')" />
    <NTabs v-model:value="tab" type="line" class="tabs">
      <NTab v-for="key in TABS" :key="key" :name="key" :tab="t(`settings.tabs.${key}`)" />
    </NTabs>
    <!-- 标签页内容按需加载，切换时淡入；不用 NTabs 的 animated（它在内容加载前量高并裁剪） -->
    <Transition name="nw-page" mode="out-in">
      <div v-if="tab === 'general'" key="general" class="general">
        <GeneralPanel />
        <LibraryCard @changed="libraryRevision += 1" />
        <StorageCard :revision="libraryRevision" />
      </div>
      <div v-else-if="tab === 'tools'" key="tools" class="general">
        <McdkCard />
        <McdkOptionsCard />
        <TracyCard />
        <PythonEnvCard />
        <DevPacksCard />
      </div>
      <div v-else-if="tab === 'vcs'" key="vcs" class="general">
        <GitCard />
        <GithubCard />
      </div>
      <AboutPanel v-else key="about" />
    </Transition>
  </PageLayout>
</template>

<style scoped>
.tabs {
  margin-bottom: var(--nw-sp-4);
}

.general {
  display: grid;
  gap: var(--nw-sp-4);
}
</style>
