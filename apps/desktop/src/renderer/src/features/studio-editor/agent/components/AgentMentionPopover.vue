<script setup lang="ts">
/** Agent 对话框结构化引用菜单：支持全画布截屏、框选区域、选中节点、控件树检索、诊断条目与项目文件。 */
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { AlertTriangle, Box, Camera, Crop, Crosshair, FileCode2, Plus } from 'lucide-vue-next'
import { NButton, NInput, NPopover, NTab, NTabs } from 'naive-ui'
import type { EditorAgentAdapter, EditorAgentAttachment } from '../adapter'

const props = defineProps<{
  readonly adapter: EditorAgentAdapter
  readonly disabled?: boolean
}>()

const emit = defineEmits<{
  attach: [item: EditorAgentAttachment]
  startRegionCapture: []
}>()

type MenuTab = 'nodes' | 'diagnostics' | 'files'

const { t } = useI18n()
const show = ref(false)
const query = ref('')
const tab = ref<MenuTab>('nodes')

const selectedNode = computed(() => props.adapter.selectedNodeInfo())
const allMentions = computed(() => props.adapter.mentionItems())
const diagnostics = computed(() => props.adapter.diagnostics())

const filteredNodes = computed(() => {
  const q = query.value.trim().toLowerCase()
  return allMentions.value
    .filter((m) => m.kind === 'node')
    .filter(
      (m) => !q || m.label.toLowerCase().includes(q) || (m.detail ?? '').toLowerCase().includes(q)
    )
})

const filteredFiles = computed(() => {
  const q = query.value.trim().toLowerCase()
  return allMentions.value
    .filter((m) => m.kind === 'file')
    .filter(
      (m) => !q || m.label.toLowerCase().includes(q) || (m.detail ?? '').toLowerCase().includes(q)
    )
})

const filteredDiags = computed(() => {
  const q = query.value.trim().toLowerCase()
  return diagnostics.value.filter(
    (d) => !q || d.nodePath.toLowerCase().includes(q) || d.message.toLowerCase().includes(q)
  )
})

function pickAndClose(item: EditorAgentAttachment | null): void {
  if (item) emit('attach', item)
  show.value = false
  query.value = ''
}

function handleCaptureCanvas(): void {
  pickAndClose(props.adapter.captureCanvas?.() ?? null)
}

function handleRegionCapture(): void {
  show.value = false
  query.value = ''
  emit('startRegionCapture')
}

function handleAttachSelected(): void {
  const sel = selectedNode.value
  if (!sel) return
  pickAndClose({
    id: `node:${sel.path}`,
    kind: 'node',
    label: sel.name,
    path: sel.path,
    nodeType: sel.type
  })
}
</script>

