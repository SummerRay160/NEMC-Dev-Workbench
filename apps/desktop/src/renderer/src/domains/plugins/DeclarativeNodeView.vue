<script setup lang="ts">
/** Declarative UI 节点递归渲染器：将受控节点树映射为已登记的宿主 UI 组件。 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import {
  NAlert,
  NButton,
  NCard,
  NDataTable,
  NDivider,
  NProgress,
  NTabPane,
  NTabs,
  NTag,
  type DataTableColumns
} from 'naive-ui'
import type {
  DeclarativeButtonNode,
  DeclarativeGap,
  DeclarativeNode,
  DeclarativeScalar,
  DeclarativeTableNode,
  DeclarativeTone
} from '@workbench/plugin-contract'
import EmptyState from '../../components/base/EmptyState.vue'
import InfoRow from '../../components/base/InfoRow.vue'
import InfoRows from '../../components/base/InfoRows.vue'
import LogTail from '../../components/base/LogTail.vue'
import StatCard from '../../components/base/StatCard.vue'
import { tableScrollX } from '../../components/base/table-width'
import MediaPreview from '../../components/domain/MediaPreview.vue'
import DeclarativeFormNode from './DeclarativeFormNode.vue'
import DeclarativeProjectBridge from './DeclarativeProjectBridge.vue'

defineOptions({ name: 'DeclarativeNodeView' })

const props = defineProps<{
  node: DeclarativeNode
  pluginId?: string
  viewId?: string
  busy?: boolean
}>()

const emit = defineEmits<{
  action: [action: string, payload?: unknown]
}>()

const { t } = useI18n()

function gapClass(gap?: DeclarativeGap): string {
  return `gap-${gap ?? 'md'}`
}

function tagType(tone?: DeclarativeTone): 'default' | 'info' | 'success' | 'warning' | 'error' {
  return tone ?? 'default'
}

function buttonType(
  variant?: DeclarativeButtonNode['variant']
): 'default' | 'primary' | 'warning' | 'error' {
  if (variant === 'danger') return 'error'
  return variant ?? 'default'
}

function tableColumns(node: DeclarativeTableNode): DataTableColumns<Record<string, unknown>> {
  return node.columns.map((col) => ({
    key: col.key,
    title: col.title,
    width: col.width,
    ellipsis: { tooltip: true },
    render: (row: Record<string, unknown>) => {
      const value = row[col.key]
      if (value === null || value === undefined) return '—'
      return String(value)
    }
  }))
}

const tableWidth = computed(() =>
  props.node.type === 'table' ? tableScrollX(tableColumns(props.node)) : 0
)

function isStatRow(node: DeclarativeNode): boolean {
  return (
    node.type === 'row' &&
    node.children.length > 0 &&
    node.children.every((child) => child.type === 'stat')
  )
}

function tableRows(
  rows: readonly Readonly<Record<string, DeclarativeScalar>>[]
): Record<string, DeclarativeScalar>[] {
  return rows.map((row, idx) => ({ __key: idx, ...row }))
}
</script>

<template>
  <div v-if="node.type === 'column'" class="decl-col" :class="gapClass(node.gap)">
    <DeclarativeNodeView
      v-for="(child, i) in node.children"
      :key="child.id ?? i"
      :node="child"
      :plugin-id="pluginId"
      :view-id="viewId"
      :busy="busy"
      @action="(a, p) => emit('action', a, p)"
    />
  </div>

  <div
    v-else-if="node.type === 'row'"
    :class="
      isStatRow(node)
        ? ['decl-stat-grid', gapClass(node.gap)]
        : [
            'decl-row',
            gapClass(node.gap),
            `align-${node.align ?? 'center'}`,
            { 'is-wrap': node.wrap }
          ]
    "
  >
    <DeclarativeNodeView
      v-for="(child, i) in node.children"
      :key="child.id ?? i"
      :node="child"
      :plugin-id="pluginId"
      :view-id="viewId"
      :busy="busy"
      @action="(a, p) => emit('action', a, p)"
    />
  </div>

  <NCard v-else-if="node.type === 'card'" size="small" :title="node.title">
    <template v-if="node.subtitle" #header-extra>
      <span class="decl-card__sub">{{ node.subtitle }}</span>
    </template>
    <div class="decl-col gap-md">
      <DeclarativeNodeView
        v-for="(child, i) in node.children"
        :key="child.id ?? i"
        :node="child"
        :plugin-id="pluginId"
        :view-id="viewId"
        :busy="busy"
        @action="(a, p) => emit('action', a, p)"
      />
    </div>
  </NCard>

  <NAlert v-else-if="node.type === 'alert'" :type="node.variant" :title="node.title">
    {{ node.message }}
  </NAlert>

  <StatCard
    v-else-if="node.type === 'stat'"
    class="decl-stat"
    :label="node.label"
    :value="String(node.value)"
    :hint="node.hint"
    :tone="node.tone === 'default' ? undefined : node.tone"
  />

  <InfoRows v-else-if="node.type === 'infoRows'">
    <template v-for="(item, idx) in node.items" :key="idx">
      <InfoRow v-if="item.mono" :label="item.label" :path="item.value" />
      <InfoRow v-else :label="item.label">{{ item.value }}</InfoRow>
    </template>
  </InfoRows>

  <div v-else-if="node.type === 'progress'" class="decl-progress">
    <div v-if="node.label || node.detail" class="decl-progress__head">
      <span v-if="node.label">{{ node.label }}</span>
      <span v-if="node.detail" class="decl-progress__detail">{{ node.detail }}</span>
    </div>
    <NProgress
      type="line"
      :percentage="Math.max(0, Math.min(100, Math.round(node.percent)))"
      :status="node.status === 'default' ? 'default' : node.status"
    />
  </div>

  <NDataTable
    v-else-if="node.type === 'table'"
    size="small"
    :columns="tableColumns(node)"
    :data="tableRows(node.rows)"
    :row-key="(row: Record<string, unknown>) => String(row.__key)"
    :scroll-x="tableWidth"
    :pagination="node.rows.length > 10 ? { pageSize: 10 } : false"
  />

  <DeclarativeFormNode
    v-else-if="node.type === 'form'"
    :node="node"
    :busy="busy"
    @action="(a, p) => emit('action', a, p)"
  />

  <NButton
    v-else-if="node.type === 'button'"
    :type="buttonType(node.variant)"
    :disabled="node.disabled || busy"
    @click="emit('action', node.action, node.payload)"
  >
    {{ node.label }}
  </NButton>

  <LogTail
    v-else-if="node.type === 'logTail'"
    :title="node.title || t('plugins.logTail.title')"
    :lines="node.lines"
    :max-lines="node.maxLines"
    :allow-clear="false"
  />

  <MediaPreview
    v-else-if="node.type === 'mediaPreview'"
    :title="node.title"
    :media-type="node.mediaType"
    :artifact-url="node.artifactUrl"
    :aspect-ratio="node.aspectRatio"
  />

  <NTabs
    v-else-if="node.type === 'tabs'"
    type="line"
    :default-value="node.defaultTab || node.items[0]?.key"
  >
    <NTabPane v-for="tab in node.items" :key="tab.key" :name="tab.key" :tab="tab.label">
      <div class="decl-col gap-md">
        <DeclarativeNodeView
          v-for="(child, i) in tab.children"
          :key="child.id ?? i"
          :node="child"
          :plugin-id="pluginId"
          :view-id="viewId"
          :busy="busy"
          @action="(a, p) => emit('action', a, p)"
        />
      </div>
    </NTabPane>
  </NTabs>

  <NDivider v-else-if="node.type === 'divider'">{{ node.label }}</NDivider>

  <NTag v-else-if="node.type === 'badge'" size="small" :bordered="false" :type="tagType(node.tone)">
    {{ node.label }}
  </NTag>

  <EmptyState
    v-else-if="node.type === 'empty'"
    :title="node.title"
    :description="node.description"
  />

  <DeclarativeProjectBridge
    v-else-if="
      (node.type === 'projectPicker' || node.type === 'projectCard' || node.type === 'assetGrid') &&
      pluginId &&
      viewId
    "
    :node="node"
    :plugin-id="pluginId"
    :view-id="viewId"
    :busy="busy"
    @action="(a, p) => emit('action', a, p)"
  />
</template>

<style scoped>
.decl-col {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
}

.decl-stat-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(175px, 1fr));
  min-width: 0;
}

.decl-stat {
  min-width: 0;
}

.decl-stat :deep(.stat__label) {
  font-size: var(--nw-fs-xs);
  white-space: nowrap;
}

.decl-stat :deep(.stat__label span:last-child) {
  overflow: hidden;
  text-overflow: ellipsis;
}

.decl-stat :deep(.stat__value) {
  font-size: clamp(16px, 1.8vw, 22px);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.decl-row {
  display: flex;
  flex-wrap: nowrap;
  min-width: 0;
}

.decl-row.is-wrap {
  flex-wrap: wrap;
}

.decl-row.align-start {
  align-items: flex-start;
}

.decl-row.align-center {
  align-items: center;
}

.decl-row.align-end {
  align-items: flex-end;
}

.decl-row.align-stretch {
  align-items: stretch;
}

.gap-sm {
  gap: var(--nw-sp-2);
}

.gap-md {
  gap: var(--nw-sp-3);
}

.gap-lg {
  gap: var(--nw-sp-4);
}

.decl-card__sub {
  font-size: var(--nw-fs-xs);
  color: var(--nw-text-3);
}

.decl-progress {
  display: grid;
  gap: var(--nw-sp-1);
}

.decl-progress__head {
  display: flex;
  justify-content: space-between;
  gap: var(--nw-sp-2);
  font-size: var(--nw-fs-xs);
  color: var(--nw-text-2);
}

.decl-progress__detail {
  color: var(--nw-text-3);
}
</style>
