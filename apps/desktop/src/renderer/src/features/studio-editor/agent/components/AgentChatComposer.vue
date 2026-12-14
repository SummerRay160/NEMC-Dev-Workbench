<script setup lang="ts">
/** Agent 对话输入区：IDE 卡片式输入框、/ 斜杠命令补全、@ 引用、权限策略、完全放行与 CLI 配置项切换。 */
import { computed, nextTick, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import {
  Brain,
  ChevronDown,
  Cpu,
  Layers,
  Send,
  Shield,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Square
} from 'lucide-vue-next'
import { NButton, NDropdown, NTooltip, type DropdownOption } from 'naive-ui'
import type {
  AgentChatConfigOption,
  AgentChatPermissionPolicy,
  AgentChatSlashCommand
} from '../../../../../../shared/dto/agent-chat'
import AgentAttachmentList from './AgentAttachmentList.vue'
import AgentMentionPopover from './AgentMentionPopover.vue'
import AgentSlashCommandMenu from './AgentSlashCommandMenu.vue'
import type { EditorAgentAdapter, EditorAgentAttachment } from '../session/editor-agent-adapter'

const props = defineProps<{
  readonly draft: string
  readonly adapter: EditorAgentAdapter
  readonly attachments: readonly EditorAgentAttachment[]
  readonly includeContext: boolean
  readonly isConnecting: boolean
  readonly isStreaming: boolean
  readonly canSend: boolean
  readonly permissionPolicy: AgentChatPermissionPolicy
  readonly configOptions: readonly AgentChatConfigOption[]
  readonly commands: readonly AgentChatSlashCommand[]
  readonly placeholder?: string
}>()

const emit = defineEmits<{
  'update:draft': [value: string]
  'update:includeContext': [value: boolean]
  attach: [item: EditorAgentAttachment]
  removeAttachment: [id: string]
  setPolicy: [policy: AgentChatPermissionPolicy]
  setConfig: [configId: string, value: string]
  send: []
  cancel: []
}>()

const { t } = useI18n()

const hasNativeMode = computed(() =>
  props.configOptions.some((opt) => iconKindForConfig(opt) === 'mode')
)

const isFullAllow = computed(() => props.permissionPolicy === 'auto_all')

const matchedCommands = computed(() => {
  const raw = props.draft
  if (!raw.startsWith('/') || raw.includes('\n') || raw.includes(' ')) return []
  const q = raw.slice(1).toLowerCase()
  return props.commands.filter((c) => !q || c.name.toLowerCase().includes(q)).slice(0, 6)
})

const policyOptions = computed<DropdownOption[]>(() => [
  { key: 'ask', label: t('studioEditor.agentChat.policy.ask') },
  { key: 'auto_safe', label: t('studioEditor.agentChat.policy.autoSafe') },
  { key: 'auto_all', label: t('studioEditor.agentChat.policy.autoAll') }
])

const policyShortLabel = computed(() => {
  if (props.permissionPolicy === 'auto_safe')
    return t('studioEditor.agentChat.policy.autoSafeShort')
  if (props.permissionPolicy === 'auto_all') return t('studioEditor.agentChat.policy.autoAllShort')
  return t('studioEditor.agentChat.policy.askShort')
})

const policyBtnType = computed<'warning' | 'primary' | 'default'>(() => {
  if (props.permissionPolicy === 'auto_all') return 'warning'
  if (props.permissionPolicy === 'auto_safe') return 'primary'
  return 'default'
})

function dropdownForConfig(opt: AgentChatConfigOption): DropdownOption[] {
  return opt.options.map((o) => ({ key: o.value, label: o.name }))
}

function currentOptionLabel(opt: AgentChatConfigOption): string {
  const found = opt.options.find((o) => o.value === opt.currentValue)
  return found?.name ?? opt.currentValue
}

function tooltipForConfig(opt: AgentChatConfigOption): string {
  const found = opt.options.find((o) => o.value === opt.currentValue)
  const current = found?.name ?? opt.currentValue
  if (found?.description) return `${opt.name}: ${current} — ${found.description}`
  return opt.name !== current ? `${opt.name}: ${current}` : ''
}

function iconKindForConfig(opt: AgentChatConfigOption): 'model' | 'thought' | 'mode' | 'other' {
  const key = (opt.category || opt.id).toLowerCase()
  if (key.includes('model')) return 'model'
  if (key.includes('thought') || key.includes('reason')) return 'thought'
  if (key.includes('mode')) return 'mode'
  return 'other'
}

function toggleFullAllow(): void {
  emit('setPolicy', isFullAllow.value ? 'ask' : 'auto_all')
}

const inputLocked = computed(() => props.isStreaming || props.isConnecting)
const textareaRef = ref<HTMLTextAreaElement | null>(null)

function focus(): void {
  textareaRef.value?.focus()
}

defineExpose({ focus })

function syncTextareaHeight(): void {
  const el = textareaRef.value
  if (!el) return
  el.style.height = 'auto'
  el.style.height = `${Math.min(140, Math.max(46, el.scrollHeight))}px`
}

watch(
  () => props.draft,
  () => void nextTick(syncTextareaHeight)
)

function onInput(e: Event): void {
  emit('update:draft', (e.target as HTMLTextAreaElement).value)
  syncTextareaHeight()
}

function onKeyDown(e: KeyboardEvent): void {
  const firstCmd = matchedCommands.value[0]
  if (e.key === 'Tab' && firstCmd) {
    e.preventDefault()
    emit('update:draft', `/${firstCmd.name} `)
    return
  }
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault()
    if (props.canSend && !inputLocked.value) emit('send')
  }
}
</script>

