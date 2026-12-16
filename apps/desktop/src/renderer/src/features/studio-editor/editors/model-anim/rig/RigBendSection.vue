<script setup lang="ts">
/** 单段肢体弯折、双轨形变模式、三段躯干拆分与 .bend.geo.json 导出设置区块。 */
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { NButton, NSlider, NSwitch, NTab, NTabs } from 'naive-ui'
import { ChevronRight, FileOutput } from 'lucide-vue-next'
import type {
  DeformationMode,
  SingleSegmentBendConfig,
  TorsoSplitMode
} from '@workbench/mc-model-anim-engine'
import HelpTip from '../../../../../components/base/HelpTip.vue'
import MarqueeText from '../../../../../components/base/MarqueeText.vue'
import { collapseTransition } from '../../../../../lib/collapse-transition'
import {
  resolveEffectiveDeformationMode,
  resolveEffectiveTorsoSplitMode
} from '../composables/rig/rig-sidecar-codec'
import { RIG_BEND_SLIDERS } from './rig-drawer-constants'

const props = withDefaults(
  defineProps<{
    readonly projectId: string | null
    readonly bendConfig: SingleSegmentBendConfig
    readonly canBend: boolean
    readonly canSplitTorso?: boolean
    readonly canSwitchToAnimMode?: boolean
    readonly bendAvailableReason?: string
    readonly exportingBendGeo: boolean
    readonly defaultAdvancedOpen?: boolean
  }>(),
  {
    canSplitTorso: true,
    canSwitchToAnimMode: false,
    bendAvailableReason: '',
    defaultAdvancedOpen: false
  }
)

const emit = defineEmits<{
  'update:bendConfig': [patch: Partial<SingleSegmentBendConfig>]
  exportBendGeo: []
  switchToAnimMode: []
}>()

const { t } = useI18n()
const tr = (key: string): string => t(`studioEditor.modelAnim.tools.${key}`)
const advancedOpen = ref(props.defaultAdvancedOpen)
const DQS_RING_OPTIONS = [6, 7, 8] as const

const effectiveMode = computed<DeformationMode>(() =>
  resolveEffectiveDeformationMode(props.bendConfig)
)
const effectiveTorsoMode = computed<TorsoSplitMode>(() =>
  resolveEffectiveTorsoSplitMode(props.bendConfig)
)

function toggleBendEnabled(enabled: boolean): void {
  emit('update:bendConfig', {
    enabled,
    ...(enabled && !props.bendConfig.deformationMode ? { deformationMode: 'flexible_dqs' } : {})
  })
}

function toggleTorsoSplit(splitTorso: boolean): void {
  emit('update:bendConfig', {
    splitTorso,
    ...(splitTorso && !props.bendConfig.torsoSplitMode ? { torsoSplitMode: 'three_seg' } : {})
  })
}
</script>