<template>
  <NPopover
    v-model:show="show"
    trigger="click"
    placement="top-start"
    :show-arrow="false"
    style="padding: 0"
  >
    <template #trigger>
      <NButton size="small" quaternary :disabled="disabled">
        <template #icon><Plus :size="13" /></template>
        {{ t('studioEditor.agentChat.mention') }}
      </NButton>
    </template>

    <div class="mention-menu">
      <div v-if="adapter.supportsCapture || selectedNode" class="mention-menu__actions">
        <button
          v-if="adapter.supportsCapture"
          type="button"
          class="action-item"
          @click="handleCaptureCanvas"
        >
          <Camera :size="14" class="action-item__ico" />
          <span class="action-item__text">{{ t('studioEditor.agentChat.captureCanvas') }}</span>
        </button>
        <button
          v-if="adapter.supportsCapture"
          type="button"
          class="action-item"
          @click="handleRegionCapture"
        >
          <Crop :size="14" class="action-item__ico" />
          <span class="action-item__text">{{ t('studioEditor.agentChat.captureRegion') }}</span>
          <kbd class="action-item__kbd">{{ 'R' }}</kbd>
        </button>
        <button v-if="selectedNode" type="button" class="action-item" @click="handleAttachSelected">
          <Crosshair :size="14" class="action-item__ico" />
          <span class="action-item__text">
            {{ t('studioEditor.agentChat.attachSelected', { name: selectedNode.name }) }}
          </span>
        </button>
      </div>

      <div class="mention-menu__search">
        <NInput
          v-model:value="query"
          size="small"
          clearable
          :placeholder="t('studioEditor.agentChat.mentionSearch')"
        />
      </div>

      <NTabs type="segment" size="small" :value="tab" @update:value="(v: MenuTab) => (tab = v)">
        <NTab name="nodes">
          {{ `${t('studioEditor.agentChat.tabNodes')} (${filteredNodes.length})` }}
        </NTab>
        <NTab name="diagnostics">
          {{ `${t('studioEditor.agentChat.tabDiags')} (${filteredDiags.length})` }}
        </NTab>
        <NTab name="files">
          {{ `${t('studioEditor.agentChat.tabFiles')} (${filteredFiles.length})` }}
        </NTab>
      </NTabs>

      <div class="mention-menu__list">
        <template v-if="tab === 'nodes'">
          <button
            v-for="item in filteredNodes"
            :key="item.id"
            type="button"
            class="pick-row"
            @click="
              pickAndClose({
                id: item.id,
                kind: 'node',
                label: item.label,
                path: item.insertText.replace(/^@/, ''),
                detail: item.detail
              })
            "
          >
            <Box :size="13" class="pick-row__ico" />
            <span class="pick-row__main">{{ item.label }}</span>
            <span v-if="item.detail" class="pick-row__sub">{{ item.detail }}</span>
          </button>
          <p v-if="filteredNodes.length === 0" class="mention-menu__empty">
            {{ t('studioEditor.agentChat.mentionEmpty') }}
          </p>
        </template>

        <template v-else-if="tab === 'diagnostics'">
          <button
            v-for="(d, idx) in filteredDiags"
            :key="`${d.nodePath}:${idx}`"
            type="button"
            class="pick-row"
            @click="
              pickAndClose({
                id: `diag:${d.nodePath}:${idx}`,
                kind: 'diagnostic',
                label: d.nodePath,
                path: d.nodePath,
                severity: d.severity,
                message: d.message
              })
            "
          >
            <AlertTriangle :size="13" class="pick-row__ico is-warn" />
            <span class="pick-row__main">{{ d.message }}</span>
            <span class="pick-row__sub">{{ d.nodePath }}</span>
          </button>
          <p v-if="filteredDiags.length === 0" class="mention-menu__empty">
            {{ t('studioEditor.agentChat.mentionEmpty') }}
          </p>
        </template>

        <template v-else>
          <button
            v-for="item in filteredFiles"
            :key="item.id"
            type="button"
            class="pick-row"
            @click="
              pickAndClose({
                id: item.id,
                kind: 'file',
                label: item.label,
                relativePath: item.detail ?? item.label
              })
            "
          >
            <FileCode2 :size="13" class="pick-row__ico" />
            <span class="pick-row__main">{{ item.label }}</span>
            <span v-if="item.detail" class="pick-row__sub">{{ item.detail }}</span>
          </button>
          <p v-if="filteredFiles.length === 0" class="mention-menu__empty">
            {{ t('studioEditor.agentChat.mentionEmpty') }}
          </p>
        </template>
      </div>
    </div>
  </NPopover>
</template>

<style scoped>
.mention-menu {
  width: 300px;
  display: grid;
  gap: 6px;
  padding: 8px;
  border: 1px solid var(--nw-border-strong);
  border-radius: var(--nw-radius-md);
  background: var(--nw-bg-overlay);
}

.mention-menu__actions {
  display: grid;
  gap: 2px;
  padding-bottom: 6px;
  border-bottom: 1px solid var(--nw-border);
}

.action-item {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 6px 8px;
  border: none;
  border-radius: var(--nw-radius-sm);
  background: transparent;
  color: var(--nw-text);
  font: inherit;
  font-size: var(--nw-fs-xs);
  text-align: left;
  cursor: pointer;
  transition: background-color var(--nw-dur-fast) var(--nw-ease);
}

.action-item:hover {
  background: var(--nw-bg-strong);
}

.action-item__ico {
  flex: none;
  color: var(--nw-primary-hover);
}

.action-item__text {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.action-item__kbd {
  padding: 1px 5px;
  border: 1px solid var(--nw-border-strong);
  border-radius: 3px;
  background: var(--nw-bg-base);
  font-family: var(--nw-mono);
  font-size: var(--nw-fs-xs);
  color: var(--nw-text-3);
}

.mention-menu__list {
  max-height: 196px;
  overflow-y: auto;
  display: grid;
  gap: 2px;
}

.pick-row {
  display: grid;
  grid-template-columns: 14px minmax(0, 1fr);
  grid-template-rows: auto auto;
  column-gap: 7px;
  align-items: center;
  width: 100%;
  padding: 5px 8px;
  border: none;
  border-radius: var(--nw-radius-sm);
  background: transparent;
  color: var(--nw-text);
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.pick-row:hover {
  background: var(--nw-bg-strong);
}

.pick-row__ico {
  grid-row: 1 / span 2;
  color: var(--nw-text-3);
}

.pick-row__ico.is-warn {
  color: var(--nw-warning);
}

.pick-row__main {
  overflow: hidden;
  font-size: var(--nw-fs-xs);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.pick-row__sub {
  overflow: hidden;
  font-family: var(--nw-mono);
  font-size: var(--nw-fs-xs);
  color: var(--nw-text-3);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mention-menu__empty {
  margin: 12px 0;
  text-align: center;
  font-size: var(--nw-fs-xs);
  color: var(--nw-text-3);
}
</style>
