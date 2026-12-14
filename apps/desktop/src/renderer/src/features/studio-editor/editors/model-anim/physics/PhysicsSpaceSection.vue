<script setup lang="ts">
/** 物理面板中的变换空间切换（Local / World / Parent Override）与区间锁定烘焙区块。 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { NButton, NInputNumber, NSelect, NTab, NTabs, NTag, type SelectOption } from 'naive-ui'
import { ArrowLeftRight, Lock } from 'lucide-vue-next'
import type { Vec3 } from '@workbench/mc-model-anim-engine'
import type { PhysicsSimConfig, PhysicsSpaceKind } from '../composables/use-physics-sim'
import { renderRigMarqueeLabel } from '../rig/rig-drawer-constants'

const props = defineProps<{
  readonly config: PhysicsSimConfig
  readonly boneOptions: readonly SelectOption[]
  readonly hasActiveClip: boolean
  readonly disabled: boolean
  readonly lastSpaceResult: { readonly position: Vec3; readonly rotationDeg: Vec3 } | null
}>()

const emit = defineEmits<{
  'update:config': [patch: Partial<PhysicsSimConfig>]
  switchSpace: [space: PhysicsSpaceKind]
  bakeSpaceRange: []
}>()

const { t } = useI18n()
const tp = (key: string, params?: Record<string, unknown>): string =>
  t(`studioEditor.modelAnim.physics.${key}`, params ?? {})

const parentBoneOptions = computed<SelectOption[]>(() =>
  props.boneOptions.filter((o) => String(o.value) !== props.config.selectedBoneName)
)

const activeSpaceLabel = computed(() => {
  const s = props.config.activeSpace
  if (s === 'world') return tp('spaceWorld')
  if (s === 'parent_override')
    return props.config.activeParentOverrideBone
      ? `${tp('spaceParentOverride')}: ${props.config.activeParentOverrideBone}`
      : tp('spaceParentOverride')
  return tp('spaceLocal')
})

const switchDisabled = computed(() => {
  const c = props.config
  if (props.disabled || !props.hasActiveClip) return true
  if (c.targetSpace === 'parent_override' && !c.parentOverrideBone) return true
  return (
    c.targetSpace === c.activeSpace &&
    (c.targetSpace !== 'parent_override' || c.parentOverrideBone === c.activeParentOverrideBone)
  )
})

const readoutText = computed(() => {
  const r = props.lastSpaceResult
  if (!r) return ''
  return tp('spaceReadout', {
    px: r.position[0].toFixed(2),
    py: r.position[1].toFixed(2),
    pz: r.position[2].toFixed(2),
    rx: r.rotationDeg[0].toFixed(1),
    ry: r.rotationDeg[1].toFixed(1),
    rz: r.rotationDeg[2].toFixed(1)
  })
})
</script>

<template>
  <section class="phys-card">
    <div class="phys-row">
      <span class="phys-card__title">{{ tp('spaceSectionTitle') }}</span>
      <NTag
        size="tiny"
        :bordered="false"
        :type="config.activeSpace === 'local' ? 'default' : 'info'"
      >
        {{ tp('activeSpaceTag', { space: activeSpaceLabel }) }}
      </NTag>
    </div>
    <div class="phys-seg">
      <NTabs
        type="segment"
        size="small"
        :value="config.targetSpace"
        @update:value="(v) => emit('update:config', { targetSpace: v as PhysicsSpaceKind })"
      >
        <NTab name="local" :disabled="disabled">{{ tp('spaceLocal') }}</NTab>
        <NTab name="world" :disabled="disabled">{{ tp('spaceWorld') }}</NTab>
        <NTab name="parent_override" :disabled="disabled">{{ tp('spaceParentOverride') }}</NTab>
      </NTabs>
    </div>
    <div
      v-if="config.targetSpace === 'parent_override' || config.activeSpace === 'parent_override'"
      class="phys-field"
    >
      <span class="phys-lbl" :title="tp('parentOverrideBone')">{{ tp('parentOverrideBone') }}</span>
      <NSelect
        size="small"
        filterable
        :disabled="disabled"
        :value="config.parentOverrideBone || null"
        :options="[...parentBoneOptions]"
        :placeholder="tp('parentOverridePlaceholder')"
        :consistent-menu-width="false"
        :render-label="renderRigMarqueeLabel"
        @update:value="(v) => emit('update:config', { parentOverrideBone: v ? String(v) : '' })"
      />
    </div>
    <div class="phys-grid2">
      <label class="phys-num-col">
        <span class="phys-lbl">{{ tp('rangeStart') }}</span>
        <NInputNumber
          size="small"
          :min="0"
          :max="600"
          :step="0.05"
          :disabled="disabled"
          :value="config.rangeStart"
          @update:value="(v) => emit('update:config', { rangeStart: Number(v ?? 0) })"
        />
      </label>
      <label class="phys-num-col">
        <span class="phys-lbl">{{ tp('rangeEnd') }}</span>
        <NInputNumber
          size="small"
          :min="0"
          :max="600"
          :step="0.05"
          :disabled="disabled"
          :value="config.rangeEnd"
          @update:value="(v) => emit('update:config', { rangeEnd: Number(v ?? 1) })"
        />
      </label>
    </div>
    <div class="phys-actions">
      <NButton
        size="tiny"
        secondary
        class="phys-act"
        :disabled="switchDisabled"
        @click="emit('switchSpace', config.targetSpace)"
      >
        <template #icon><ArrowLeftRight :size="12" /></template>
        {{ tp('switchPreservePose') }}
      </NButton>
      <NButton
        size="tiny"
        secondary
        class="phys-act"
        :disabled="
          disabled ||
          !hasActiveClip ||
          (config.targetSpace === 'parent_override' && !config.parentOverrideBone)
        "
        @click="emit('bakeSpaceRange')"
      >
        <template #icon><Lock :size="12" /></template>
        {{ tp('bakeSpaceRange') }}
      </NButton>
    </div>
    <p v-if="readoutText" class="phys-mono-note">{{ readoutText }}</p>
  </section>
</template>

<style scoped>
.phys-card {
  display: flex;
  flex-direction: column;
  min-width: 0;
  background: var(--nw-bg-raised);
  border: 1px solid var(--nw-border);
  border-radius: var(--nw-radius-sm);
  padding: var(--nw-sp-2) var(--nw-sp-3);
  gap: var(--nw-sp-2);
}
.phys-row,
.phys-actions {
  display: flex;
  align-items: center;
  min-width: 0;
  gap: var(--nw-sp-2);
}
.phys-row {
  justify-content: space-between;
  min-height: var(--nw-h-sm);
}
.phys-actions {
  flex-wrap: wrap;
}
.phys-act {
  flex: 1 1 auto;
  min-width: 0;
}
.phys-card__title {
  font-weight: 600;
  color: var(--nw-text-3);
}
.phys-seg {
  min-width: 0;
  width: 100%;
}
.phys-seg :deep(.n-tabs--segment-type .n-tabs-rail) {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  width: 100%;
  padding: 2px;
  background-color: var(--nw-segment-inset);
}
.phys-seg :deep(.n-tabs-tab-wrapper) {
  min-width: 0;
  width: 100%;
}
.phys-seg :deep(.n-tabs-tab) {
  min-width: 0;
  width: 100%;
  padding: 4px 4px;
  justify-content: center;
}
.phys-seg :deep(.n-tabs-tab__label) {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: var(--nw-fs-xs);
}
.phys-field {
  display: grid;
  grid-template-columns: 80px minmax(0, 1fr);
  align-items: center;
  gap: var(--nw-sp-2);
}
.phys-grid2 {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--nw-sp-2);
}
.phys-num-col {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.phys-lbl {
  color: var(--nw-text-2);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.phys-mono-note {
  margin: 0;
  font-family: var(--nw-mono);
  font-variant-numeric: tabular-nums;
  color: var(--nw-text-3);
  word-break: break-word;
}
</style>