<template>
  <footer class="composer">
    <AgentAttachmentList
      :items="attachments"
      removable
      @remove="(id) => emit('removeAttachment', id)"
    />

    <AgentSlashCommandMenu
      :commands="matchedCommands"
      @select="(name) => emit('update:draft', `/${name} `)"
    />

    <div
      class="composer__box"
      :class="{ 'is-streaming': isStreaming, 'is-connecting': isConnecting }"
    >
      <textarea
        ref="textareaRef"
        class="composer__input"
        rows="2"
        :value="draft"
        :disabled="isStreaming"
        :placeholder="
          isConnecting
            ? t('studioEditor.agentChat.connectingPlaceholder')
            : (placeholder ?? t('studioEditor.agentChat.placeholder'))
        "
        @input="onInput"
        @keydown="onKeyDown"
      />

      <div class="composer__bar">
        <div class="composer__controls">
          <AgentMentionPopover
            :adapter="adapter"
            :disabled="inputLocked"
            @attach="(item) => emit('attach', item)"
            @start-region-capture="adapter.startRegionCapture?.()"
          />

          <NTooltip v-if="hasNativeMode" placement="top">
            <template #trigger>
              <NButton
                size="tiny"
                :type="isFullAllow ? 'warning' : 'default'"
                :secondary="isFullAllow"
                :quaternary="!isFullAllow"
                :disabled="inputLocked"
                :aria-pressed="isFullAllow"
                @click="toggleFullAllow"
              >
                <template #icon>
                  <ShieldAlert v-if="isFullAllow" :size="12" />
                  <Shield v-else :size="12" />
                </template>
                {{ t('studioEditor.agentChat.fullAllowShort') }}
              </NButton>
            </template>
            {{ t('studioEditor.agentChat.fullAllowTip') }}
          </NTooltip>

          <NTooltip v-else placement="top">
            <template #trigger>
              <span class="ctrl-wrap">
                <NDropdown
                  trigger="click"
                  size="small"
                  :options="policyOptions"
                  :disabled="inputLocked"
                  @select="(k) => emit('setPolicy', String(k) as AgentChatPermissionPolicy)"
                >
                  <NButton
                    size="tiny"
                    :type="policyBtnType"
                    :secondary="permissionPolicy !== 'ask'"
                    :quaternary="permissionPolicy === 'ask'"
                    :disabled="inputLocked"
                  >
                    <template #icon>
                      <ShieldAlert v-if="permissionPolicy === 'auto_all'" :size="12" />
                      <ShieldCheck v-else-if="permissionPolicy === 'auto_safe'" :size="12" />
                      <Shield v-else :size="12" />
                    </template>
                    <span class="ctrl-label">{{ policyShortLabel }}</span>
                    <ChevronDown :size="11" class="ctrl-chev" />
                  </NButton>
                </NDropdown>
              </span>
            </template>
            {{ t('studioEditor.agentChat.policy.tip') }}
          </NTooltip>

          <NTooltip
            v-for="opt in configOptions"
            :key="opt.id"
            placement="top"
            :disabled="!tooltipForConfig(opt)"
          >
            <template #trigger>
              <span class="ctrl-wrap">
                <NDropdown
                  trigger="click"
                  size="small"
                  :options="dropdownForConfig(opt)"
                  :disabled="inputLocked"
                  @select="(k) => emit('setConfig', opt.id, String(k))"
                >
                  <NButton size="tiny" quaternary :disabled="inputLocked">
                    <template #icon>
                      <Cpu v-if="iconKindForConfig(opt) === 'model'" :size="12" />
                      <Brain v-else-if="iconKindForConfig(opt) === 'thought'" :size="12" />
                      <SlidersHorizontal v-else-if="iconKindForConfig(opt) === 'mode'" :size="12" />
                      <Layers v-else :size="12" />
                    </template>
                    <span class="ctrl-label">{{ currentOptionLabel(opt) }}</span>
                    <ChevronDown :size="11" class="ctrl-chev" />
                  </NButton>
                </NDropdown>
              </span>
            </template>
            {{ tooltipForConfig(opt) }}
          </NTooltip>
        </div>

        <div class="composer__right">
          <NTooltip placement="top">
            <template #trigger>
              <NButton
                size="tiny"
                :type="includeContext ? 'primary' : 'default'"
                :secondary="includeContext"
                :quaternary="!includeContext"
                :disabled="inputLocked"
                :aria-pressed="includeContext"
                @click="emit('update:includeContext', !includeContext)"
              >
                <template #icon><Layers :size="12" /></template>
                {{ t('studioEditor.agentChat.attachContext') }}
              </NButton>
            </template>
            {{ t('studioEditor.agentChat.attachContextTip') }}
          </NTooltip>

          <NTooltip v-if="isStreaming" placement="top">
            <template #trigger>
              <NButton
                size="tiny"
                type="warning"
                secondary
                :aria-label="t('studioEditor.agentChat.stop')"
                @click="emit('cancel')"
              >
                <template #icon><Square :size="12" /></template>
              </NButton>
            </template>
            {{ t('studioEditor.agentChat.stop') }}
          </NTooltip>
          <NTooltip v-else placement="top">
            <template #trigger>
              <NButton
                size="tiny"
                type="primary"
                :loading="isConnecting"
                :disabled="!canSend || isConnecting"
                :aria-label="
                  isConnecting
                    ? t('studioEditor.agentChat.connectingTip')
                    : t('studioEditor.agentChat.send')
                "
                @click="emit('send')"
              >
                <template #icon><Send :size="12" /></template>
              </NButton>
            </template>
            {{
              isConnecting
                ? t('studioEditor.agentChat.connectingTip')
                : t('studioEditor.agentChat.send')
            }}
          </NTooltip>
        </div>
      </div>
    </div>
  </footer>
