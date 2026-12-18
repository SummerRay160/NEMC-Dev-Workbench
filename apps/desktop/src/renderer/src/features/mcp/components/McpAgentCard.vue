<script setup lang="ts">
/** 单个 Agent / CLI 接入卡片：统一工作台排版，顶部标题与更多菜单、紧凑路径信息、底部状态与主操作。 */
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { AppWindow, Ellipsis, Terminal } from 'lucide-vue-next'
import { NButton, NDropdown, NInput } from 'naive-ui'
import type { McpAgentView } from '../../../../../shared/dto/mcp'
import MarqueeText from '../../../components/base/MarqueeText.vue'
import StatusDot from '../../../components/base/StatusDot.vue'
import { buildAgentMenuOptions, resolvePrimaryAction } from './agent-card-actions'

const props = defineProps<{
  readonly agent: McpAgentView
  readonly busy: boolean
  readonly disabled: boolean
}>()

const emit = defineEmits<{
  install: []
  installAndMark: []
  remove: []
  toggleMark: []
  setDefault: []
  probeCli: []
  saveCustomPath: [path: string | null]
}>()

const { t } = useI18n()
const editingPath = ref(false)
const draftPath = ref('')

const cliReady = computed(() => Boolean(props.agent.cli?.resolvedPath))
const cliMetaText = computed(() =>
  props.agent.cli
    ? props.agent.cli.resolvedPath ||
      t('mcp.agents.cliNotFoundShort', { cmd: props.agent.cli.command })
    : ''
)

const subtitleText = computed(() => {
  if (props.agent.cli) {
    const parts = [props.agent.cli.command, t(`mcp.agents.acpMode.${props.agent.cli.acpMode}`)]
    if (props.agent.cli.version) parts.push(props.agent.cli.version)
    return parts.join(' · ')
  }
  return props.agent.transport === 'stdio'
    ? `${t('mcp.agents.mcpHostSub')} · ${t('mcp.agents.bridge')}`
    : t('mcp.agents.mcpHostSub')
})

const footerStatus = computed<{
  readonly label: string
  readonly tone: 'success' | 'warning' | 'muted'
  readonly pulse: boolean
}>(() => {
  if (props.agent.cli?.isDefault) {
    return { label: t('mcp.agents.cliReadyDefault'), tone: 'success', pulse: true }
  }
  if (props.agent.cli?.marked) {
    return { label: t('mcp.agents.cliMarkedTag'), tone: 'success', pulse: false }
  }
  if (props.agent.status === 'outdated') {
    return { label: t('mcp.agents.status.outdated'), tone: 'warning', pulse: false }
  }
  if (props.agent.status === 'installed') {
    return { label: t('mcp.agents.synced'), tone: 'success', pulse: false }
  }
  return {
    label: props.agent.detected ? t('mcp.agents.status.absent') : t('mcp.agents.notDetected'),
    tone: 'muted',
    pulse: false
  }
})

const openPathEditor = (): void => {
  draftPath.value = props.agent.cli?.customPath ?? ''
  editingPath.value = true
}

const submitPath = (): void => {
  emit('saveCustomPath', draftPath.value.trim() || null)
  editingPath.value = false
}

const primaryAction = computed(() => resolvePrimaryAction(props.agent, props.disabled, t))
const menuOptions = computed(() => buildAgentMenuOptions(props.agent, t))

function dispatchAction(key: string | number): void {
  if (key === 'probe') emit('probeCli')
  else if (key === 'path') openPathEditor()
  else if (key === 'installOnly' || key === 'install') emit('install')
  else if (key === 'installAndMark') emit('installAndMark')
  else if (key === 'setDefault') emit('setDefault')
  else if (key === 'unmark' || key === 'toggleMark') emit('toggleMark')
  else if (key === 'remove') emit('remove')
}
</script>