<template>
  <section class="rig-card">
    <div class="rig-card__head">
      <MarqueeText class="rig-card__title" :text="tr('rigBendSection')" />
      <NSwitch
        size="small"
        :disabled="!canBend"
        :value="bendConfig.enabled"
        @update:value="toggleBendEnabled"
      />
    </div>
    <div v-if="!canBend" class="rig-card__warn">
      <span class="rig-card__banner-text">{{
        bendAvailableReason || tr('rigBendUnavailable')
      }}</span>
      <NButton
        v-if="canSwitchToAnimMode"
        size="small"
        secondary
        type="warning"
        class="rig-card__switch-btn"
        @click="emit('switchToAnimMode')"
      >
        {{ t('studioEditor.modelAnim.submodes.animation') }}
      </NButton>
    </div>
    <div class="rig-seg-field">
      <span class="rig-lbl" :title="tr('rigBendDeformationMode')">{{
        tr('rigBendDeformationMode')
      }}</span>
      <NTabs
        type="segment"
        size="small"
        :value="effectiveMode"
        @update:value="(v) => emit('update:bendConfig', { deformationMode: v as DeformationMode })"
      >
        <NTab name="flexible_dqs" :disabled="!canBend">{{ tr('rigBendModeDqs') }}</NTab>
        <NTab name="rigid_approx" :disabled="!canBend">{{ tr('rigBendModeRigid') }}</NTab>
      </NTabs>
    </div>
    <p v-if="effectiveMode === 'flexible_dqs'" class="rig-card__info">
      {{ tr('rigBendDqsExportHint') }}
    </p>
    <label class="rig-switch-row">
      <span class="rig-switch-row__lbl">
        <MarqueeText :text="tr('rigBendTorsoSplit')" />
        <HelpTip
          :text="!canSplitTorso ? tr('rigBendTorsoUnavailable') : tr('rigBendTorsoSplitHelp')"
        />
      </span>
      <NSwitch
        size="small"
        class="rig-switch-row__ctrl"
        :disabled="!canBend || !canSplitTorso"
        :value="bendConfig.splitTorso ?? false"
        @update:value="toggleTorsoSplit"
      />
    </label>
    <div class="rig-seg-field">
      <span class="rig-lbl" :title="tr('rigBendTorsoMode')">{{ tr('rigBendTorsoMode') }}</span>
      <NTabs
        type="segment"
        size="small"
        :value="effectiveTorsoMode"
        @update:value="(v) => emit('update:bendConfig', { torsoSplitMode: v as TorsoSplitMode })"
      >
        <NTab
          name="two_seg_legacy"
          :disabled="!canBend || !canSplitTorso || !(bendConfig.splitTorso ?? false)"
        >
          {{ tr('rigBendTorsoTwo') }}
        </NTab>
        <NTab
          name="three_seg"
          :disabled="!canBend || !canSplitTorso || !(bendConfig.splitTorso ?? false)"
        >
          {{ tr('rigBendTorsoThree') }}
        </NTab>
      </NTabs>
    </div>
    <NButton size="small" quaternary class="rig-adv-btn" @click="advancedOpen = !advancedOpen">
      <template #icon>
        <ChevronRight :size="12" class="rig-adv-btn__chev" :class="{ 'is-open': advancedOpen }" />
      </template>
      {{ tr('rigBendAdvancedToggle') }}
    </NButton>
    <Transition name="nw-collapse" v-bind="collapseTransition">
      <div v-if="advancedOpen" class="rig-adv__body">
        <div class="rig-seg-field">
          <span class="rig-lbl" :title="tr('rigBendDqsRings')">{{ tr('rigBendDqsRings') }}</span>
          <NTabs
            type="segment"
            size="small"
            :value="String(bendConfig.dqsRingCount ?? 7)"
            @update:value="
              (v) => emit('update:bendConfig', { dqsRingCount: Number(v) as 6 | 7 | 8 })
            "
          >
            <NTab
              v-for="n in DQS_RING_OPTIONS"
              :key="n"
              :name="String(n)"
              :disabled="!canBend || effectiveMode !== 'flexible_dqs'"
            >
              {{ n }}
            </NTab>
          </NTabs>
        </div>
        <label class="rig-switch-row">
          <span class="rig-lbl" :title="tr('rigBendAdaptiveOverlap')">{{
            tr('rigBendAdaptiveOverlap')
          }}</span>
          <NSwitch
            size="small"
            class="rig-switch-row__ctrl"
            :disabled="!canBend"
            :value="bendConfig.adaptiveSeamOverlap ?? false"
            @update:value="(v) => emit('update:bendConfig', { adaptiveSeamOverlap: v })"
          />
        </label>
        <div v-for="sl in RIG_BEND_SLIDERS" :key="sl.key" class="rig-slider-row">
          <span class="rig-lbl" :title="tr(sl.labelKey)">{{ tr(sl.labelKey) }}</span>
          <NSlider
            :min="sl.min"
            :max="sl.max"
            :step="sl.step"
            :format-tooltip="(v: number) => v.toFixed(sl.decimals ?? 2)"
            :disabled="!canBend"
            :value="bendConfig[sl.key] ?? sl.fallback"
            @update:value="(v) => emit('update:bendConfig', { [sl.key]: Number(v) })"
          />
          <span class="rig-val">{{
            (bendConfig[sl.key] ?? sl.fallback).toFixed(sl.decimals ?? 2)
          }}</span>
        </div>
        <div class="rig-slider-row">
          <span class="rig-lbl" :title="tr('rigBendTorsoSplitRatio')">{{
            tr('rigBendTorsoSplitRatio')
          }}</span>
          <NSlider
            :min="0.3"
            :max="0.7"
            :step="0.01"
            :format-tooltip="(v: number) => v.toFixed(2)"
            :disabled="!canBend || !canSplitTorso || !(bendConfig.splitTorso ?? false)"
            :value="bendConfig.torsoSplitRatio ?? 0.5"
            @update:value="(v) => emit('update:bendConfig', { torsoSplitRatio: Number(v) })"
          />
          <span class="rig-val">{{ (bendConfig.torsoSplitRatio ?? 0.5).toFixed(2) }}</span>
        </div>
        <label class="rig-switch-row">
          <span class="rig-lbl" :title="tr('rigBendHelpers')">{{ tr('rigBendHelpers') }}</span>
          <NSwitch
            size="small"
            class="rig-switch-row__ctrl"
            :disabled="!canBend"
            :value="bendConfig.includeJointHelpers ?? false"
            @update:value="(v) => emit('update:bendConfig', { includeJointHelpers: v })"
          />
        </label>
      </div>
    </Transition>
    <NButton
      size="small"
      secondary
      block
      :loading="exportingBendGeo"
      :disabled="!projectId || !canBend || exportingBendGeo"
      @click="emit('exportBendGeo')"
    >
      <template #icon><FileOutput :size="13" /></template>
      {{ tr('rigBendExportBtn') }}
    </NButton>
  </section>
