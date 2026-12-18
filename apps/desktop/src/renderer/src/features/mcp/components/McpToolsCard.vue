<script setup lang="ts">
/** 工具与权限：按分组列出全部工具，每个工具一行三段开关；分组标题上的开关一次设置整组（不支持的工具跳过）。 */
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { ChevronRight } from 'lucide-vue-next'
import { NAlert, NButton, NCard, NSwitch, NTag } from 'naive-ui'
import {
  MCP_TOOL_GROUPS,
  type McpPermission,
  type McpRisk,
  type McpToolGroup,
  type McpToolView
} from '../../../../../shared/dto/mcp'
import AsyncReveal from '../../../components/base/AsyncReveal.vue'
import CardTitle from '../../../components/base/CardTitle.vue'
import SearchInput from '../../../components/base/SearchInput.vue'
import { pluginsApi } from '../../../domains/plugins'
import { collapseTransition } from '../../../lib/collapse-transition'
import { usePluginsStore } from '../../../stores/plugins.store'
import { useMcpTools } from '../composables/use-mcp'
import { buildMcpToolGroups, collectPluginToolMeta } from './mcp-tools-groups'
import McpUnrestrictedDialog from './McpUnrestrictedDialog.vue'
import PermissionSwitch from './PermissionSwitch.vue'

const props = defineProps<{ unrestricted: boolean; busy: boolean }>()
const emit = defineEmits<{ toggleUnrestricted: [value: boolean] }>()

const { t, te } = useI18n()
const searchHints = computed(() => [
  t('mcp.tools.searchHints.name'),
  t('mcp.tools.searchHints.desc'),
  t('mcp.tools.searchHints.group')
])
const mcp = useMcpTools()
const pluginsStore = usePluginsStore()
pluginsStore.start()
const showConfirm = ref(false)
const searchQuery = ref('')

const pluginToolMetaByName = computed(() =>
  collectPluginToolMeta(pluginsStore.enabledPlugins, pluginsStore.detailsById)
)

function toolTitle(tool: McpToolView): string {
  const key = `mcp.toolNames.${tool.name}.title`
  if (te(key)) return t(key)
  return pluginToolMetaByName.value.get(tool.name)?.title || tool.name
}

function toolDesc(tool: McpToolView): string {
  const key = `mcp.toolNames.${tool.name}.desc`
  if (te(key)) return t(key)
  return pluginToolMetaByName.value.get(tool.name)?.description || ''
}

function pluginSourceLabel(tool: McpToolView): string {
  const meta = pluginToolMetaByName.value.get(tool.name)
  return meta
    ? t('mcp.pluginsGroup.sourceBadge', { name: meta.pluginName })
    : t('mcp.pluginsGroup.genericBadge')
}
/** 收起的分组；默认全部收起，分组标题行已经显示数量与整组开关。 */
const collapsed = reactive(new Set<McpToolGroup>(MCP_TOOL_GROUPS))

const RISK_TONES: Record<McpRisk, 'default' | 'info' | 'warning' | 'error'> = {
  read: 'default',
  local: 'info',
  write: 'warning',
  platform: 'error'
}

function onSwitchUnrestricted(next: boolean): void {
  if (next) showConfirm.value = true
  else emit('toggleUnrestricted', false)
}

function confirmUnrestricted(): void {
  showConfirm.value = false
  emit('toggleUnrestricted', true)
}

watch(
  () => props.unrestricted,
  () => void mcp.load()
)

const isSearching = computed(() => searchQuery.value.trim().length > 0)

const groups = computed(() =>
  buildMcpToolGroups({
    allTools: mcp.tools.value ?? [],
    query: searchQuery.value,
    groupLabel: (group) => t(`mcp.groups.${group}`),
    toolTitle,
    toolDesc,
    pluginMeta: pluginToolMetaByName.value
  })
)

function isExpanded(group: McpToolGroup): boolean {
  return isSearching.value || !collapsed.has(group)
}

function setGroup(tools: readonly McpToolView[], permission: McpPermission): void {
  const names = tools.filter((tool) => tool.choices.includes(permission)).map((tool) => tool.name)
  if (names.length) void mcp.setPermission(names, permission)
}

function toggle(group: McpToolGroup): void {
  if (collapsed.has(group)) collapsed.delete(group)
  else collapsed.add(group)
}