<template>
  <article
    class="card"
    :class="{
      'is-active nw-grad-frame nw-beam-top':
        Boolean(agent.cli?.marked) || agent.status === 'installed',
      'is-outdated': agent.status === 'outdated'
    }"
  >
    <header class="card__head">
      <div
        class="card__icon"
        :class="{ 'is-cli': Boolean(agent.cli), 'is-marked': Boolean(agent.cli?.marked) }"
      >
        <Terminal v-if="agent.cli" :size="15" />
        <AppWindow v-else :size="15" />
      </div>

      <div class="card__title-wrap">
        <div class="card__title-row">
          <span class="card__name" :class="{ 'is-muted': !agent.detected }">{{ agent.name }}</span>
        </div>
        <div class="card__sub">{{ subtitleText }}</div>
      </div>

      <NDropdown
        v-if="menuOptions.length > 0"
        trigger="click"
        placement="bottom-end"
        :options="menuOptions"
        @select="dispatchAction"
      >
        <NButton
          class="card__more"
          size="tiny"
          quaternary
          :disabled="disabled"
          :aria-label="t('mcp.agents.moreActions')"
        >
          <template #icon><Ellipsis :size="15" /></template>
        </NButton>
      </NDropdown>
    </header>

    <div class="card__rows">
      <div class="card__row">
        <span class="card__label">{{ t('mcp.agents.rowLabels.mcp') }}</span>
        <MarqueeText class="card__value" :text="agent.configPath" />
      </div>
      <div v-if="agent.cli" class="card__row">
        <span class="card__label">{{ t('mcp.agents.rowLabels.cli') }}</span>
        <span class="card__cli-val" :class="{ 'is-found': cliReady }">
          <StatusDot :tone="cliReady ? 'success' : 'muted'" :size="6" />
          <MarqueeText class="card__value" :text="cliMetaText" />
        </span>
      </div>
    </div>

    <Transition name="nw-fade">
      <div v-if="agent.cli && editingPath" class="card__path-edit">
        <NInput
          v-model:value="draftPath"
          size="small"
          clearable
          :placeholder="t('mcp.agents.customPathPlaceholder', { cmd: agent.cli.command })"
          @keyup.enter="submitPath"
        />
        <NButton size="small" type="primary" :disabled="disabled" @click="submitPath">
          {{ t('mcp.agents.savePath') }}
        </NButton>
        <NButton size="small" quaternary @click="editingPath = false">
          {{ t('common.cancel') }}
        </NButton>
      </div>
    </Transition>

    <footer class="card__foot">
      <span class="card__state" :class="`is-${footerStatus.tone}`">
        <StatusDot :tone="footerStatus.tone" :pulse="footerStatus.pulse" :size="6" />
        <span>{{ footerStatus.label }}</span>
      </span>

      <NButton
        v-if="primaryAction"
        size="small"
        :type="primaryAction.primary ? 'primary' : 'default'"
        :secondary="primaryAction.primary"
        :disabled="primaryAction.disabled"
        :loading="busy"
        @click="dispatchAction(primaryAction.key)"
      >
        {{ primaryAction.label }}
      </NButton>
    </footer>
  </article>
</template>

<style scoped>
.card {
  display: flex;
  flex-direction: column;
  gap: var(--nw-sp-3);
  min-width: 0;
  padding: var(--nw-sp-4);
  border-radius: var(--nw-radius-lg);
  overflow: hidden;
  transition:
    border-color var(--nw-dur) var(--nw-ease),
    background-color var(--nw-dur) var(--nw-ease);
}

.card:not(.nw-grad-frame) {
  border: 1px solid var(--nw-border);
  background: color-mix(in srgb, var(--nw-bg-strong) 26%, var(--nw-bg-raised));
}

.card:not(.nw-grad-frame):hover,
.card:not(.nw-grad-frame):focus-within {
  border-color: var(--nw-border-strong);
}

.card.is-outdated {
  border-color: color-mix(in srgb, var(--nw-warning) 36%, var(--nw-border));
}

.card__head {
  display: flex;
  align-items: flex-start;
  gap: var(--nw-sp-3);
  min-width: 0;
}

.card__icon {
  display: grid;
  place-items: center;
  flex: none;
  width: 32px;
  height: 32px;
  border-radius: var(--nw-radius-sm);
  background: var(--nw-bg-raised);
  color: var(--nw-text-2);
}

.card__icon.is-cli.is-marked {
  background: var(--nw-primary-soft);
  color: var(--nw-primary-hover);
}

.card__title-wrap {
  display: grid;
  gap: 2px;
  flex: 1;
  min-width: 0;
}

.card__title-row {
  display: flex;
  align-items: center;
  gap: var(--nw-sp-2);
  min-width: 0;
}

.card__name {
  overflow: hidden;
  font-size: var(--nw-fs);
  font-weight: 600;
  color: var(--nw-text);
  line-height: 1.35;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.card__name.is-muted {
  color: var(--nw-text-2);
}

.card__sub {
  overflow: hidden;
  font-size: var(--nw-fs-xs);
  color: var(--nw-text-3);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.card__more {
  flex: none;
  margin-top: -2px;
  margin-right: -4px;
}

.card__rows {
  display: grid;
  gap: 6px;
  padding: 10px 12px;
  border: 1px solid var(--nw-border);
  border-radius: var(--nw-radius-md);
  background: var(--nw-bg-panel);
}

.card__row {
  display: grid;
  grid-template-columns: 36px minmax(0, 1fr);
  align-items: center;
  gap: var(--nw-sp-2);
  min-width: 0;
}

.card__label {
  font-size: var(--nw-fs-xs);
  color: var(--nw-text-3);
}

.card__cli-val {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  color: var(--nw-text-3);
}

.card__cli-val.is-found {
  color: var(--nw-text-2);
}

.card__value {
  font-family: var(--nw-mono);
  font-size: var(--nw-fs-xs);
  color: inherit;
}

.card__path-edit {
  display: flex;
  align-items: center;
  gap: var(--nw-sp-2);
}

.card__foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--nw-sp-2);
  min-height: 28px;
  margin-top: auto;
  padding-top: var(--nw-sp-2);
  border-top: 1px solid var(--nw-border);
}

.card__state {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  font-size: var(--nw-fs-xs);
  color: var(--nw-text-3);
}

.card__state.is-success {
  color: var(--nw-text-2);
}

.card__state.is-warning {
  color: var(--nw-warning);
}
</style>
