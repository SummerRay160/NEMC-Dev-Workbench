<script setup lang="ts">
/** 物理面板中的刚体抛物线瞄准、虚影预览、OBB 材料参数与可撤销抽稀烘焙区块。 */
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { NButton, NInputNumber, NSlider, NSwitch, NTab, NTabs } from 'naive-ui'
import { ChevronDown, ChevronRight, Crosshair, RotateCcw, Sparkles } from 'lucide-vue-next'
import {
  DEFAULT_EARTH_GRAVITY_PX_S2,
  DEFAULT_MC_GRAVITY_PX_S2,
  type ParabolicArcSolution
} from '@workbench/mc-model-anim-engine'
import { collapseTransition } from '../../../../../lib/collapse-transition'
import type { PhysicsLaunchMode, PhysicsSimConfig } from '../composables/use-physics-sim'

const props = withDefaults(
  defineProps<{
    readonly config: PhysicsSimConfig
    readonly arcSolution: ParabolicArcSolution | null
    readonly hasActiveClip: boolean
    readonly disabled: boolean
    readonly baking?: boolean
  }>(),
  { baking: false }
)

const emit = defineEmits<{
  'update:config': [patch: Partial<PhysicsSimConfig>]
  setLaunchTimeToCurrent: []
  resetObb: []
  bakeRigidBody: []
}>()

const { t } = useI18n()
const tp = (key: string, params?: Record<string, unknown>): string =>
  t(`studioEditor.modelAnim.physics.${key}`, params ?? {})
const advOpen = ref(false)

const arcSummaryText = computed(() => {
  const s = props.arcSolution
  if (!s) return ''
  return tp('arcSummary', {
    speed: s.launchSpeed.toFixed(1),
    elev: s.elevationDeg.toFixed(1),
    time: s.flightTimeSec.toFixed(2)
  })
})

function patchVec3(
  key: 'targetPos' | 'manualLinearVel' | 'initialAngularVel' | 'halfExtents' | 'centerOffset',
  axis: 0 | 1 | 2,
  val: number | null
): void {
  const next: [number, number, number] = [...props.config[key]]
  next[axis] = Number(val ?? 0)
  emit('update:config', {
    [key]: next,
    ...(key === 'halfExtents' || key === 'centerOffset' ? { customCollider: true } : {})
  })
}

const SLIDER_SPECS = [
  { key: 'restitution' as const, label: 'restitution', min: 0, max: 1, step: 0.05 },
  { key: 'friction' as const, label: 'friction', min: 0, max: 2, step: 0.05 },
  { key: 'linearDamping' as const, label: 'linearDamping', min: 0, max: 2, step: 0.02 },
  { key: 'angularDamping' as const, label: 'angularDamping', min: 0, max: 2, step: 0.02 },
  { key: 'posTolerance' as const, label: 'posTolerance', min: 0.02, max: 2, step: 0.02 },
  { key: 'rotToleranceDeg' as const, label: 'rotTolerance', min: 0.2, max: 10, step: 0.1 }
] as const
</script>

