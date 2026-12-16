<script setup lang="ts">
/** 顶部编辑域切换条：按真实已实现的编辑域与插件扩展域注册切换，右侧提供停靠区域显隐与重置布局。 */
import { computed, inject, type Component } from 'vue'
import { useI18n } from 'vue-i18n'
import { NButton, NTooltip } from 'naive-ui'
import {
  Box,
  Clapperboard,
  Code2,
  Film,
  Layers,
  LayoutGrid,
  PanelBottom,
  PanelLeft,
  PanelRight,
  Puzzle,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Wrench
} from 'lucide-vue-next'
import type { StudioEditorPluginDomainSpec } from '../../../../../shared/dto/studio-editor'
import {
  pluginDomainKey,
  STUDIO_PLUGIN_SLOTS_KEY,
  type PluginEditorDomainKey
} from './plugin-slots'

export type EditorDomainId = 'jsonui' | 'model_anim' | PluginEditorDomainKey

interface DomainEntry {
  readonly id: 'jsonui' | 'model_anim'
  readonly labelKey: string
  readonly icon: Component
}

const EDITOR_DOMAINS: readonly DomainEntry[] = [
  { id: 'jsonui', labelKey: 'studioEditor.domains.jsonui', icon: LayoutGrid },
  { id: 'model_anim', labelKey: 'studioEditor.domains.modelAnim', icon: Box }
]

const PLUGIN_ICON_MAP: Readonly<Record<string, Component>> = {
  film: Film,
  clapperboard: Clapperboard,
  puzzle: Puzzle,
  sparkles: Sparkles,
  layers: Layers,
  box: Box,
  sliders: SlidersHorizontal,
  wrench: Wrench,
  code: Code2
}

const resolvePluginIcon = (iconName?: string): Component =>
  (iconName ? PLUGIN_ICON_MAP[iconName.toLowerCase()] : undefined) ?? Puzzle

const props = withDefaults(
  defineProps<{
    readonly activeDomain: EditorDomainId
    readonly showLeft: boolean
    readonly showBottom: boolean
    readonly showRight: boolean
    readonly pluginDomains?: readonly StudioEditorPluginDomainSpec[]
    readonly showDockOps?: boolean
  }>(),
  {
    pluginDomains: undefined,
    showDockOps: true
  }
)

const slotsCtx = inject(STUDIO_PLUGIN_SLOTS_KEY, null)
const effectivePluginDomains = computed(
  () => props.pluginDomains ?? slotsCtx?.pluginDomains.value ?? []
)

const emit = defineEmits<{
  'update:activeDomain': [domain: EditorDomainId]
  toggleRegion: [region: 'left' | 'bottom' | 'right']
  resetLayout: []
}>()

const { t } = useI18n()
</script>

<template>
  <nav class="domain-bar">
    <div class="domain-bar__tabs">
      <button
        v-for="domain in EDITOR_DOMAINS"
        :key="domain.id"
        type="button"
        class="domain-btn"
        :class="{ 'domain-btn--active': activeDomain === domain.id }"
        @click="emit('update:activeDomain', domain.id)"
      >
        <component :is="domain.icon" :size="13" />
        <span>{{ t(domain.labelKey) }}</span>
      </button>
      <button
        v-for="pd in effectivePluginDomains"
        :key="pluginDomainKey(pd)"
        type="button"
        class="domain-btn"
        :class="{ 'domain-btn--active': activeDomain === pluginDomainKey(pd) }"
        @click="emit('update:activeDomain', pluginDomainKey(pd))"
      >
        <component :is="resolvePluginIcon(pd.iconName)" :size="13" />
        <span>{{ pd.title }}</span>
      </button>
    </div>

    <div v-if="showDockOps" class="domain-bar__dock-ops">
      <NTooltip placement="bottom">
        <template #trigger>
          <NButton
            size="small"
            class="domain-bar__icon"
            :type="showLeft ? 'primary' : 'default'"
            :secondary="showLeft"
            :quaternary="!showLeft"
            :aria-label="t('studioEditor.dock.leftRegion')"
            @click="emit('toggleRegion', 'left')"
          >
            <template #icon><PanelLeft :size="14" /></template>
          </NButton>
        </template>
        {{ t('studioEditor.dock.leftRegion') }}
      </NTooltip>

      <NTooltip placement="bottom">
        <template #trigger>
          <NButton
            size="small"
            class="domain-bar__icon"
            :type="showBottom ? 'primary' : 'default'"
            :secondary="showBottom"
            :quaternary="!showBottom"
            :aria-label="t('studioEditor.dock.bottomRegion')"
            @click="emit('toggleRegion', 'bottom')"
          >
            <template #icon><PanelBottom :size="14" /></template>
          </NButton>
        </template>
        {{ t('studioEditor.dock.bottomRegion') }}
      </NTooltip>

      <NTooltip placement="bottom">
        <template #trigger>
          <NButton
            size="small"
            class="domain-bar__icon"
            :type="showRight ? 'primary' : 'default'"
            :secondary="showRight"
            :quaternary="!showRight"
            :aria-label="t('studioEditor.dock.rightRegion')"
            @click="emit('toggleRegion', 'right')"
          >
            <template #icon><PanelRight :size="14" /></template>
          </NButton>
        </template>
        {{ t('studioEditor.dock.rightRegion') }}
      </NTooltip>

      <span class="domain-bar__sep" />

      <NTooltip placement="bottom">
        <template #trigger>
          <NButton
            size="small"
            quaternary
            class="domain-bar__icon"
            :aria-label="t('studioEditor.dock.resetLayout')"
            @click="emit('resetLayout')"
          >
            <template #icon><RotateCcw :size="13" /></template>
          </NButton>
        </template>
        {{ t('studioEditor.dock.resetLayout') }}
      </NTooltip>
    </div>
  </nav>
</template>

<style scoped>
.domain-bar {
  height: 38px;
  padding: 0 var(--nw-sp-3);
  background: var(--nw-bg-raised);
  border-bottom: 1px solid var(--nw-border);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--nw-sp-2);
  flex-shrink: 0;
}

.domain-bar__tabs {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  overflow-x: auto;
}

.domain-btn {
  height: 28px;
  padding: 0 12px;
  border: 1px solid transparent;
  border-radius: var(--nw-radius-sm);
  background: transparent;
  color: var(--nw-text-2);
  font-size: var(--nw-fs-sm);
  font-weight: 500;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  cursor: pointer;
  white-space: nowrap;
  transition:
    background-color var(--nw-dur-fast) var(--nw-ease),
    border-color var(--nw-dur-fast) var(--nw-ease),
    color var(--nw-dur-fast) var(--nw-ease),
    transform var(--nw-dur-fast) var(--nw-ease);
}

.domain-btn:hover {
  background: var(--nw-bg-panel);
  color: var(--nw-text);
}

.domain-btn:active {
  transform: scale(0.97);
}

.domain-btn--active {
  background: color-mix(in srgb, var(--nw-primary) 16%, transparent);
  border-color: color-mix(in srgb, var(--nw-primary) 45%, transparent);
  color: var(--nw-primary);
  font-weight: 600;
}

.domain-bar__dock-ops {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.domain-bar__icon {
  width: 28px;
  height: 28px;
  padding: 0;
}

.domain-bar__sep {
  width: 1px;
  height: 14px;
  background: var(--nw-border-strong);
  margin: 0 2px;
}
</style>
