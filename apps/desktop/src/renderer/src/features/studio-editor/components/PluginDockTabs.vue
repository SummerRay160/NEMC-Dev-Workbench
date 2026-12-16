<script setup lang="ts">
/** 停靠槽位插件标签页宿主：在同一停靠槽位内切换内置面板与插件贡献的扩展面板。 */
import { computed, inject, ref, watch } from 'vue'
import type { StudioEditorPluginDockSpec } from '../../../../../shared/dto/studio-editor'
import { PluginViewHost } from '../../../domains/plugins'
import { usePluginsStore } from '../../../stores/plugins.store'
import type { DockSlot } from '../dock'
import { STUDIO_PLUGIN_SLOTS_KEY } from './plugin-slots'

const props = defineProps<{
  readonly slotName: DockSlot
  readonly domain: 'jsonui' | 'model_anim'
  readonly builtinTitle: string
}>()

const BUILTIN_KEY = '__builtin__'
const slotsCtx = inject(STUDIO_PLUGIN_SLOTS_KEY, null)
const pluginsStore = usePluginsStore()
pluginsStore.start()

const activeKey = ref<string>(BUILTIN_KEY)

const panelKey = (spec: StudioEditorPluginDockSpec): string => `${spec.pluginId}:${spec.id}`

const matchingPanels = computed<readonly StudioEditorPluginDockSpec[]>(() => {
  const panels = slotsCtx?.pluginDockPanels.value ?? []
  return panels.filter(
    (panel) =>
      panel.dockSlot === props.slotName &&
      (panel.domains.includes('*') || panel.domains.includes(props.domain))
  )
})

watch(
  matchingPanels,
  (list) => {
    if (
      activeKey.value !== BUILTIN_KEY &&
      !list.some((item) => panelKey(item) === activeKey.value)
    ) {
      activeKey.value = BUILTIN_KEY
    }
  },
  { immediate: true }
)

const activePluginPanel = computed<StudioEditorPluginDockSpec | null>(
  () => matchingPanels.value.find((item) => panelKey(item) === activeKey.value) ?? null
)

const activeDetail = computed(() =>
  activePluginPanel.value
    ? (pluginsStore.detailsById[activePluginPanel.value.pluginId] ?? null)
    : null
)
</script>

<template>
  <slot v-if="matchingPanels.length === 0" />
  <div v-else class="dock-plugin-tabs">
    <div class="dock-plugin-tabs__bar">
      <button
        type="button"
        class="dock-plugin-tabs__tab"
        :class="{ 'is-active': activeKey === BUILTIN_KEY }"
        @click="activeKey = BUILTIN_KEY"
      >
        {{ builtinTitle }}
      </button>
      <button
        v-for="panel in matchingPanels"
        :key="panelKey(panel)"
        type="button"
        class="dock-plugin-tabs__tab"
        :class="{ 'is-active': activeKey === panelKey(panel) }"
        @click="activeKey = panelKey(panel)"
      >
        {{ panel.title }}
      </button>
    </div>
    <div class="dock-plugin-tabs__body">
      <Transition name="nw-dock-body" mode="out-in">
        <div v-if="activeKey === BUILTIN_KEY" key="builtin" class="dock-plugin-tabs__pane">
          <slot />
        </div>
        <div
          v-else-if="activePluginPanel"
          :key="panelKey(activePluginPanel)"
          class="dock-plugin-tabs__pane dock-plugin-tabs__pane--plugin"
        >
          <PluginViewHost
            class="dock-plugin-tabs__host"
            :plugin-id="activePluginPanel.pluginId"
            :view-id="activePluginPanel.viewId"
            :project-id="slotsCtx?.projectId.value ?? null"
            :active-file-path="slotsCtx?.activeFilePath.value ?? null"
            :plugin-name="activeDetail?.name ?? activePluginPanel.pluginId"
            :trust-level="activeDetail?.trustLevel ?? 'community'"
            :source-kind="activeDetail?.sourceKind"
          />
        </div>
      </Transition>
    </div>
  </div>
</template>

<style scoped>
.dock-plugin-tabs {
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.dock-plugin-tabs__bar {
  display: flex;
  align-items: center;
  gap: 2px;
  padding: 4px var(--nw-sp-2);
  background: var(--nw-bg-base);
  border-bottom: 1px solid var(--nw-border);
  overflow-x: auto;
  flex-shrink: 0;
}

.dock-plugin-tabs__tab {
  height: 24px;
  padding: 0 8px;
  border: 1px solid transparent;
  border-radius: var(--nw-radius-sm);
  background: transparent;
  color: var(--nw-text-3);
  font-size: var(--nw-fs-xs);
  white-space: nowrap;
  cursor: pointer;
}

.dock-plugin-tabs__tab:hover {
  color: var(--nw-text);
  background: var(--nw-bg-strong);
}

.dock-plugin-tabs__tab.is-active {
  background: color-mix(in srgb, var(--nw-primary) 16%, transparent);
  border-color: color-mix(in srgb, var(--nw-primary) 40%, transparent);
  color: var(--nw-primary);
  font-weight: 600;
}

.dock-plugin-tabs__body {
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.dock-plugin-tabs__pane {
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.dock-plugin-tabs__pane--plugin {
  padding: var(--nw-sp-2);
}

.dock-plugin-tabs__host {
  flex: 1;
  min-height: 0;
}
</style>
