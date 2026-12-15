<script setup lang="ts">
/** 变换空间与步进吸附浮层：切换世界/局部/骨骼空间与 4 档吸附步进。 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { NButton, NPopover, NTab, NTabs } from 'naive-ui'
import { ChevronDown } from 'lucide-vue-next'
import type { GizmoSpace } from '../../rendering/types'

const props = defineProps<{
  readonly gizmoSpace: GizmoSpace
  readonly gizmoSnap: number
}>()

const emit = defineEmits<{
  'update:gizmoSpace': [space: GizmoSpace]
  'update:gizmoSnap': [step: number]
}>()

const { t } = useI18n()

const spaceOpts = computed(() => [
  { label: t('studioEditor.modelAnim.toolbar.spaceGlobal'), value: 'global' },
  { label: t('studioEditor.modelAnim.toolbar.spaceLocal'), value: 'local' },
  { label: t('studioEditor.modelAnim.toolbar.spaceBone'), value: 'bone' }
])

const snapSteps = [1, 0.25, 0.1, 0.01] as const

const spaceSummary = computed(() => {
  const spaceName =
    props.gizmoSpace === 'local'
      ? t('studioEditor.modelAnim.toolbar.spaceLocal')
      : props.gizmoSpace === 'bone'
        ? t('studioEditor.modelAnim.toolbar.spaceBone')
        : t('studioEditor.modelAnim.toolbar.spaceGlobal')
  return t('studioEditor.modelAnim.toolbar.spaceShort', {
    space: spaceName,
    step: props.gizmoSnap
  })
})
</script>

<template>
  <NPopover trigger="click" placement="bottom" :width="248">
    <template #trigger>
      <NButton size="small" secondary class="ma-space-btn">
        <span>{{ spaceSummary }}</span>
        <ChevronDown :size="12" class="ma-space-btn__chev" />
      </NButton>
    </template>
    <div class="ma-space-pop">
      <div class="ma-space-pop__sec">
        <span class="ma-space-pop__lbl">{{ t('studioEditor.modelAnim.toolbar.spaceLabel') }}</span>
        <NTabs
          type="segment"
          size="small"
          :value="gizmoSpace"
          @update:value="(v) => emit('update:gizmoSpace', v as GizmoSpace)"
        >
          <NTab v-for="s in spaceOpts" :key="s.value" :name="s.value">{{ s.label }}</NTab>
        </NTabs>
      </div>
      <div class="ma-space-pop__sec">
        <span class="ma-space-pop__lbl">{{ t('studioEditor.modelAnim.toolbar.snapTitle') }}</span>
        <NTabs
          type="segment"
          size="small"
          :value="String(gizmoSnap)"
          @update:value="(v) => emit('update:gizmoSnap', Number(v))"
        >
          <NTab v-for="step in snapSteps" :key="step" :name="String(step)">{{ step }}</NTab>
        </NTabs>
      </div>
      <p class="ma-space-pop__hint">{{ t('studioEditor.modelAnim.toolbar.snapHint') }}</p>
    </div>
  </NPopover>
</template>

<style scoped>
.ma-space-btn {
  flex-shrink: 0;
  font-family: var(--nw-mono);
  font-size: var(--nw-fs-xs);
}
.ma-space-btn__chev {
  margin-left: 4px;
  opacity: 0.75;
}
.ma-space-pop {
  display: flex;
  flex-direction: column;
  gap: 10px;
  font-size: var(--nw-fs-xs);
}
.ma-space-pop :deep(.n-tabs--segment-type .n-tabs-rail) {
  background-color: var(--nw-segment-inset);
}
.ma-space-pop__sec {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.ma-space-pop__lbl {
  font-weight: 600;
  color: var(--nw-text-3);
}
.ma-space-pop__hint {
  margin: 0;
  color: var(--nw-text-3);
  font-size: var(--nw-fs-xs);
}
</style>
