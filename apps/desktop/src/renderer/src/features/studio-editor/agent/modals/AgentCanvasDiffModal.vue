<script setup lang="ts">
/** 画布前后视觉对比弹窗：支持视觉对比舞台、空快照兜底提示、结构改动清单与草稿/回滚操作。 */
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { Check, RotateCcw, X } from 'lucide-vue-next'
import { NButton } from 'naive-ui'
import AppDialog from '../../../../components/base/AppDialog.vue'
import EmptyState from '../../../../components/base/EmptyState.vue'
import { AgentDiffBlock } from '../components'
import type { EditorAgentCanvasSnapshot, EditorAgentDiffEntry } from '../adapter'
import AgentCanvasDiffVisualStage from './AgentCanvasDiffVisualStage.vue'

const props = defineProps<{
  readonly show: boolean
  readonly before: EditorAgentCanvasSnapshot | null
  readonly after: EditorAgentCanvasSnapshot | null
  readonly diffs: readonly EditorAgentDiffEntry[]
  readonly canRollback: boolean
  readonly draftPending?: boolean
}>()

const emit = defineEmits<{
  close: []
  rollback: []
  applyDraft: []
  discardDraft: []
}>()

const { t } = useI18n()
const maximized = ref(false)

const beforeLabel = computed(() =>
  t(props.draftPending ? 'studioEditor.agentChat.diffLive' : 'studioEditor.agentChat.diffBefore')
)
const afterLabel = computed(() =>
  t(props.draftPending ? 'studioEditor.agentChat.diffDraft' : 'studioEditor.agentChat.diffAfter')
)
</script>

<template>
  <AppDialog
    :show="show"
    size="xl"
    maximizable
    :title="t('studioEditor.agentChat.diffTitle')"
    @close="emit('close')"
    @maximized-change="(v) => (maximized = v)"
  >
    <div class="diff-view" :class="{ 'diff-view--max': maximized }">
      <AgentCanvasDiffVisualStage
        v-if="before && after && before.dataUrl && after.dataUrl"
        :show="show"
        :before="before"
        :after="after"
        :before-label="beforeLabel"
        :after-label="afterLabel"
        :maximized="maximized"
      />
      <div v-else class="diff-empty">
        <EmptyState
          :title="t('studioEditor.agentChat.diffNoVisualSnapshot')"
          :description="t('studioEditor.agentChat.diffNoVisualSnapshotDesc')"
        />
      </div>

      <section v-if="diffs.length > 0" class="struct-diff">
        <header class="struct-diff__head">
          {{ t('studioEditor.agentChat.diffChangesTitle', { n: diffs.length }) }}
        </header>
        <AgentDiffBlock :diffs="diffs" :max-height="maximized ? 220 : 150" />
      </section>
    </div>

    <template #action>
      <div class="diff-footer">
        <template v-if="draftPending">
          <NButton quaternary @click="emit('discardDraft')">
            <template #icon><X :size="14" /></template>
            {{ t('studioEditor.agentChat.discardDraft') }}
          </NButton>
          <NButton type="primary" @click="emit('applyDraft')">
            <template #icon><Check :size="14" /></template>
            {{ t('studioEditor.agentChat.applyDraft') }}
          </NButton>
        </template>
        <NButton v-else-if="canRollback" type="warning" secondary @click="emit('rollback')">
          <template #icon><RotateCcw :size="14" /></template>
          {{ t('studioEditor.agentChat.rollbackTurn') }}
        </NButton>
        <NButton @click="emit('close')">{{ t('common.close') }}</NButton>
      </div>
    </template>
  </AppDialog>
</template>

<style scoped>
.diff-view {
  display: flex;
  flex-direction: column;
  gap: var(--nw-sp-3);
  min-width: 0;
  max-width: 100%;
}
.diff-view--max {
  flex: 1;
  min-height: 0;
}
.diff-empty {
  border: 1px solid var(--nw-border);
  border-radius: var(--nw-radius-md);
  background: var(--nw-bg-base);
}
.struct-diff {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 6px;
  min-width: 0;
  flex: none;
}
.struct-diff__head {
  font-size: var(--nw-fs-xs);
  font-weight: 600;
  color: var(--nw-text-2);
}
.diff-footer {
  display: flex;
  justify-content: flex-end;
  gap: var(--nw-sp-2);
}
</style>
