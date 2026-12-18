<script setup lang="ts">
import { computed, defineAsyncComponent, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useMessage } from 'naive-ui'
import type { QuitAction } from '../../../shared/dto/app'
import TranslationNotice from '../components/base/TranslationNotice.vue'
import McpApprovalDialog from '../components/domain/McpApprovalDialog.vue'
import { useRequest } from '../composables/use-request'
import { MACHINE_TRANSLATED } from '../i18n'
import { subscribe } from '../ipc/client'
import { useDevPacksStore } from '../stores/devpacks.store'
import { useMcpApprovalsStore } from '../stores/mcp-approvals.store'
import { useSessionStore } from '../stores/session.store'
import { useSettingsStore } from '../stores/settings.store'
import { useUpdaterStore } from '../stores/updater.store'
import { appApi } from './app-api'
import CommandPalette from './command-palette/CommandPalette.vue'
import { useCommandPalette } from './command-palette/use-command-palette'
import { accountFallback } from './nav'
import QuitConfirmDialog from './QuitConfirmDialog.vue'
import SideNav from './SideNav.vue'
import TitleBar from './TitleBar.vue'
import { useDevPackUpdateNotice } from './use-devpack-update-notice'
import { useSiderCollapse } from './use-sider-collapse'
import { useUpdateNotice } from './use-update-notice'

const DevPackUpdateDialog = defineAsyncComponent(() => import('./DevPackUpdateDialog.vue'))
const UpdateChangelogDialog = defineAsyncComponent(() => import('./UpdateChangelogDialog.vue'))

const settings = useSettingsStore()
const sider = useSiderCollapse()
const palette = useCommandPalette({
  siderCollapsed: sider.collapsed,
  toggleSider: sider.toggle
})
const dismissed = ref(false)
const showNotice = computed(() => !dismissed.value && MACHINE_TRANSLATED.includes(settings.locale))
// 上架管理列表在详情、编辑页之间来回切换，缓存页面实例，返回时只刷新列表
const KEEP_ALIVE = ['ListingView']

// Agent 的调用确认只在主窗口弹出（工具窗口不带外壳）
const approvals = useMcpApprovalsStore()
const { failureText } = useRequest()
const message = useMessage()
async function answer(id: string, allow: boolean): Promise<void> {
  const result = await approvals.answer(id, allow)
  const text = result.kind === 'ok' ? null : failureText(result)
  if (text) message.warning(text)
}
onMounted(() => void approvals.start())

// 更新提示同样只在主窗口出现
const updater = useUpdaterStore()
const devpacks = useDevPacksStore()
useUpdateNotice()
useDevPackUpdateNotice()

// 退出应用时仍有开发测试或插件长任务在运行：在主窗口弹出应用内确认框
const quitRunning = ref(0)
const quitPluginTasks = ref(0)
const quitBusy = ref(false)
const unsubQuit = subscribe('app:quit-confirm', ({ runningCount, pluginTaskCount }) => {
  quitRunning.value = runningCount
  quitPluginTasks.value = pluginTaskCount ?? 0
})
onBeforeUnmount(unsubQuit)
async function decideQuit(action: QuitAction): Promise<void> {
  if (quitBusy.value) return
  if (action === 'cancel') {
    quitRunning.value = 0
    quitPluginTasks.value = 0
    void appApi.decideQuit('cancel')
    return
  }
  quitBusy.value = true
  try {
    await appApi.decideQuit(action)
  } finally {
    quitBusy.value = false
  }
}

// 切换账号：绑定上一个账号数据的子页面回到所属的列表页（docs/architecture/overview.md §2.1）
const session = useSessionStore()
onMounted(() => void session.init())
const currentRoute = useRoute()
const router = useRouter()
watch(
  () => session.view?.activeId,
  (_now, before) => {
    if (before === undefined) return
    const { name, meta } = currentRoute
    const target = accountFallback(String(name ?? ''), meta.listingTab)
    if (target) void router.replace({ name: target })
  }
)
</script>

<template>
  <div class="shell" :class="{ 'is-collapsed': sider.collapsed.value }">
    <TitleBar class="shell__title" @open-palette="palette.open()" />
    <div class="shell__body">
      <SideNav class="shell__nav" :collapsed="sider.collapsed.value" @toggle="sider.toggle" />
      <main class="shell__main">
        <div class="nw-stage-backdrop" aria-hidden="true" />
        <TranslationNotice
          v-if="showNotice"
          class="shell__notice"
          closable
          @close="dismissed = true"
        />
        <RouterView v-slot="{ Component, route }">
          <Transition name="nw-page" mode="out-in">
            <KeepAlive :include="KEEP_ALIVE">
              <component :is="Component" :key="route.path" />
            </KeepAlive>
          </Transition>
        </RouterView>
      </main>
    </div>
    <McpApprovalDialog
      :request="approvals.current"
      :queued="approvals.pending.length"
      @answer="answer"
    />
    <QuitConfirmDialog
      :show="quitRunning > 0 || quitPluginTasks > 0"
      :running-count="quitRunning"
      :plugin-task-count="quitPluginTasks"
      :busy="quitBusy"
      @decide="decideQuit"
    />
    <UpdateChangelogDialog v-if="updater.changelogOpen" />
    <DevPackUpdateDialog v-if="devpacks.updatePromptOpen" />
    <CommandPalette
      :open="palette.isOpen.value"
      :query="palette.query.value"
      :prefix="palette.prefix.value"
      :sections="palette.sections.value"
      :active-index="palette.activeIndex.value"
      :loading="palette.loading.value"
      @update:query="palette.query.value = $event"
      @close="palette.close"
      @set-mode="palette.setMode"
      @move="palette.move"
      @set-active="palette.activeIndex.value = $event"
      @select="palette.runItem"
      @sub-action="palette.runSubAction"
      @run-active="palette.runActive"
    />
  </div>
</template>

<style scoped>
.shell {
  height: 100vh;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.shell__title {
  flex: none;
}

.shell__body {
  flex: 1 1 0;
  min-height: 0;
  display: flex;
}

/* 仅过渡固定侧栏 width，避免 Grid 1fr 过渡在窗口缩放时触发整页级联插值 */
.shell__nav {
  flex: none;
  width: var(--nw-sider-w);
  transition: width var(--nw-dur-sider) var(--nw-ease-sider);
}

.shell.is-collapsed .shell__nav {
  width: var(--nw-sider-collapsed-w);
}

.shell__main {
  position: relative;
  flex: 1 1 0;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: var(--nw-bg-panel);
}

.shell__main > :not(.nw-stage-backdrop) {
  position: relative;
  z-index: 1;
}

.shell__notice {
  margin: var(--nw-sp-3) var(--nw-sp-6) 0;
}
</style>
