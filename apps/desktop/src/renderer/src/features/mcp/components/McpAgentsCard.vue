<script setup lang="ts">
/** Agent 与 CLI 接入：按“本机 CLI 工具”与“IDE/桌面端宿主”分栏展示卡片网格，支持筛选与一键配置。 */
import { computed, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { NTag } from 'naive-ui'
import type { McpAgentStatus, McpAgentView } from '../../../../../shared/dto/mcp'
import AsyncReveal from '../../../components/base/AsyncReveal.vue'
import CollapsibleCard from '../../../components/base/CollapsibleCard.vue'
import FilterChip from '../../../components/base/FilterChip.vue'
import { useMcpAgents } from '../composables/use-mcp'
import McpAgentCard from './McpAgentCard.vue'

type AgentFilter = 'all' | 'cli' | 'mcp'

const { t } = useI18n()
/** revision 变化（端口或令牌变了）时重新读取各 Agent 的状态。 */
const props = defineProps<{ revision: number }>()
const mcp = useMcpAgents()
const open = ref(true)
const filter = ref<AgentFilter>('all')
const detectedOnly = ref(false)

watch(() => props.revision, mcp.load)
onMounted(mcp.load)

function sortAgents(list: readonly McpAgentView[]): McpAgentView[] {
  const rank = (a: McpAgentView): number => {
    if (a.cli?.isDefault) return 0
    if (a.cli?.marked) return 1
    if (a.status === 'outdated') return 2
    if (a.status === 'installed') return 3
    if (a.detected) return 4
    return 5
  }
  return [...list].sort((a, b) => rank(a) - rank(b))
}

const summary = computed(() => {
  const list = mcp.agents.value ?? []
  const count = (status: McpAgentStatus) => list.filter((a) => a.status === status).length
  const cliCount = list.filter((a) => a.cli !== null).length
  return {
    installed: count('installed'),
    markedCli: list.filter((a) => a.cli?.marked).length,
    outdated: count('outdated'),
    detected: list.filter((a) => a.detected).length,
    cliCount,
    mcpOnlyCount: list.length - cliCount,
    total: list.length
  }
})

const cliAgents = computed(() => {
  const list = (mcp.agents.value ?? []).filter(
    (a) => a.cli !== null && (!detectedOnly.value || a.detected)
  )
  return sortAgents(list)
})

const hostAgents = computed(() => {
  const list = (mcp.agents.value ?? []).filter(
    (a) => a.cli === null && (!detectedOnly.value || a.detected)
  )
  return sortAgents(list)
})

const showCliSection = computed(() => filter.value === 'all' || filter.value === 'cli')
const showHostSection = computed(() => filter.value === 'all' || filter.value === 'mcp')
const isEmptyFiltered = computed(
  () =>
    (!showCliSection.value || cliAgents.value.length === 0) &&
    (!showHostSection.value || hostAgents.value.length === 0)
)

function toggleCliMark(agent: McpAgentView): void {
  const next = !agent.cli?.marked
  void mcp.setCli(
    agent,
    { marked: next },
    t(next ? 'mcp.agents.cliMarkedToast' : 'mcp.agents.cliUnmarkedToast', { name: agent.name })
  )
}

function setDefaultCli(agent: McpAgentView): void {
  void mcp.setCli(agent, { isDefault: true }, t('mcp.agents.cliDefaultToast', { name: agent.name }))
}

function saveCustomPath(agent: McpAgentView, customPath: string | null): void {
  void mcp.setCli(
    agent,
    { customPath },
    t(customPath ? 'mcp.agents.cliPathSaved' : 'mcp.agents.cliPathCleared', { name: agent.name })
  )
}
</script>

<template>
  <CollapsibleCard v-model:open="open" :title="t('mcp.agents.title')" :help="t('mcp.agents.help')">
    <template #summary>
      <template v-if="mcp.agents.value">
        <span>{{ t('mcp.agents.summary', summary) }}</span>
        <NTag v-if="summary.markedCli" size="tiny" :bordered="false" type="success">
          {{ t('mcp.agents.markedCliCount', { n: summary.markedCli }) }}
        </NTag>
        <NTag v-if="summary.outdated" size="tiny" :bordered="false" type="warning">
          {{ t('mcp.agents.outdatedCount', { n: summary.outdated }) }}
        </NTag>
      </template>
    </template>

    <AsyncReveal :ready="mcp.agents.value !== null">
      <div class="agents-body">
        <div class="toolbar">
          <div class="toolbar__group">
            <FilterChip
              :label="t('mcp.agents.filters.all')"
              :count="summary.total"
              :active="filter === 'all'"
              @select="filter = 'all'"
            />
            <FilterChip
              :label="t('mcp.agents.filters.cli')"
              :count="summary.cliCount"
              :active="filter === 'cli'"
              @select="filter = 'cli'"
            />
            <FilterChip
              :label="t('mcp.agents.filters.mcp')"
              :count="summary.mcpOnlyCount"
              :active="filter === 'mcp'"
              @select="filter = 'mcp'"
            />
          </div>
          <FilterChip
            :label="t('mcp.agents.filters.detectedOnly')"
            :count="summary.detected"
            :active="detectedOnly"
            @select="detectedOnly = !detectedOnly"
          />
        </div>

        <p v-if="isEmptyFiltered" class="empty-hint">{{ t('mcp.agents.emptyFiltered') }}</p>

        <section v-if="showCliSection && cliAgents.length > 0" class="group">
          <header v-if="filter === 'all'" class="group__head">
            <span class="group__title">{{ t('mcp.agents.sections.cliTitle') }}</span>
            <span class="group__desc">{{ t('mcp.agents.sections.cliDesc') }}</span>
          </header>
          <div v-nw-reflow class="grid grid--cli">
            <McpAgentCard
              v-for="(a, i) in cliAgents"
              :key="a.id"
              class="nw-rise"
              :style="{ '--i': i }"
              :agent="a"
              :busy="mcp.working.value === a.id"
              :disabled="mcp.working.value !== null"
              @install="mcp.install(a)"
              @install-and-mark="mcp.installAndMark(a)"
              @remove="mcp.remove(a)"
              @toggle-mark="toggleCliMark(a)"
              @set-default="setDefaultCli(a)"
              @probe-cli="mcp.probeCli(a)"
              @save-custom-path="(p) => saveCustomPath(a, p)"
            />
          </div>
        </section>

        <section v-if="showHostSection && hostAgents.length > 0" class="group">
          <header v-if="filter === 'all'" class="group__head">
            <span class="group__title">{{ t('mcp.agents.sections.mcpTitle') }}</span>
            <span class="group__desc">{{ t('mcp.agents.sections.mcpDesc') }}</span>
          </header>
          <div v-nw-reflow class="grid grid--host">
            <McpAgentCard
              v-for="(a, i) in hostAgents"
              :key="a.id"
              class="nw-rise"
              :style="{ '--i': i }"
              :agent="a"
              :busy="mcp.working.value === a.id"
              :disabled="mcp.working.value !== null"
              @install="mcp.install(a)"
              @install-and-mark="mcp.installAndMark(a)"
              @remove="mcp.remove(a)"
              @toggle-mark="toggleCliMark(a)"
              @set-default="setDefaultCli(a)"
              @probe-cli="mcp.probeCli(a)"
              @save-custom-path="(p) => saveCustomPath(a, p)"
            />
          </div>
        </section>
      </div>
    </AsyncReveal>
  </CollapsibleCard>
</template>

<style scoped>
.agents-body {
  display: grid;
  gap: var(--nw-sp-4);
}

.toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--nw-sp-2);
}

.toolbar__group {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--nw-sp-2);
}

.group {
  display: grid;
  gap: var(--nw-sp-2);
}

.group__head {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: var(--nw-sp-2);
}

.group__title {
  font-size: var(--nw-fs-sm);
  font-weight: 600;
  color: var(--nw-text);
}

.group__desc {
  font-size: var(--nw-fs-xs);
  color: var(--nw-text-3);
}

.grid {
  display: grid;
  gap: var(--nw-sp-3);
}

.grid--cli {
  grid-template-columns: repeat(auto-fill, minmax(300px, 1fr));
}

.grid--host {
  grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
}

.empty-hint {
  margin: var(--nw-sp-2) 0;
  font-size: var(--nw-fs-sm);
  color: var(--nw-text-3);
}
</style>
