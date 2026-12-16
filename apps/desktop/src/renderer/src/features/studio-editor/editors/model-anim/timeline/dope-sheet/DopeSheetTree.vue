<script setup lang="ts">
/** 摄影表左侧虚拟化对齐轨道树：汇总行、可折叠骨骼分组、通道色点、快捷插帧与过滤。 */
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { NTooltip } from 'naive-ui'
import { ChevronDown, ChevronRight, Filter, Layers, Plus } from 'lucide-vue-next'
import type { BoneChannel } from '@workbench/mc-model-anim-engine'
import MarqueeText from '../../../../../../components/base/MarqueeText.vue'
import type { DopeSheetRow } from '../timeline-ops'

defineProps<{
  readonly rows: readonly DopeSheetRow[]
  readonly selectedBone: string
  readonly selectedChannel: BoneChannel
  readonly scrollTop: number
  readonly keyedOnly: boolean
}>()

const emit = defineEmits<{
  'update:scrollTop': [top: number]
  'update:keyedOnly': [val: boolean]
  selectRow: [bone: string, channel: BoneChannel]
  toggleBoneExpand: [bone: string]
  toggleAllExpand: []
  addKeyframeRow: [bone: string, channel: BoneChannel]
}>()

const { t } = useI18n()
const treeRef = ref<HTMLDivElement | null>(null)

function channelLabel(ch: BoneChannel): string {
  if (ch === 'position') return t('studioEditor.modelAnim.timeline.channelPosition')
  if (ch === 'scale') return t('studioEditor.modelAnim.timeline.channelScale')
  return t('studioEditor.modelAnim.timeline.channelRotation')
}

function syncScroll(top: number): void {
  if (treeRef.value && treeRef.value.scrollTop !== top) treeRef.value.scrollTop = top
}

defineExpose({ syncScroll })
</script>

<template>
  <div
    ref="treeRef"
    class="ds__tree"
    @scroll="treeRef && emit('update:scrollTop', treeRef.scrollTop)"
  >
    <div class="ds__tree-head">
      <span class="ds__head-title">{{ t('studioEditor.modelAnim.timeline.bone') }}</span>
      <NTooltip>
        <template #trigger>
          <button
            type="button"
            class="ds__head-btn"
            :class="{ 'is-on': keyedOnly }"
            :aria-label="t('studioEditor.modelAnim.timeline.keyedOnlyFilter')"
            @click="emit('update:keyedOnly', !keyedOnly)"
          >
            <Filter :size="11" />
          </button>
        </template>
        {{ t('studioEditor.modelAnim.timeline.keyedOnlyFilter') }}
      </NTooltip>
    </div>

    <div
      v-for="row in rows"
      :key="row.id"
      class="ds__row"
      :class="{
        'is-summary': row.kind === 'summary',
        'is-bone': row.kind === 'bone',
        'is-channel': row.kind === 'channel',
        'is-active':
          row.kind === 'channel'
            ? row.boneName.toLowerCase() === selectedBone.toLowerCase() &&
              row.channel === selectedChannel
            : row.kind === 'bone' && row.boneName.toLowerCase() === selectedBone.toLowerCase()
      }"
      @click="
        row.kind === 'summary'
          ? emit('toggleAllExpand')
          : emit('selectRow', row.boneName, row.channel)
      "
    >
      <template v-if="row.kind === 'summary'">
        <Layers :size="11" class="ds__sum-ico" />
        <MarqueeText class="ds__row-lbl" :text="t('studioEditor.modelAnim.timeline.summaryRow')" />
      </template>

      <template v-else-if="row.kind === 'bone'">
        <button
          type="button"
          class="ds__chev"
          :aria-label="row.boneName"
          @click.stop="emit('toggleBoneExpand', row.boneName)"
        >
          <ChevronDown v-if="row.expanded" :size="11" />
          <ChevronRight v-else :size="11" />
        </button>
        <span v-if="row.hasKeyframes" class="ds__key-dot" />
        <MarqueeText class="ds__row-lbl" :text="row.boneName" />
        <button
          type="button"
          class="ds__add-btn"
          :title="t('studioEditor.modelAnim.timeline.addKeyframe')"
          :aria-label="t('studioEditor.modelAnim.timeline.addKeyframe')"
          @click.stop="emit('addKeyframeRow', row.boneName, selectedChannel)"
        >
          <Plus :size="11" />
        </button>
      </template>

      <template v-else>
        <span class="ds__ch-dot" :class="`is-${row.channel}`" />
        <MarqueeText class="ds__row-lbl" :text="channelLabel(row.channel)" />
        <button
          type="button"
          class="ds__add-btn"
          :title="t('studioEditor.modelAnim.timeline.addKeyframe')"
          :aria-label="t('studioEditor.modelAnim.timeline.addKeyframe')"
          @click.stop="emit('addKeyframeRow', row.boneName, row.channel)"
        >
          <Plus :size="11" />
        </button>
      </template>
    </div>
  </div>