const unsubPlugins = pluginsApi.onChanged(() => void mcp.load())
onBeforeUnmount(unsubPlugins)
onMounted(mcp.load)
</script>

<template>
  <NCard>
    <template #header>
      <CardTitle :title="t('mcp.tools.title')" :help="t('mcp.tools.help')" />
    </template>
    <template #header-extra>
      <NButton size="small" quaternary :disabled="!mcp.tools.value" @click="mcp.reset">
        {{ t('mcp.tools.reset') }}
      </NButton>
    </template>
    <AsyncReveal :ready="mcp.tools.value !== null">
      <div class="body">
        <div class="unrestricted" :class="{ 'is-active': props.unrestricted }">
          <div class="unrestricted__text">
            <div class="unrestricted__title">
              <span>{{ t('mcp.unrestricted.title') }}</span>
              <NTag v-if="props.unrestricted" size="tiny" :bordered="false" type="error">
                {{ t('mcp.unrestricted.activeTag') }}
              </NTag>
            </div>
            <div class="unrestricted__desc">{{ t('mcp.unrestricted.desc') }}</div>
          </div>
          <NSwitch
            :value="props.unrestricted"
            :disabled="props.busy"
            @update:value="onSwitchUnrestricted"
          />
        </div>
        <NAlert v-if="props.unrestricted" type="warning" :bordered="false">
          {{ t('mcp.unrestricted.banner') }}
        </NAlert>
        <SearchInput
          v-model:value="searchQuery"
          size="small"
          :placeholder="t('mcp.tools.searchPlaceholder')"
          :placeholders="searchHints"
        />
        <div v-if="groups.length === 0 && isSearching" class="empty-search">
          {{ t('mcp.tools.searchEmpty') }}
        </div>
        <div class="groups">
          <section
            v-for="g in groups"
            :key="g.group"
            class="group"
            :class="{ 'is-open': isExpanded(g.group) }"
          >
            <header class="group__head">
              <button
                type="button"
                class="group__toggle"
                :aria-expanded="isExpanded(g.group)"
                :aria-label="t(isExpanded(g.group) ? 'mcp.tools.collapse' : 'mcp.tools.expand')"
                @click="toggle(g.group)"
              >
                <ChevronRight
                  :size="16"
                  class="group__chevron"
                  :class="{ 'is-open': isExpanded(g.group) }"
                />
                <span class="group__name">{{ t(`mcp.groups.${g.group}`) }}</span>
                <span class="group__summary">{{ t('mcp.tools.summary', g.counts) }}</span>
              </button>
              <PermissionSwitch
                :value="g.value"
                :choices="['allow', 'ask', 'deny']"
                :disabled="g.tools.length === 0"
                @change="(p) => setGroup(g.tools, p)"
              />
            </header>
            <Transition name="nw-collapse" v-bind="collapseTransition">
              <div v-if="isExpanded(g.group)" class="group__body">
                <NAlert
                  v-if="g.group === 'plugins'"
                  type="info"
                  :bordered="false"
                  class="plugins-note"
                >
                  {{ t('mcp.pluginsGroup.defaultDenyNote') }}
                </NAlert>
                <div v-if="g.group === 'plugins' && g.tools.length === 0" class="empty-search">
                  {{ t('mcp.pluginsGroup.empty') }}
                </div>
                <ul v-if="g.tools.length > 0" class="tools">
                  <li
                    v-for="(tool, i) in g.tools"
                    :key="tool.name"
                    class="tool nw-rise"
                    :style="{ '--i': i }"
                  >
                    <div class="tool__text">
                      <div class="tool__title">
                        <span>{{ toolTitle(tool) }}</span>
                        <NTag size="tiny" :bordered="false" :type="RISK_TONES[tool.risk]">
                          {{ t(`mcp.risks.${tool.risk}`) }}
                        </NTag>
                        <NTag
                          v-if="tool.group === 'plugins'"
                          size="tiny"
                          :bordered="false"
                          type="info"
                        >
                          {{ pluginSourceLabel(tool) }}
                        </NTag>
                      </div>
                      <div class="tool__meta">
                        <code class="tool__name">{{ tool.name }}</code>
                        <span v-if="toolDesc(tool)">{{ toolDesc(tool) }}</span>
                      </div>
                    </div>
                    <PermissionSwitch
                      :value="tool.permission"
                      :choices="tool.choices"
                      :locked-hint="t('mcp.tools.allowLocked')"
                      @change="(p) => mcp.setPermission([tool.name], p)"
                    />
                  </li>
                </ul>
              </div>
            </Transition>
          </section>
        </div>
      </div>
    </AsyncReveal>
    <McpUnrestrictedDialog
      :show="showConfirm"
      :busy="props.busy"
      @close="showConfirm = false"
      @confirm="confirmUnrestricted"
    />
  </NCard>