</template>

<style scoped>
.rig-card,
.rig-seg-field,
.rig-adv__body {
  min-width: 0;
  display: flex;
  flex-direction: column;
}
.rig-card {
  background: var(--nw-bg-raised);
  border: 1px solid var(--nw-border);
  border-radius: var(--nw-radius-sm);
  padding: var(--nw-sp-2) var(--nw-sp-3);
  gap: var(--nw-sp-2);
}
.rig-seg-field {
  gap: var(--nw-sp-1);
}
.rig-seg-field :deep(.n-tabs--segment-type .n-tabs-rail) {
  background-color: var(--nw-segment-inset);
}
.rig-seg-field :deep(.n-tabs-tab-wrapper) {
  flex: 0 1 auto;
  min-width: 0;
}
.rig-seg-field :deep(.n-tabs-tab__label) {
  overflow: hidden;
  text-overflow: ellipsis;
}
.rig-adv__body {
  gap: var(--nw-sp-2);
}
.rig-card__head,
.rig-switch-row,
.rig-switch-row__lbl {
  display: flex;
  align-items: center;
  min-width: 0;
}
.rig-card__head,
.rig-switch-row {
  justify-content: space-between;
  gap: var(--nw-sp-2);
  min-height: var(--nw-h-sm);
}
.rig-card__title {
  flex: 1;
  min-width: 0;
  font-size: var(--nw-fs-xs);
  font-weight: 600;
  color: var(--nw-text-3);
}
.rig-card__warn,
.rig-card__info {
  margin: 0;
  padding: var(--nw-sp-1) var(--nw-sp-2);
  border-radius: var(--nw-radius-sm);
  color: var(--nw-text);
  font-size: var(--nw-fs-xs);
}
.rig-card__warn {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--nw-sp-2);
  background: var(--nw-warning-soft);
  border: 1px solid var(--nw-warning);
}
.rig-card__info {
  background: var(--nw-info-soft);
  border: 1px solid var(--nw-info);
}
.rig-card__banner-text {
  flex: 1;
  min-width: 0;
}
.rig-card__switch-btn,
.rig-switch-row__lbl :deep(.help-tip),
.rig-switch-row__ctrl {
  flex-shrink: 0;
}
.rig-adv-btn {
  align-self: flex-start;
  padding-inline: var(--nw-sp-1);
}
.rig-adv-btn__chev {
  transition: transform var(--nw-dur-fast) var(--nw-ease-out);
}
.rig-adv-btn__chev.is-open {
  transform: rotate(90deg);
}
.rig-slider-row {
  display: grid;
  grid-template-columns: minmax(84px, 102px) minmax(0, 1fr) 44px;
  align-items: center;
  gap: var(--nw-sp-2);
  min-height: var(--nw-h-sm);
}
.rig-switch-row__lbl {
  display: inline-flex;
  gap: var(--nw-sp-1);
  flex: 1;
}
.rig-switch-row__lbl,
.rig-lbl,
.rig-val {
  font-size: var(--nw-fs-xs);
  color: var(--nw-text-2);
}
.rig-lbl {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.rig-val {
  font-family: var(--nw-mono);
  font-variant-numeric: tabular-nums;
  text-align: right;
}
</style>
