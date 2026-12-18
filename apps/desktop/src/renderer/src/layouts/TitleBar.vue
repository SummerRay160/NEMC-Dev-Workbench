<script setup lang="ts">
import { computed, onMounted } from 'vue'
import { useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import logoUrl from '../assets/logo-small.svg'
import SearchInput from '../components/base/SearchInput.vue'
import TaskActivityPill from '../components/domain/TaskActivityPill.vue'
import { useRequest } from '../composables/use-request'
import { usePluginsStore } from '../stores/plugins.store'

const emit = defineEmits<{ openPalette: [] }>()
const { t } = useI18n()
const router = useRouter()
const { run } = useRequest()
const pluginsStore = usePluginsStore()

const searchHints = computed(() => [
  t('shell.searchHints.project'),
  t('shell.searchHints.component'),
  t('shell.searchHints.command'),
  t('shell.searchHints.doc')
])

onMounted(() => pluginsStore.start())

function cancelTask(taskId: string): void {
  void run(() => pluginsStore.cancelTask(taskId))
}

function dismissTask(taskId: string): void {
  void run(() => pluginsStore.dismissTask(taskId))
}

function clearFailedTasks(): void {
  void run(() => pluginsStore.clearFailedTasks())
}

function openPluginView(pluginId: string, viewId: string): void {
  const isSidebarPage = pluginsStore.sidebarPages.some(
    (page) => page.pluginId === pluginId && page.viewId === viewId
  )
  void router.push({
    name: isSidebarPage ? 'pluginSidebarPage' : 'plugins',
    params: { pluginId, viewId }
  })
}
</script>

<template>
  <header class="titlebar">
    <!-- 原生窗口控制按钮覆盖在右侧；内容区宽度取 Window Controls Overlay 提供的可用区域。 -->
    <div class="titlebar__inner">
      <div class="titlebar__brand">
        <img :src="logoUrl" alt="" />
        <span>{{ t('app.name') }}</span>
      </div>
      <div
        class="titlebar__search"
        @click="emit('openPalette')"
        @keydown.enter.prevent="emit('openPalette')"
        @keydown.space.prevent="emit('openPalette')"
      >
        <SearchInput
          size="small"
          readonly
          :clearable="false"
          :placeholder="t('shell.search')"
          :placeholders="searchHints"
        >
          <template #suffix
            ><kbd class="titlebar__kbd">{{ t('shell.searchShortcut') }}</kbd></template
          >
        </SearchInput>
      </div>
      <div class="titlebar__right">
        <Transition name="nw-fade">
          <TaskActivityPill
            :tasks="pluginsStore.tasks"
            @cancel="cancelTask"
            @dismiss="dismissTask"
            @clear-failed="clearFailedTasks"
            @open-view="openPluginView"
          />
        </Transition>
      </div>
    </div>
  </header>
</template>

<style scoped>
.titlebar {
  min-width: 0;
  height: var(--nw-titlebar-h);
  overflow: hidden;
  background: var(--nw-bg-base);
  border-bottom: 1px solid var(--nw-border);
  user-select: none;
  -webkit-app-region: drag;
}

.titlebar__inner {
  margin-left: env(titlebar-area-x, 0px);
  width: env(titlebar-area-width, 100%);
  max-width: calc(100% - env(titlebar-area-x, 0px));
  min-width: 0;
  height: 100%;
  display: grid;
  grid-template-columns: minmax(140px, var(--nw-sider-w)) minmax(100px, 1fr) minmax(
      0,
      var(--nw-sider-w)
    );
  align-items: center;
}

.titlebar__brand {
  display: flex;
  align-items: center;
  gap: 9px;
  min-width: 0;
  padding-left: 16px;
  font-weight: 600;
}

.titlebar__brand img {
  flex: none;
  width: 20px;
  height: 20px;
}

.titlebar__brand span {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.titlebar__search {
  justify-self: center;
  width: min(480px, 100%);
  min-width: 0;
  max-width: 100%;
  cursor: pointer;
  -webkit-app-region: no-drag;
}

.titlebar__search :deep(.n-input__input-el) {
  cursor: pointer;
}

.titlebar__kbd {
  padding: 1px 5px;
  border: 1px solid var(--nw-border-strong);
  border-radius: var(--nw-radius-sm);
  color: var(--nw-text-2);
  font: var(--nw-fs-xs) var(--nw-mono);
}

.titlebar__right {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  min-width: 0;
  padding: 0 var(--nw-sp-3) 0 var(--nw-sp-2);
}

@media (max-width: 1080px) {
  .titlebar__inner {
    grid-template-columns: minmax(120px, 184px) minmax(80px, 1fr) minmax(0, 184px);
  }

  .titlebar__brand {
    padding-left: var(--nw-sp-3);
  }

  .titlebar__kbd {
    display: none;
  }
}
</style>
