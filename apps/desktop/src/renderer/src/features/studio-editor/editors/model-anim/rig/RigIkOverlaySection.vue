<script setup lang="ts">
/** 动作叠层浮层内的 IK 手柄、极向量、限位锥与单段弯折控制分段。 */
import { useI18n } from 'vue-i18n'
import { NButton, NSlider, NSwitch, NTab, NTabs } from 'naive-ui'
import { RotateCcw, SlidersHorizontal } from 'lucide-vue-next'
import type { DeformationMode } from '@workbench/mc-model-anim-engine'
import HelpTip from '../../../../../components/base/HelpTip.vue'
import type { CentralPoseResetScope } from '../composables/ik/ik-pose-reset'
import type { RigOverlayUiState } from './rig-types'

withDefaults(
  defineProps<{
    readonly rigOverlay: RigOverlayUiState
    readonly hasModel: boolean
    readonly hasActiveClip?: boolean
    readonly canBend: boolean
    readonly bendAvailableReason?: string
  }>(),
  { hasActiveClip: false, bendAvailableReason: '' }
)

const emit = defineEmits<{
  'update:rigOverlay': [patch: Partial<RigOverlayUiState>]
  openRigSetup: []
  resetCentralPose: [scope?: CentralPoseResetScope]
}>()

const { t } = useI18n()
const tr = (key: string): string => t(`studioEditor.modelAnim.tools.${key}`)
</script>

<template>
  <div class="ma-ov-pop__sec rig-ov-sec">
    <div class="ma-ov-pop__head">
      <div class="rig-ov-sec__title-row">
        <span class="ma-ov-pop__title">{{ tr('rigIkSection') }}</span>
        <HelpTip :text="tr('rigIkHelp')" />
      </div>
      <NButton size="small" secondary :disabled="!hasModel" @click="emit('openRigSetup')">
        <template #icon><SlidersHorizontal :size="12" /></template>
        {{ tr('rigSetupOpen') }}
      </NButton>
    </div>

    <label class="ma-ov-pop__sw">
      <span>{{ tr('rigIkHandles') }}</span>
      <NSwitch
        size="small"
        :disabled="!hasModel"
        :value="rigOverlay.ikEnabled"
        @update:value="(v) => emit('update:rigOverlay', { ikEnabled: v })"
      />
    </label>

    <label class="ma-ov-pop__sw">
      <span>{{ tr('rigPoleVectors') }}</span>
      <NSwitch
        size="small"
        :disabled="!hasModel || !rigOverlay.ikEnabled"
        :value="rigOverlay.showPoleVectors"
        @update:value="(v) => emit('update:rigOverlay', { showPoleVectors: v })"
      />
    </label>

    <label class="ma-ov-pop__sw">
      <span class="rig-ov-sec__lbl" :title="tr('rigJointLimits')">{{ tr('rigJointLimits') }}</span>
      <NSwitch
        size="small"
        :disabled="!hasModel || !rigOverlay.ikEnabled"
        :value="rigOverlay.showJointLimits"
        @update:value="(v) => emit('update:rigOverlay', { showJointLimits: v })"
      />
    </label>

    <label class="ma-ov-pop__sw">
      <span class="rig-ov-sec__lbl-row">
        <span class="rig-ov-sec__lbl" :title="tr('rigTorsoFollow')">{{
          tr('rigTorsoFollow')
        }}</span>
        <HelpTip :text="tr('rigTorsoFollowHelp')" />
      </span>
      <NSwitch
        size="small"
        :disabled="!hasModel || !rigOverlay.ikEnabled"
        :value="rigOverlay.torsoFollow ?? false"
        @update:value="(v) => emit('update:rigOverlay', { torsoFollow: v })"
      />
    </label>

    <div class="rig-ov-sec__slider">
      <span class="rig-ov-sec__lbl" :title="tr('rigTorsoStiffness')">{{
        tr('rigTorsoStiffness')
      }}</span>
      <NSlider
        :min="0"
        :max="1"
        :step="0.01"
        :format-tooltip="(v: number) => v.toFixed(2)"
        :disabled="!hasModel || !rigOverlay.ikEnabled || !(rigOverlay.torsoFollow ?? false)"
        :value="rigOverlay.torsoFollowStiffness ?? 0.5"
        @update:value="(v) => emit('update:rigOverlay', { torsoFollowStiffness: Number(v) })"
      />
      <span class="rig-ov-sec__readout">{{
        (rigOverlay.torsoFollowStiffness ?? 0.5).toFixed(2)
      }}</span>
    </div>

    <label class="ma-ov-pop__sw">
      <span class="rig-ov-sec__lbl-row">
        <span class="rig-ov-sec__lbl" :title="tr('rigHeadLookAt')">{{ tr('rigHeadLookAt') }}</span>
        <HelpTip :text="tr('rigHeadLookAtHelp')" />
      </span>
      <NSwitch
        size="small"
        :disabled="!hasModel || !rigOverlay.ikEnabled"
        :value="rigOverlay.headLookAt ?? false"
        @update:value="(v) => emit('update:rigOverlay', { headLookAt: v })"
      />
    </label>

    <div class="rig-reset-bar">
      <div class="rig-reset-bar__top">
        <NButton
          size="small"
          secondary
          class="rig-reset-bar__main"
          :title="tr('rigResetCentralPoseHelp')"
          :disabled="!hasModel || !hasActiveClip"
          @click="emit('resetCentralPose', 'all_central')"
        >
          <template #icon><RotateCcw :size="12" /></template>
          <span class="rig-reset-bar__lbl">{{ tr('rigResetCentralPose') }}</span>
        </NButton>
        <HelpTip :text="tr('rigResetCentralPoseHelp')" />
      </div>
      <div class="rig-reset-bar__parts">
        <NButton
          v-for="part in [
            { scope: 'head' as const, key: 'rigResetHead' },
            { scope: 'torso' as const, key: 'rigResetTorso' },
            { scope: 'pelvis' as const, key: 'rigResetPelvis' }
          ]"
          :key="part.scope"
          size="small"
          quaternary
          class="rig-reset-bar__part"
          :disabled="!hasModel || !hasActiveClip"
          @click="emit('resetCentralPose', part.scope)"
        >
          {{ tr(part.key) }}
        </NButton>
      </div>
    </div>

    <label
      class="ma-ov-pop__sw"
      :title="!canBend ? bendAvailableReason || tr('rigBendUnavailable') : ''"
    >
      <span class="rig-ov-sec__lbl">{{ tr('rigBendEnable') }}</span>
      <NSwitch
        size="small"
        :disabled="!hasModel || !canBend"
        :value="rigOverlay.bendEnabled"
        @update:value="(v) => emit('update:rigOverlay', { bendEnabled: v })"
      />
    </label>

    <div class="rig-ov-sec__seg">
      <span class="rig-ov-sec__lbl" :title="tr('rigBendDeformationMode')">{{
        tr('rigBendDeformationMode')
      }}</span>
      <NTabs
        type="segment"
        size="small"
        :value="rigOverlay.deformationMode ?? 'flexible_dqs'"
        @update:value="(v) => emit('update:rigOverlay', { deformationMode: v as DeformationMode })"
      >
        <NTab name="flexible_dqs" :disabled="!hasModel || !canBend">
          {{ tr('rigBendModeDqs') }}
        </NTab>
        <NTab name="rigid_approx" :disabled="!hasModel || !canBend">
          {{ tr('rigBendModeRigid') }}
        </NTab>
      </NTabs>
    </div>

    <p v-if="rigOverlay.ikEnabled" class="rig-ov-sec__hint">{{ tr('rigIkPelvisDragHint') }}</p>
  </div>
