<script setup lang="ts">
/** 战斗姿态基准高度（下蹲深度、手臂微弯、姿态捕获、清除与烘焙写入关键帧）设置区块。 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { NButton, NSlider, NSwitch } from 'naive-ui'
import { Camera, Eraser, Sparkles } from 'lucide-vue-next'
import type { SceneDocument, StanceBasePoseConfig } from '@workbench/mc-model-anim-engine'
import HelpTip from '../../../../../components/base/HelpTip.vue'
import MarqueeText from '../../../../../components/base/MarqueeText.vue'

const props = defineProps<{
  readonly doc: SceneDocument | null
  readonly stanceBasePose: StanceBasePoseConfig
  readonly hasActiveClip: boolean
}>()

const emit = defineEmits<{
  'update:stanceBasePose': [next: StanceBasePoseConfig]
  captureStancePose: []
  clearStancePose: []
  bakeStanceToClip: []
}>()

const { t } = useI18n()
const tr = (key: string): string => t(`studioEditor.modelAnim.tools.${key}`)

const STANCE_SLIDERS = [
  { key: 'squatDepth' as const, labelKey: 'rigStanceSquatDepth' },
  { key: 'armBend' as const, labelKey: 'rigStanceArmBend' }
] as const

const isStanceEmpty = computed(
  () =>
    !props.stanceBasePose.enabled &&
    props.stanceBasePose.squatDepth === 0 &&
    (props.stanceBasePose.armBend ?? 0) === 0 &&
    Object.keys(props.stanceBasePose.boneOffsets).length === 0
)

function patchStance(patch: Partial<StanceBasePoseConfig>): void {
  emit('update:stanceBasePose', { ...props.stanceBasePose, ...patch })
}

function updateDepthSlider(key: 'squatDepth' | 'armBend', val: number): void {
  const autoEnable = !props.stanceBasePose.enabled && val > 0
  patchStance({ [key]: val, ...(autoEnable ? { enabled: true } : {}) })
}

const fmtRatio = (v: number): string => v.toFixed(2)
</script>

<template>
  <section class="rig-card">
    <div class="rig-card__head">
      <div class="rig-card__title-row">
        <MarqueeText class="rig-card__title" :text="tr('rigStanceSection')" />
        <HelpTip :text="tr('rigStanceHelp')" />
      </div>
      <NSwitch
        size="small"
        class="rig-stance__sw"
        :disabled="!doc"
        :value="stanceBasePose.enabled"
        @update:value="(v) => patchStance({ enabled: v })"
      />
    </div>
    <div v-for="sl in STANCE_SLIDERS" :key="sl.key" class="rig-slider-row">
      <span class="rig-lbl" :title="tr(sl.labelKey)">{{ tr(sl.labelKey) }}</span>
      <NSlider
        :min="0"
        :max="1"
        :step="0.01"
        :disabled="!doc"
        :format-tooltip="fmtRatio"
        :value="stanceBasePose[sl.key] ?? 0"
        @update:value="(v) => updateDepthSlider(sl.key, Number(v))"
      />
      <span class="rig-val">{{ (stanceBasePose[sl.key] ?? 0).toFixed(2) }}</span>
    </div>
    <div class="rig-stance__actions">
      <NButton
        size="small"
        secondary
        class="rig-stance__act"
        :disabled="!doc"
        @click="emit('captureStancePose')"
      >
        <template #icon><Camera :size="12" /></template>
        {{ tr('rigStanceCapture') }}
      </NButton>
      <NButton
        size="small"
        quaternary
        class="rig-stance__act"
        :disabled="!doc || isStanceEmpty"
        @click="emit('clearStancePose')"
      >
        <template #icon><Eraser :size="12" /></template>
        {{ tr('rigStanceClear') }}
      </NButton>
      <NButton
        size="small"
        type="primary"
        secondary
        class="rig-stance__bake"
        :disabled="!doc || !hasActiveClip || !stanceBasePose.enabled"
        @click="emit('bakeStanceToClip')"
      >
        <template #icon><Sparkles :size="12" /></template>
        {{ tr('rigStanceBake') }}
      </NButton>
    </div>
  </section>
</template>

<style scoped>
.rig-card {
  min-width: 0;
  display: flex;
  flex-direction: column;
  background: var(--nw-bg-raised);
  border: 1px solid var(--nw-border);
  border-radius: var(--nw-radius-sm);
  padding: var(--nw-sp-2) var(--nw-sp-3);
  gap: var(--nw-sp-2);
}
.rig-card__head,
.rig-card__title-row,
.rig-stance__actions {
  display: flex;
  align-items: center;
  min-width: 0;
}
.rig-card__head {
  justify-content: space-between;
  gap: var(--nw-sp-2);
  min-height: var(--nw-h-sm);
}
.rig-card__title-row {
  display: inline-flex;
  gap: var(--nw-sp-1);
  flex: 1;
}
.rig-card__title-row :deep(.help-tip),
.rig-stance__sw {
  flex-shrink: 0;
}
.rig-card__title {
  flex: 0 1 auto;
  min-width: 0;
  font-size: var(--nw-fs-xs);
  font-weight: 600;
  color: var(--nw-text-3);
}
.rig-slider-row {
  display: grid;
  grid-template-columns: minmax(88px, 104px) minmax(0, 1fr) 40px;
  align-items: center;
  gap: var(--nw-sp-2);
  min-height: var(--nw-h-sm);
}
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
.rig-stance__actions {
  flex-wrap: wrap;
  gap: var(--nw-sp-2);
}
.rig-stance__act,
.rig-stance__bake {
  min-width: 0;
}
.rig-stance__act {
  flex: 1 1 auto;
}
.rig-stance__bake {
  flex: 1 1 100%;
}
</style>
