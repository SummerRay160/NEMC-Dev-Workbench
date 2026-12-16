<script setup lang="ts">
/** 五模式时间轴切换头部：单行紧凑模式分段标签、摄影表快捷操作、关键帧增删与辅助抽屉开关。 */
import { useI18n } from 'vue-i18n'
import { NButton, NSelect, NTab, NTabs, NTooltip, type SelectOption } from 'naive-ui'
import { AudioLines, Plus, SlidersHorizontal, Trash2 } from 'lucide-vue-next'
import type { BoneChannel } from '@workbench/mc-model-anim-engine'
import MarqueeText from '../../../../../components/base/MarqueeText.vue'
import DopeSheetToolbar from './dope-sheet/DopeSheetToolbar.vue'
import type { TimelineWorkspaceMode } from './timeline-ops'

defineProps<{
  readonly mode: TimelineWorkspaceMode
  readonly boneOptions: readonly SelectOption[]
  readonly selectedBone: string
  readonly selectedChannel: BoneChannel
  readonly hasActiveClip: boolean
  readonly hasActiveKf: boolean
  readonly showEffects: boolean
  readonly showExprDrawer: boolean
  readonly snapEnabled?: boolean
  readonly canPaste?: boolean
  readonly loopEnabled?: boolean
}>()

const emit = defineEmits<{
  'update:mode': [mode: TimelineWorkspaceMode]
  'update:selectedBone': [bone: string]
  'update:showEffects': [show: boolean]
  'update:showExprDrawer': [show: boolean]
  'update:snapEnabled': [enabled: boolean]
  addKeyframe: []
  deleteKeyframe: []
  copy: []
  paste: []
  shift: [sign: -1 | 1]
  scale: [factor: number]
  addBookmark: []
  toggleLoopRange: []
}>()

const { t } = useI18n()
</script>

<template>
  <div class="tl-host__head">
    <NTabs
      :value="mode"
      type="segment"
      size="small"
      class="tl-host__tabs"
      @update:value="(v) => emit('update:mode', v as TimelineWorkspaceMode)"
    >
      <NTab name="dopesheet">{{ t('studioEditor.modelAnim.timeline.modeDopesheet') }}</NTab>
      <NTab name="graph">{{ t('studioEditor.modelAnim.timeline.modeGraph') }}</NTab>
      <NTab name="combat">{{ t('studioEditor.modelAnim.timeline.modeCombat') }}</NTab>
      <NTab name="tools">{{ t('studioEditor.modelAnim.timeline.modeTools') }}</NTab>
      <NTab name="controller">{{ t('studioEditor.modelAnim.timeline.modeController') }}</NTab>
    </NTabs>

    <div class="tl-host__meta">
      <DopeSheetToolbar
        v-if="mode === 'dopesheet'"
        :snap-enabled="snapEnabled ?? true"
        :can-paste="canPaste ?? false"
        :loop-enabled="loopEnabled ?? false"
        @update:snap-enabled="(v) => emit('update:snapEnabled', v)"
        @copy="emit('copy')"
        @paste="emit('paste')"
        @shift="(s) => emit('shift', s)"
        @scale="(f) => emit('scale', f)"
        @add-bookmark="emit('addBookmark')"
        @toggle-loop-range="emit('toggleLoopRange')"
      />

      <NSelect
        v-if="mode !== 'dopesheet'"
        size="small"
        class="tl-host__bone-sel"
        :value="selectedBone || null"
        :options="[...boneOptions]"
        :consistent-menu-width="false"
        :placeholder="t('studioEditor.modelAnim.timeline.bone')"
        @update:value="(v) => emit('update:selectedBone', String(v))"
      />

      <NTooltip>
        <template #trigger>
          <NButton
            size="small"
            secondary
            class="tl-host__icon-btn"
            :aria-label="t('studioEditor.modelAnim.timeline.addKeyframe')"
            :disabled="!selectedBone || !hasActiveClip"
            @click="emit('addKeyframe')"
          >
            <template #icon><Plus :size="12" /></template>
          </NButton>
        </template>
        {{ t('studioEditor.modelAnim.timeline.addKeyframe') }}
      </NTooltip>
      <NTooltip>
        <template #trigger>
          <NButton
            size="small"
            quaternary
            class="tl-host__icon-btn"
            :aria-label="t('studioEditor.modelAnim.timeline.deleteKeyframe')"
            :disabled="!hasActiveKf"
            @click="emit('deleteKeyframe')"
          >
            <template #icon><Trash2 :size="12" /></template>
          </NButton>
        </template>
        {{ t('studioEditor.modelAnim.timeline.deleteKeyframe') }}
      </NTooltip>

      <NTooltip v-if="mode === 'dopesheet'">
        <template #trigger>
          <NButton
            size="small"
            class="tl-host__icon-btn"
            :aria-label="t('studioEditor.modelAnim.timeline.toggleEffects')"
            :secondary="showEffects"
            :quaternary="!showEffects"
            @click="emit('update:showEffects', !showEffects)"
          >
            <template #icon><AudioLines :size="12" /></template>
          </NButton>
        </template>
        {{ t('studioEditor.modelAnim.timeline.toggleEffects') }}
      </NTooltip>
      <NTooltip v-if="mode === 'dopesheet'">
        <template #trigger>
          <NButton
            size="small"
            class="tl-host__icon-btn"
            :aria-label="t('studioEditor.modelAnim.timeline.toggleInspector')"
            :secondary="showExprDrawer"
            :quaternary="!showExprDrawer"
            @click="emit('update:showExprDrawer', !showExprDrawer)"
          >
            <template #icon><SlidersHorizontal :size="12" /></template>
          </NButton>
        </template>
        {{ t('studioEditor.modelAnim.timeline.toggleInspector') }}
      </NTooltip>

      <span v-if="selectedBone" class="tl-host__pill">
        <MarqueeText :text="`${selectedBone}.${selectedChannel}`" />
      </span>
    </div>
  </div>
</template>

<style scoped>
.tl-host__head {
  min-height: 28px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  row-gap: 4px;
  flex-wrap: wrap;
  flex-shrink: 0;
}
.tl-host__tabs {
  width: auto;
  max-width: 100%;
  flex-shrink: 0;
}
.tl-host__tabs :deep(.n-tabs-tab) {
  padding-inline: var(--nw-sp-2);
}
.tl-host__meta {
  flex: 0 1 auto;
  min-width: 0;
  max-width: 100%;
  margin-left: auto;
  display: flex;
  align-items: center;
  justify-content: flex-start;
  gap: 3px;
  flex-wrap: wrap;
}
.tl-host__bone-sel {
  width: 112px;
  max-width: 148px;
  flex-shrink: 0;
}
.tl-host__icon-btn {
  width: 26px;
  height: 26px;
  padding: 0;
  flex-shrink: 0;
}
.tl-host__pill {
  flex: 0 1 116px;
  min-width: 52px;
  max-width: 128px;
  padding: 2px 6px;
  border: 1px solid var(--nw-border);
  border-radius: var(--nw-radius-sm);
  background: var(--nw-bg-raised);
  font-family: var(--nw-mono);
  font-size: var(--nw-fs-xs);
  color: var(--nw-text-2);
}
</style>