</template>

<style scoped>
.ds__tree {
  width: var(--nw-timeline-gutter-w, 176px);
  flex-shrink: 0;
  background: var(--nw-bg-raised);
  border-right: 1px solid var(--nw-border);
  overflow-y: auto;
  overflow-x: hidden;
  scrollbar-width: none;
}
.ds__tree::-webkit-scrollbar {
  display: none;
}
.ds__tree-head {
  box-sizing: border-box;
  height: 24px;
  padding: 0 6px 0 8px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
  font-size: var(--nw-fs-xs);
  color: var(--nw-text-2);
  border-bottom: 1px solid var(--nw-border-strong);
  position: sticky;
  top: 0;
  background: var(--nw-bg-raised);
  z-index: 1;
}
.ds__head-title {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.ds__head-btn {
  width: 20px;
  height: 20px;
  padding: 0;
  border: 1px solid transparent;
  border-radius: var(--nw-radius-sm);
  background: transparent;
  color: var(--nw-text-2);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  flex-shrink: 0;
}
.ds__head-btn.is-on {
  border-color: var(--nw-primary);
  background: var(--nw-primary-soft);
  color: var(--nw-primary);
}
.ds__row {
  width: 100%;
  height: 24px;
  padding: 0 4px 0 6px;
  border-bottom: 1px solid var(--nw-border);
  background: transparent;
  color: var(--nw-text-2);
  font-family: var(--nw-mono);
  font-size: var(--nw-fs-xs);
  display: flex;
  align-items: center;
  gap: 4px;
  cursor: pointer;
  box-sizing: border-box;
}
.ds__row.is-summary {
  background: var(--nw-bg-panel);
  color: var(--nw-text);
  font-weight: 600;
}
.ds__row.is-channel {
  padding-left: 18px;
}
.ds__row.is-active {
  background: var(--nw-primary-soft);
  color: var(--nw-text);
}
.ds__sum-ico {
  color: var(--nw-gold);
  flex-shrink: 0;
}
.ds__chev,
.ds__add-btn {
  width: 18px;
  height: 18px;
  padding: 0;
  border: none;
  border-radius: var(--nw-radius-sm);
  background: transparent;
  color: var(--nw-text-2);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  flex-shrink: 0;
}
.ds__add-btn {
  opacity: 0.72;
}
.ds__row:hover .ds__add-btn,
.ds__add-btn:focus-visible {
  opacity: 1;
  color: var(--nw-primary);
}
.ds__row-lbl {
  flex: 1;
  min-width: 0;
}
.ds__key-dot {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: var(--nw-gold);
  flex-shrink: 0;
}
.ds__ch-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  flex-shrink: 0;
}
.ds__ch-dot.is-position {
  background: var(--nw-success);
}
.ds__ch-dot.is-rotation {
  background: var(--nw-info);
}
.ds__ch-dot.is-scale {
  background: var(--nw-purple);
}
</style>