</template>

<style scoped>
.rig-ov-sec {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}
.rig-ov-sec .ma-ov-pop__head,
.rig-ov-sec .ma-ov-pop__sw {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-height: var(--nw-h-sm);
  min-width: 0;
  color: var(--nw-text-2);
}
.rig-ov-sec .ma-ov-pop__title {
  font-weight: 600;
  color: var(--nw-text-3);
}
.rig-ov-sec__title-row,
.rig-ov-sec__lbl-row {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
}
.rig-ov-sec__lbl-row {
  flex: 1;
}
.rig-ov-sec__lbl-row :deep(.help-tip) {
  flex-shrink: 0;
}
.rig-ov-sec__lbl {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.rig-ov-sec__slider {
  display: grid;
  grid-template-columns: minmax(72px, 96px) minmax(0, 1fr) 36px;
  align-items: center;
  gap: 6px;
  min-height: var(--nw-h-sm);
  color: var(--nw-text-2);
}
.rig-ov-sec__readout {
  font-family: var(--nw-mono);
  font-variant-numeric: tabular-nums;
  font-size: var(--nw-fs-xs);
  text-align: right;
  color: var(--nw-text-2);
}
.rig-ov-sec__seg {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}
.rig-ov-sec__seg :deep(.n-tabs--segment-type .n-tabs-rail) {
  background-color: var(--nw-segment-inset);
}
.rig-ov-sec__seg :deep(.n-tabs-tab-wrapper) {
  flex: 0 1 auto;
  min-width: 0;
}
.rig-ov-sec__seg :deep(.n-tabs-tab__label) {
  overflow: hidden;
  text-overflow: ellipsis;
}
.rig-ov-sec__hint {
  margin: 0;
  font-size: var(--nw-fs-xs);
  color: var(--nw-text-3);
}
.rig-reset-bar {
  display: flex;
  flex-direction: column;
  gap: var(--nw-sp-1);
  padding: var(--nw-sp-1) var(--nw-sp-2);
  border-radius: var(--nw-radius-sm);
  background: var(--nw-bg-panel);
  border: 1px solid var(--nw-border);
  min-width: 0;
}
.rig-reset-bar__top {
  display: flex;
  align-items: center;
  gap: var(--nw-sp-1);
  min-width: 0;
}
.rig-reset-bar__top :deep(.help-tip) {
  flex-shrink: 0;
}
.rig-reset-bar__main {
  flex: 1 1 auto;
  min-width: 0;
  justify-content: flex-start;
}
.rig-reset-bar__main :deep(.n-button__content) {
  min-width: 0;
  overflow: hidden;
}
.rig-reset-bar__lbl {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.rig-reset-bar__parts {
  display: flex;
  flex-wrap: wrap;
  gap: var(--nw-sp-1);
  min-width: 0;
}
.rig-reset-bar__part {
  flex: 1 1 auto;
  min-width: 0;
}
</style>