</template>

<style scoped>
.composer {
  position: relative;
  padding: var(--nw-sp-2) var(--nw-sp-3) var(--nw-sp-3);
  border-top: 1px solid var(--nw-border);
  background: var(--nw-bg-panel);
  display: grid;
  gap: 8px;
  flex-shrink: 0;
}

.composer__box {
  display: grid;
  gap: 6px;
  padding: 8px 10px 6px;
  border: 1px solid var(--nw-border-strong);
  border-radius: var(--nw-radius-md);
  background: var(--nw-bg-raised);
  transition:
    border-color var(--nw-dur-fast) var(--nw-ease),
    opacity var(--nw-dur-fast) var(--nw-ease);
}

.composer__box:focus-within {
  border-color: var(--nw-primary);
}

.composer__box.is-connecting {
  opacity: 0.78;
}

.composer__input {
  width: 100%;
  min-height: 46px;
  max-height: 140px;
  resize: none;
  border: none;
  outline: none;
  background: transparent;
  color: var(--nw-text);
  font-family: inherit;
  font-size: var(--nw-fs-sm);
  line-height: 1.5;
  overflow-y: auto;
}

.composer__input::placeholder {
  color: var(--nw-text-3);
}

.composer__bar {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 6px;
  padding-top: 5px;
  border-top: 1px solid var(--nw-border);
}

.composer__controls {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 2px;
}

.composer__controls :deep(.n-button) {
  padding: 0 6px;
}

.composer__right {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  gap: 4px;
}

.ctrl-wrap {
  display: inline-flex;
}

.ctrl-label {
  display: inline-block;
  max-width: 132px;
  line-height: 1.4;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ctrl-chev {
  margin-left: 2px;
  opacity: 0.65;
  flex: none;
}
</style>