<template>
  <section class="phys-card">
    <div class="phys-row">
      <span class="phys-card__title">{{ tp('trajSectionTitle') }}</span>
      <label class="phys-inline">
        <span class="phys-lbl">{{ tp('ghostPreview') }}</span>
        <NSwitch
          size="small"
          :disabled="disabled"
          :value="config.ghostEnabled"
          @update:value="(v) => emit('update:config', { ghostEnabled: v })"
        />
      </label>
    </div>

    <div class="phys-row">
      <span class="phys-lbl" :title="tp('launchTimeLabel')">{{ tp('launchTimeLabel') }}</span>
      <div class="phys-inline">
        <NInputNumber
          size="tiny"
          class="phys-launch-num"
          :min="0"
          :step="0.05"
          :disabled="disabled"
          :value="config.launchTimeSec"
          @update:value="
            (v) => emit('update:config', { launchTimeSec: Math.max(0, Number(v ?? 0)) })
          "
        />
        <NButton
          size="tiny"
          quaternary
          :disabled="disabled"
          @click="emit('setLaunchTimeToCurrent')"
        >
          {{ tp('setLaunchTimeCurrent') }}
        </NButton>
      </div>
    </div>

    <div class="phys-seg">
      <NTabs
        type="segment"
        size="small"
        :value="config.launchMode"
        @update:value="(v) => emit('update:config', { launchMode: v as PhysicsLaunchMode })"
      >
        <NTab name="target_aim" :disabled="disabled">{{ tp('launchModeTarget') }}</NTab>
        <NTab name="velocity" :disabled="disabled">{{ tp('launchModeVelocity') }}</NTab>
      </NTabs>
    </div>

    <template v-if="config.launchMode === 'target_aim'">
      <div class="phys-row">
        <NButton
          size="tiny"
          :type="config.aimPickMode ? 'primary' : 'default'"
          :secondary="config.aimPickMode"
          class="phys-flex1"
          :disabled="disabled"
          @click="emit('update:config', { aimPickMode: !config.aimPickMode, ghostEnabled: true })"
        >
          <template #icon><Crosshair :size="12" /></template>
          {{ tp(config.aimPickMode ? 'pickingAimTarget' : 'pickAimTarget') }}
        </NButton>
      </div>
      <div class="phys-vec-row">
        <span class="phys-lbl">{{ tp('targetPosLabel') }}</span>
        <div class="phys-vec3">
          <NInputNumber
            v-for="ax in [0, 1, 2] as const"
            :key="ax"
            size="tiny"
            :show-button="false"
            :disabled="disabled"
            :value="config.targetPos[ax]"
            @update:value="(v) => patchVec3('targetPos', ax, v)"
          />
        </div>
      </div>
      <div class="phys-slider">
        <span class="phys-lbl" :title="tp('arcHeightOffset')">{{ tp('arcHeightOffset') }}</span>
        <NSlider
          :min="1"
          :max="96"
          :step="0.5"
          :disabled="disabled"
          :value="config.arcHeightOffset"
          @update:value="(v) => emit('update:config', { arcHeightOffset: Number(v) })"
        />
        <span class="phys-val">{{ config.arcHeightOffset.toFixed(1) }}</span>
      </div>
      <p v-if="arcSummaryText" class="phys-mono-note">{{ arcSummaryText }}</p>
      <p v-if="config.ghostEnabled" class="phys-hint">{{ tp('aimHint') }}</p>
    </template>

    <div v-else class="phys-vec-row">
      <span class="phys-lbl">{{ tp('linearVelLabel') }}</span>
      <div class="phys-vec3">
        <NInputNumber
          v-for="ax in [0, 1, 2] as const"
          :key="ax"
          size="tiny"
          :show-button="false"
          :disabled="disabled"
          :value="config.manualLinearVel[ax]"
          @update:value="(v) => patchVec3('manualLinearVel', ax, v)"
        />
      </div>
    </div>

    <div class="phys-grid2">
      <label class="phys-num-col">
        <span class="phys-lbl">{{ tp('gravityLabel') }}</span>
        <NInputNumber
          size="tiny"
          :step="16"
          :disabled="disabled"
          :value="config.gravityY"
          @update:value="
            (v) => emit('update:config', { gravityY: Number(v ?? DEFAULT_MC_GRAVITY_PX_S2) })
          "
        />
      </label>
      <label class="phys-num-col">
        <span class="phys-lbl">{{ tp('groundYLabel') }}</span>
        <NInputNumber
          size="tiny"
          :step="1"
          :disabled="disabled"
          :value="config.groundY"
          @update:value="(v) => emit('update:config', { groundY: Number(v ?? 0) })"
        />
      </label>
    </div>

    <div class="phys-inline">
      <NButton
        size="tiny"
        quaternary
        :disabled="disabled"
        @click="emit('update:config', { gravityY: DEFAULT_MC_GRAVITY_PX_S2 })"
      >
        {{ tp('gravityPresetMc') }}
      </NButton>
      <NButton
        size="tiny"
        quaternary
        :disabled="disabled"
        @click="emit('update:config', { gravityY: DEFAULT_EARTH_GRAVITY_PX_S2 })"
      >
        {{ tp('gravityPresetEarth') }}
      </NButton>
    </div>

    <button type="button" class="phys-adv-toggle" @click="advOpen = !advOpen">
      <ChevronDown v-if="advOpen" :size="13" />
      <ChevronRight v-else :size="13" />
      <span>{{ tp('advancedParams') }}</span>
    </button>

    <Transition name="nw-collapse" v-bind="collapseTransition">
      <div v-if="advOpen" class="phys-adv-body">
        <div class="phys-row">
          <NButton size="tiny" quaternary :disabled="disabled" @click="emit('resetObb')">
            <template #icon><RotateCcw :size="12" /></template>
            {{ tp('autoObbBtn') }}
          </NButton>
        </div>
        <div class="phys-vec-row">
          <span class="phys-lbl">{{ tp('halfExtentsLabel') }}</span>
          <div class="phys-vec3">
            <NInputNumber
              v-for="ax in [0, 1, 2] as const"
              :key="ax"
              size="tiny"
              :min="0.2"
              :show-button="false"
              :disabled="disabled"
              :value="config.halfExtents[ax]"
              @update:value="(v) => patchVec3('halfExtents', ax, v)"
            />
          </div>
        </div>
        <div v-for="sl in SLIDER_SPECS" :key="sl.key" class="phys-slider">
          <span class="phys-lbl" :title="tp(sl.label)">{{ tp(sl.label) }}</span>
          <NSlider
            :min="sl.min"
            :max="sl.max"
            :step="sl.step"
            :disabled="disabled"
            :value="config[sl.key]"
            @update:value="(v) => emit('update:config', { [sl.key]: Number(v) })"
          />
          <span class="phys-val">{{ config[sl.key].toFixed(2) }}</span>
        </div>
      </div>
    </Transition>

    <NButton
      size="small"
      type="primary"
      secondary
      :loading="baking"
      :disabled="disabled || !hasActiveClip || baking"
      @click="emit('bakeRigidBody')"
    >
      <template #icon><Sparkles :size="12" /></template>
      {{ tp('bakeRigidBtn') }}
    </NButton>
  </section>
