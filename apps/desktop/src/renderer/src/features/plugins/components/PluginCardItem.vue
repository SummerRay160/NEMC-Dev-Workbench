<script setup lang="ts">
/** 已安装插件列表行：与开发包行一致的轻盈分隔行样式，左绿条选中、精简状态微元与快捷开关。 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { NSwitch } from 'naive-ui'
import type { PluginSummary } from '../../../../../shared/dto/plugins'
import StatusDot from '../../../components/base/StatusDot.vue'
import PluginIcon from '../../../components/domain/PluginIcon.vue'
import { stateDotPulse, stateDotTone } from '../composables/plugins-badges'

const props = defineProps<{
  plugin: PluginSummary
  selected: boolean
  busy: boolean
}>()

const emit = defineEmits<{
  select: []
  toggle: [enabled: boolean]
}>()

const { t } = useI18n()

const sourceMeta = computed(() =>
  props.plugin.sourceKind === 'dev-dir'
    ? t('plugins.sourceKind.devDir')
    : t(`plugins.trust.${props.plugin.trustLevel}`)
)

const isAlertState = computed(
  () =>
    props.plugin.state === 'faulted' ||
    props.plugin.state === 'invalid' ||
    props.plugin.state === 'incompatible'
)
</script>

<template>
  <div
    class="plugin-row"
    :class="{ 'is-selected': selected, 'is-alert': isAlertState }"
    role="button"
    tabindex="0"
    @click="emit('select')"
    @keydown.enter="emit('select')"
  >
    <PluginIcon
      :plugin-id="plugin.id"
      :name="plugin.name"
      :icon="plugin.icon"
      :size="36"
      :radius="8"
    />
    <div class="plugin-row__main">
      <div class="plugin-row__top">
        <span class="plugin-row__name" :title="plugin.name">{{ plugin.name }}</span>
        <span class="plugin-row__version">{{ `v${plugin.version}` }}</span>
      </div>
      <div class="plugin-row__desc" :title="plugin.description || plugin.id">
        {{ plugin.description || plugin.id }}
      </div>
      <div class="plugin-row__meta">
        <StatusDot
          :tone="stateDotTone(plugin.state)"
          :pulse="stateDotPulse(plugin.state)"
          :size="6"
        />
        <span class="plugin-row__state" :class="{ 'is-alert': isAlertState }">
          {{ t(`plugins.states.${plugin.state}`) }}
        </span>
        <span class="plugin-row__sep" aria-hidden="true">·</span>
        <span class="plugin-row__source">{{ sourceMeta }}</span>
      </div>
    </div>
    <div class="plugin-row__ctrl" @click.stop>
      <NSwitch
        size="small"
        :value="plugin.enabled"
        :disabled="busy || plugin.state === 'invalid' || plugin.state === 'incompatible'"
        @update:value="(v: boolean) => emit('toggle', v)"
      />
    </div>
  </div>
</template>

<style scoped>
.plugin-row {
  display: flex;
  align-items: flex-start;
  gap: var(--nw-sp-3);
  padding: 12px 14px;
  border-bottom: 1px solid var(--nw-border);
  background: transparent;
  cursor: pointer;
  transition:
    background-color var(--nw-dur) var(--nw-ease),
    box-shadow var(--nw-dur) var(--nw-ease);
}

.plugin-row:last-child {
  border-bottom: 0;
}

.plugin-row:hover {
  background: var(--nw-bg-strong);
}

.plugin-row.is-selected {
  background: var(--nw-primary-soft);
  box-shadow: inset 3px 0 0 var(--nw-primary);
}

.plugin-row.is-alert:not(.is-selected) {
  box-shadow: inset 3px 0 0 var(--nw-error);
}

.plugin-row__main {
  flex: 1;
  min-width: 0;
  display: grid;
  gap: 3px;
}

.plugin-row__top {
  display: flex;
  align-items: baseline;
  gap: 6px;
  min-width: 0;
}

.plugin-row__name {
  font-size: var(--nw-fs-sm);
  font-weight: 600;
  color: var(--nw-text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.plugin-row__version {
  flex: none;
  font-family: var(--nw-mono);
  font-size: 11px;
  color: var(--nw-text-3);
}

.plugin-row__desc {
  font-size: var(--nw-fs-xs);
  color: var(--nw-text-2);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.plugin-row__meta {
  display: flex;
  align-items: center;
  gap: 5px;
  margin-top: 1px;
  font-size: 11px;
  color: var(--nw-text-3);
  min-width: 0;
}

.plugin-row__state {
  flex: none;
  color: var(--nw-text-2);
}

.plugin-row__state.is-alert {
  color: var(--nw-error);
  font-weight: 500;
}

.plugin-row__sep {
  flex: none;
  opacity: 0.6;
}

.plugin-row__source {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.plugin-row__ctrl {
  flex: none;
  padding-top: 2px;
}
</style>
