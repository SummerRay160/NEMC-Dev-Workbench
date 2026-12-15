<script setup lang="ts">
/** 插件编辑器域宿主：渲染插件贡献的独立编辑器域视图并传递当前项目与文件上下文。 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { NAlert } from 'naive-ui'
import type { StudioEditorPluginDomainSpec } from '../../../../../shared/dto/studio-editor'
import { PluginViewHost } from '../../../domains/plugins'
import { usePluginsStore } from '../../../stores/plugins.store'
import EditorDomainBar, { type EditorDomainId } from './EditorDomainBar.vue'
import { pluginDomainKey } from './plugin-slots'

const props = defineProps<{
  readonly domain: StudioEditorPluginDomainSpec
  readonly projectId: string | null
  readonly activeFilePath: string | null
  readonly pluginDomains?: readonly StudioEditorPluginDomainSpec[]
}>()

const emit = defineEmits<{
  switchDomain: [domain: EditorDomainId]
}>()

const { t } = useI18n()
const pluginsStore = usePluginsStore()
pluginsStore.start()

const detail = computed(() => pluginsStore.detailsById[props.domain.pluginId] ?? null)
const activeDomainKey = computed(() => pluginDomainKey(props.domain))
</script>

<template>
  <div class="plugin-editor">
    <EditorDomainBar
      :active-domain="activeDomainKey"
      :show-left="false"
      :show-bottom="false"
      :show-right="false"
      :show-dock-ops="false"
      :plugin-domains="pluginDomains"
      @update:active-domain="(d) => d !== activeDomainKey && emit('switchDomain', d)"
    />

    <div class="plugin-editor__context">
      <span v-if="projectId" class="plugin-editor__meta">
        {{ t('studioEditor.domains.pluginContextProject', { id: projectId }) }}
      </span>
      <span class="plugin-editor__meta plugin-editor__meta--path">
        {{
          activeFilePath
            ? t('studioEditor.domains.pluginContextFile', { path: activeFilePath })
            : t('studioEditor.domains.pluginContextNone')
        }}
      </span>
    </div>

    <div class="plugin-editor__stage">
      <Transition name="nw-fade" mode="out-in">
        <NAlert
          v-if="pluginsStore.loaded && !detail"
          key="unavailable"
          type="warning"
          :title="t('studioEditor.domains.pluginUnavailableTitle')"
        >
          {{ t('studioEditor.domains.pluginUnavailableDesc') }}
        </NAlert>
        <PluginViewHost
          v-else
          :key="`${domain.pluginId}:${domain.viewId}`"
          class="plugin-editor__host"
          :plugin-id="domain.pluginId"
          :view-id="domain.viewId"
          :project-id="projectId"
          :active-file-path="activeFilePath"
          :plugin-name="detail?.name ?? domain.pluginId"
          :trust-level="detail?.trustLevel ?? 'community'"
          :source-kind="detail?.sourceKind"
          :show-open-window="true"
        />
      </Transition>
    </div>
  </div>
</template>

<style scoped>
.plugin-editor {
  flex: 1;
  display: flex;
  flex-direction: column;
  min-height: 0;
  min-width: 0;
}

.plugin-editor__context {
  display: flex;
  align-items: center;
  gap: var(--nw-sp-3);
  padding: 4px var(--nw-sp-3);
  background: var(--nw-bg-base);
  border-bottom: 1px solid var(--nw-border);
  font-size: var(--nw-fs-xs);
  color: var(--nw-text-3);
  min-width: 0;
}

.plugin-editor__meta {
  white-space: nowrap;
}

.plugin-editor__meta--path {
  font-family: var(--nw-mono);
  overflow: hidden;
  text-overflow: ellipsis;
}

.plugin-editor__stage {
  flex: 1;
  min-height: 0;
  min-width: 0;
  padding: var(--nw-sp-3);
  display: flex;
  flex-direction: column;
}

.plugin-editor__host {
  flex: 1;
  min-height: 0;
}
</style>