</template>

<style scoped>
.phys-card,
.phys-adv-body,
.phys-vec-row,
.phys-num-col {
  display: flex;
  flex-direction: column;
  min-width: 0;
}
.phys-card {
  background: var(--nw-bg-raised);
  border: 1px solid var(--nw-border);
  border-radius: var(--nw-radius-sm);
  padding: var(--nw-sp-2) var(--nw-sp-3);
  gap: var(--nw-sp-2);
}
.phys-adv-body {
  gap: var(--nw-sp-2);
}
.phys-row,
.phys-inline {
  display: flex;
  align-items: center;
  min-width: 0;
  gap: var(--nw-sp-2);
}
.phys-row {
  justify-content: space-between;
  min-height: var(--nw-h-sm);
}
.phys-flex1 {
  flex: 1 1 auto;
  min-width: 0;
}
.phys-launch-num {
  width: 78px;
}
.phys-card__title {
  font-weight: 600;
  color: var(--nw-text-3);
}
.phys-seg {
  min-width: 0;
}
.phys-seg :deep(.n-tabs--segment-type .n-tabs-rail) {
  background-color: var(--nw-segment-inset);
}
.phys-seg :deep(.n-tabs-tab-wrapper) {
  flex: 0 1 auto;
  min-width: 0;
}
.phys-seg :deep(.n-tabs-tab__label) {
  overflow: hidden;
  text-overflow: ellipsis;
}
.phys-vec-row {
  gap: 3px;
}
.phys-vec3 {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: var(--nw-sp-1);
}
.phys-grid2 {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--nw-sp-2);
}
.phys-num-col {
  gap: 2px;
}
.phys-slider {
  display: grid;
  grid-template-columns: minmax(84px, 104px) minmax(0, 1fr) 40px;
  align-items: center;
  gap: var(--nw-sp-2);
  min-height: var(--nw-h-sm);
}
.phys-lbl,
.phys-val {
  color: var(--nw-text-2);
}
.phys-lbl {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.phys-val,
.phys-mono-note {
  font-family: var(--nw-mono);
  font-variant-numeric: tabular-nums;
}
.phys-val {
  text-align: right;
}
.phys-mono-note,
.phys-hint {
  margin: 0;
  color: var(--nw-text-3);
  word-break: break-word;
}
.phys-adv-toggle {
  display: inline-flex;
  align-items: center;
  gap: var(--nw-sp-1);
  border: none;
  background: transparent;
  padding: 2px 0;
  color: var(--nw-text-2);
  cursor: pointer;
  font-size: var(--nw-fs-xs);
}
.phys-adv-toggle:hover {
  color: var(--nw-text);
}
</style>