</template>

<style scoped>
.body {
  display: grid;
  gap: var(--nw-sp-3);
}

.unrestricted {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--nw-sp-3);
  padding: var(--nw-sp-3) var(--nw-sp-4);
  border: 1px solid var(--nw-border);
  border-radius: var(--nw-radius-md);
  background: color-mix(in srgb, var(--nw-bg-strong) 24%, var(--nw-bg-raised));
}

.unrestricted.is-active {
  border-color: color-mix(in srgb, var(--nw-error) 55%, var(--nw-border));
}

.unrestricted__text {
  display: grid;
  gap: 2px;
  min-width: 0;
}

.unrestricted__title {
  display: flex;
  align-items: center;
  gap: var(--nw-sp-2);
  font-weight: 600;
}

.unrestricted__desc {
  color: var(--nw-text-3);
  font-size: var(--nw-fs-xs);
}

.groups {
  display: grid;
  gap: 10px;
}

.empty-search {
  padding: var(--nw-sp-3);
  text-align: center;
  color: var(--nw-text-3);
  font-size: var(--nw-fs-xs);
}

.group {
  border: 1px solid var(--nw-border);
  border-radius: var(--nw-radius-md);
  background: color-mix(in srgb, var(--nw-bg-strong) 24%, var(--nw-bg-raised));
  overflow: hidden;
  transition:
    border-color var(--nw-dur) var(--nw-ease),
    background-color var(--nw-dur) var(--nw-ease);
}

.group.is-open {
  border-color: var(--nw-border-strong);
  background: var(--nw-bg-raised);
}

.group__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--nw-sp-3);
  padding: 10px var(--nw-sp-4);
  transition: background-color var(--nw-dur-fast) var(--nw-ease);
}

.group__head:hover {
  background: color-mix(in srgb, var(--nw-bg-strong) 46%, transparent);
}

.group__toggle {
  flex: 1;
  display: flex;
  align-items: center;
  gap: var(--nw-sp-2);
  min-width: 0;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--nw-text);
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.group__chevron {
  flex: none;
  color: var(--nw-text-3);
  transition:
    transform var(--nw-dur) var(--nw-ease),
    color var(--nw-dur-fast) var(--nw-ease);
}

.group__chevron.is-open {
  transform: rotate(90deg);
  color: var(--nw-text);
}

.group__name {
  font-weight: 600;
}

.group__summary {
  overflow: hidden;
  color: var(--nw-text-3);
  font-size: var(--nw-fs-xs);
  white-space: nowrap;
  text-overflow: ellipsis;
}

.group__body {
  display: grid;
  border-top: 1px solid var(--nw-border);
}

.plugins-note {
  margin: var(--nw-sp-3) var(--nw-sp-4) 0;
}

.tools {
  display: grid;
  margin: 0;
  padding: var(--nw-sp-1) var(--nw-sp-4) var(--nw-sp-3);
  list-style: none;
}

.tool {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--nw-sp-3);
  padding: 10px 0 10px var(--nw-sp-6);
  border-top: 1px solid var(--nw-border);
}

.tool:first-child {
  border-top: 0;
}

.tool__text {
  display: grid;
  gap: 2px;
  min-width: 0;
}

.tool__title {
  display: flex;
  align-items: center;
  gap: var(--nw-sp-2);
}

.tool__meta {
  display: flex;
  gap: var(--nw-sp-2);
  overflow: hidden;
  color: var(--nw-text-3);
  font-size: var(--nw-fs-xs);
  white-space: nowrap;
  text-overflow: ellipsis;
}

.tool__name {
  flex: none;
  font-family: var(--nw-mono);
  color: var(--nw-text-2);
}
</style>
