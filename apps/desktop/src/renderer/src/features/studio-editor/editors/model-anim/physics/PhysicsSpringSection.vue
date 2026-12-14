<script setup lang="ts">
/** 物理面板中的次级弹簧链（披风/发饰/尾巴）参数调节、虚影预览与烘焙区块。 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { NButton, NInputNumber, NSelect, NSlider, NSwitch, type SelectOption } from 'naive-ui'
import { Wind } from 'lucide-vue-next'
import type { RigSecondarySpringChain } from '@workbench/mc-model-anim-engine'
import type { PhysicsSimConfig } from '../composables/use-physics-sim'
import { renderRigMarqueeLabel } from '../rig/rig-drawer-constants'

const props = withDefaults(
  defineProps<{
    readonly config: PhysicsSimConfig
    readonly chains: readonly RigSecondarySpringChain[]
    readonly activeChain: RigSecondarySpringChain | null
    readonly hasActiveClip: boolean
    readonly disabled: boolean
    readonly baking?: boolean
  }>(),
  { baking: false }
)

const emit = defineEmits<{
  'update:config': [patch: Partial<PhysicsSimConfig>]
  bakeSpring: []
}>()

const { t } = useI18n()
const tp = (key: string): string => t(`studioEditor.modelAnim.physics.${key}`)

const chainOptions = computed<SelectOption[]>(() =>
  props.chains.map((c) => ({
    label: `${c.rootBoneName} (${c.boneNames.length})`,
    value: c.id
  }))
)

function patchWind(axis: 0 | 1 | 2, val: number | null): void {
  const next: [number, number, number] = [...props.config.windVec]
  next[axis] = Number(val ?? 0)
  emit('update:config', { windVec: next })
}

const SPRING_SLIDERS = [
  { key: 'stiffness' as const, label: 'springStiffness', min: 0.05, max: 1, step: 0.05 },
  { key: 'damping' as const, label: 'springDamping', min: 0.05, max: 1, step: 0.05 },
  { key: 'gravityScale' as const, label: 'springGravityScale', min: -2, max: 3, step: 0.1 },
  { key: 'maxAngleDeg' as const, label: 'springMaxAngle', min: 5, max: 120, step: 5 },
  { key: 'springToleranceDeg' as const, label: 'springTolerance', min: 0.1, max: 5, step: 0.1 }
] as const
</script>

<template>
  <section class="phys-card">
    <div class="phys-row">
      <span class="phys-card__title" :title="tp('springSectionTitle')">{{
        tp('springSectionTitle')
      }}</span>
      <label class="phys-inline">
        <span class="phys-lbl">{{ tp('springGhostPreview') }}</span>
        <NSwitch
          size="small"
          :disabled="disabled || !activeChain"
          :value="config.springGhostEnabled"
          @update:value="(v) => emit('update:config', { springGhostEnabled: v })"
        />
      </label>
    </div>

    <template v-if="chains.length > 0">
      <div class="phys-field">
        <span class="phys-lbl">{{ tp('springChain') }}</span>
        <NSelect
          size="small"
          :disabled="disabled"
          :value="activeChain?.id ?? null"
          :options="chainOptions"
          :consistent-menu-width="false"
          :render-label="renderRigMarqueeLabel"
          @update:value="(v) => emit('update:config', { selectedChainId: v ? String(v) : '' })"
        />
      </div>
      <div v-for="sl in SPRING_SLIDERS" :key="sl.key" class="phys-slider">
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
      <div class="phys-vec-row">
        <span class="phys-lbl">{{ tp('springWindLabel') }}</span>
        <div class="phys-vec3">
          <NInputNumber
            v-for="ax in [0, 1, 2] as const"
            :key="ax"
            size="tiny"
            :step="8"
            :show-button="false"
            :disabled="disabled"
            :value="config.windVec[ax]"
            @update:value="(v) => patchWind(ax, v)"
          />
        </div>
      </div>
      <NButton
        size="small"
        secondary
        :loading="baking"
        :disabled="disabled || !hasActiveClip || !activeChain || baking"
        @click="emit('bakeSpring')"
      >
        <template #icon><Wind :size="12" /></template>
        {{ tp('bakeSpringBtn') }}
      </NButton>
    </template>
    <p v-else class="phys-muted">{{ tp('noSpringChains') }}</p>
  </section>
</template>

<style scoped>
.phys-card,
.phys-vec-row {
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
.phys-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  min-width: 0;
  min-height: var(--nw-h-sm);
  gap: var(--nw-sp-2);
}
.phys-inline {
  display: flex;
  align-items: center;
  flex: 0 0 auto;
  white-space: nowrap;
  gap: var(--nw-sp-2);
}
.phys-inline .phys-lbl {
  overflow: visible;
  text-overflow: clip;
}
.phys-card__title {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 600;
  color: var(--nw-text-3);
}
.phys-field {
  display: grid;
  grid-template-columns: 80px minmax(0, 1fr);
  align-items: center;
  gap: var(--nw-sp-2);
}
.phys-slider {
  display: grid;
  grid-template-columns: minmax(84px, 104px) minmax(0, 1fr) 40px;
  align-items: center;
  gap: var(--nw-sp-2);
  min-height: var(--nw-h-sm);
}
.phys-vec-row {
  gap: 3px;
}
.phys-vec3 {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: var(--nw-sp-1);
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
.phys-val {
  font-family: var(--nw-mono);
  font-variant-numeric: tabular-nums;
  text-align: right;
}
.phys-muted {
  margin: 0;
  color: var(--nw-text-3);
}
</style>
