<script setup lang="ts">
/** 浏览器式多编辑器标签栏：支持切换、关闭、分页移至独立窗口与合页回其他窗口。 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { NDropdown, NTooltip } from 'naive-ui'
import { Bot, ExternalLink, Merge, Plus, X } from 'lucide-vue-next'
import type { EditorTabSummary, EditorWindowPeer } from '../../../../../shared/dto/studio-editor'
import MarqueeText from '../../../components/base/MarqueeText.vue'

const props = defineProps<{
  readonly tabs: readonly EditorTabSummary[]
  readonly activeTabId: string | null
  readonly peers: readonly EditorWindowPeer[]
  readonly projectName: string | null
  readonly agentOpen?: boolean
}>()

const emit = defineEmits<{
  activate: [tabId: string | null]
  create: []
  close: [tab: EditorTabSummary]
  detach: [tabId: string]
  merge: [tabId: string, toWindowId: string]
  toggleAgent: []
}>()

const { t } = useI18n()

const mergeOptions = computed(() =>
  props.peers.map((p) => ({
    key: p.windowId,
    label: t('studioEditor.tabs.mergeInto', { title: p.activeTitle ?? p.windowId })
  }))
)
</script>

<template>
  <header class="tabbar">
    <NTooltip placement="bottom">
      <template #trigger>
        <button
          type="button"
          class="tabbar__badge"
          :aria-label="t('studioEditor.tabs.assetHome')"
          @click="emit('activate', null)"
        >
          {{ projectName ?? t('studioEditor.title') }}
        </button>
      </template>
      {{ t('studioEditor.tabs.assetHome') }}
    </NTooltip>

    <div class="tabbar__strip">
      <TransitionGroup name="nw-tab" tag="div" class="tabbar__tabs">
        <div
          v-for="tab in tabs"
          :key="tab.tabId"
          class="tab"
          :class="{ 'tab--active': activeTabId === tab.tabId }"
          @click="emit('activate', tab.tabId)"
        >
          <span class="tab__dot" :class="`tab__dot--${tab.kind}`" />
          <MarqueeText class="tab__title" :text="tab.title" />
          <span v-if="tab.dirty" class="tab__dirty" />
          <div class="tab__ops" @click.stop>
            <NTooltip v-if="peers.length > 0" placement="bottom">
              <template #trigger>
                <span class="tab__mini-wrap">
                  <NDropdown
                    trigger="click"
                    :options="mergeOptions"
                    @select="(key) => emit('merge', tab.tabId, String(key))"
                  >
                    <button
                      type="button"
                      class="tab__mini"
                      :aria-label="t('studioEditor.tabs.merge')"
                    >
                      <Merge :size="12" />
                    </button>
                  </NDropdown>
                </span>
              </template>
              {{ t('studioEditor.tabs.merge') }}
            </NTooltip>
            <NTooltip v-if="tabs.length > 1" placement="bottom">
              <template #trigger>
                <button
                  type="button"
                  class="tab__mini"
                  :aria-label="t('studioEditor.tabs.detach')"
                  @click="emit('detach', tab.tabId)"
                >
                  <ExternalLink :size="12" />
                </button>
              </template>
              {{ t('studioEditor.tabs.detach') }}
            </NTooltip>
            <NTooltip placement="bottom">
              <template #trigger>
                <button
                  type="button"
                  class="tab__mini"
                  :aria-label="t('studioEditor.tabs.close')"
                  @click="emit('close', tab)"
                >
                  <X :size="12" />
                </button>
              </template>
              {{ t('studioEditor.tabs.close') }}
            </NTooltip>
          </div>
        </div>
      </TransitionGroup>

      <NTooltip placement="bottom">
        <template #trigger>
          <button
            type="button"
            class="tabbar__add"
            :aria-label="t('studioEditor.tabs.newTab')"
            @click="emit('create')"
          >
            <Plus :size="14" />
          </button>
        </template>
        {{ t('studioEditor.tabs.newTab') }}
      </NTooltip>
    </div>

    <div class="tabbar__drag" />
    <button
      type="button"
      class="tabbar__agent"
      :class="{ 'is-active': agentOpen }"
      @click="emit('toggleAgent')"
    >
      <Bot :size="14" />
      <span>{{ t('studioEditor.agentChat.modeBtn') }}</span>
    </button>
  </header>
</template>

<style scoped>
.tabbar {
  height: 44px;
  display: flex;
  align-items: center;
  gap: var(--nw-sp-2);
  padding: 0 144px 0 var(--nw-sp-3);
  background: var(--nw-bg-base);
  border-bottom: 1px solid var(--nw-border);
  -webkit-app-region: drag;
  flex-shrink: 0;
}

.tabbar__badge,
.tabbar__strip,
.tabbar__agent {
  -webkit-app-region: no-drag;
}

.tabbar__agent {
  height: 26px;
  padding: 0 10px;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  border: 1px solid var(--nw-border-strong);
  border-radius: 999px;
  background: var(--nw-bg-raised);
  color: var(--nw-text-2);
  font-size: var(--nw-fs-xs);
  font-weight: 500;
  cursor: pointer;
  flex-shrink: 0;
  transition:
    color var(--nw-dur-fast) var(--nw-ease),
    border-color var(--nw-dur-fast) var(--nw-ease),
    background-color var(--nw-dur-fast) var(--nw-ease);
}

.tabbar__agent:hover {
  color: var(--nw-text);
  border-color: var(--nw-primary);
}

.tabbar__agent.is-active {
  background: var(--nw-primary-soft);
  border-color: var(--nw-primary);
  color: var(--nw-primary-hover);
}

.tabbar__badge {
  height: 28px;
  padding: 0 12px;
  display: inline-flex;
  align-items: center;
  font-size: var(--nw-fs-sm);
  font-weight: 600;
  line-height: 1;
  color: var(--nw-text-2);
  border-radius: var(--nw-radius-sm);
  background: var(--nw-bg-raised);
  border: 1px solid var(--nw-border);
  cursor: pointer;
  flex-shrink: 0;
  transition:
    color var(--nw-dur-fast) var(--nw-ease),
    border-color var(--nw-dur-fast) var(--nw-ease),
    background-color var(--nw-dur-fast) var(--nw-ease),
    transform var(--nw-dur-fast) var(--nw-ease);
}

.tabbar__badge:hover {
  color: var(--nw-text);
  border-color: var(--nw-border-strong);
}

.tabbar__badge:active {
  transform: scale(0.97);
}

.tabbar__strip {
  display: flex;
  align-items: center;
  gap: 4px;
  height: 100%;
  overflow-x: auto;
  min-width: 0;
}

.tabbar__tabs {
  display: flex;
  align-items: flex-end;
  gap: 4px;
  height: 100%;
}

.tab {
  align-self: flex-end;
  height: 36px;
  max-width: 240px;
  padding: 0 8px 0 12px;
  border-radius: var(--nw-radius-md) var(--nw-radius-md) 0 0;
  display: inline-flex;
  align-items: center;
  gap: 7px;
  font-size: var(--nw-fs-sm);
  color: var(--nw-text-2);
  border: 1px solid transparent;
  border-bottom: none;
  cursor: pointer;
  flex-shrink: 0;
  transition:
    background-color var(--nw-dur-fast) var(--nw-ease),
    color var(--nw-dur-fast) var(--nw-ease),
    border-color var(--nw-dur-fast) var(--nw-ease);
}

.nw-tab-enter-active,
.nw-tab-leave-active {
  transition:
    opacity var(--nw-dur-fast) var(--nw-ease-out),
    transform var(--nw-dur-fast) var(--nw-ease-out);
}

.nw-tab-enter-from,
.nw-tab-leave-to {
  opacity: 0;
  transform: translateY(4px) scale(0.96);
}

.tab:hover {
  background: var(--nw-bg-raised);
  color: var(--nw-text);
}

.tab--active {
  background: var(--nw-bg-panel);
  color: var(--nw-text);
  border-color: var(--nw-border);
  font-weight: 500;
}

.tab__dot {
  width: 7px;
  height: 7px;
  border-radius: 2px;
  flex-shrink: 0;
}

.tab__dot--jsonui {
  background: var(--nw-primary);
}

.tab__dot--model_anim {
  background: var(--nw-cyan);
}

.tab__dot--vfx {
  background: var(--nw-purple);
}

.tab__dot--map {
  background: var(--nw-gold);
}

.tab__title {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  line-height: 1.2;
}

.tab__dirty {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--nw-warning);
  flex-shrink: 0;
}

.tab__ops {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  flex-shrink: 0;
}

.tab__mini {
  width: 20px;
  height: 20px;
  padding: 0;
  margin: 0;
  border: none;
  border-radius: var(--nw-radius-sm);
  background: transparent;
  color: var(--nw-text-3);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  line-height: 0;
  cursor: pointer;
  flex-shrink: 0;
  transition:
    background-color var(--nw-dur-fast) var(--nw-ease),
    color var(--nw-dur-fast) var(--nw-ease),
    transform var(--nw-dur-fast) var(--nw-ease);
}

.tab__mini:hover {
  background: var(--nw-bg-strong);
  color: var(--nw-text);
}

.tab__mini:active {
  transform: scale(0.9);
}

.tabbar__add {
  width: 26px;
  height: 26px;
  padding: 0;
  margin: 0;
  border: 1px solid transparent;
  border-radius: var(--nw-radius-sm);
  background: transparent;
  color: var(--nw-text-2);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  line-height: 0;
  cursor: pointer;
  flex-shrink: 0;
  transition:
    background-color var(--nw-dur-fast) var(--nw-ease),
    border-color var(--nw-dur-fast) var(--nw-ease),
    color var(--nw-dur-fast) var(--nw-ease),
    transform var(--nw-dur-fast) var(--nw-ease);
}

.tabbar__add:hover {
  background: var(--nw-bg-raised);
  border-color: var(--nw-border);
  color: var(--nw-text);
}

.tabbar__add:active {
  transform: scale(0.92);
}

.tabbar__drag {
  flex: 1;
  min-width: 24px;
}
</style>
