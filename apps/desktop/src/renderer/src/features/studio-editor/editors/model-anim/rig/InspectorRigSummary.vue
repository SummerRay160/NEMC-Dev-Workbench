<script setup lang="ts">
/** 检查器内的骨架分类、IK 链与单段弯折状态摘要区块。 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { NButton, NTag } from 'naive-ui'
import { SlidersHorizontal } from 'lucide-vue-next'
import type { InspectorRigSummaryProps } from './rig-types'

const props = defineProps<{
  readonly summary: InspectorRigSummaryProps
}>()

const emit = defineEmits<{
  openRigSetup: []
}>()

const { t } = useI18n()
const tr = (key: string): string => t(`studioEditor.modelAnim.tools.${key}`)

const kindTagType = computed(() => (props.summary.skeletonKind === 'custom' ? 'default' : 'info'))
</script>

<template>
  <div class="rig-sum">
    <div class="field">
      <span class="field__label">{{ tr('rigSkeletonKind') }}</span>
      <NTag size="small" :type="kindTagType" :bordered="false">
        {{ tr(`rigKinds.${summary.skeletonKind}`) }}
      </NTag>
    </div>

    <div class="field">
      <span class="field__label">{{ tr('rigBoneCount') }}</span>
      <code class="rig-sum__mono">{{ summary.boneCount }}</code>
    </div>

    <div class="field">
      <span class="field__label">{{ tr('rigChainCount') }}</span>
      <code class="rig-sum__mono">{{ summary.ikChainCount }}</code>
    </div>

    <div class="field">
      <span class="field__label">{{ tr('rigLimitCount') }}</span>
      <code class="rig-sum__mono">{{ summary.jointLimitCount }}</code>
    </div>

    <div class="field">
      <span class="field__label">{{ tr('rigBendStatus') }}</span>
      <NTag
        size="small"
        :type="summary.bendEnabled && summary.bendApplied ? 'success' : 'default'"
        :bordered="false"
      >
        {{ summary.bendEnabled && summary.bendApplied ? tr('rigBendActive') : tr('rigBendOff') }}
      </NTag>
    </div>

    <div class="rig-sum__actions">
      <NButton size="small" secondary block @click="emit('openRigSetup')">
        <template #icon><SlidersHorizontal :size="13" /></template>
        {{ tr('rigSetupOpen') }}
      </NButton>
    </div>
  </div>
</template>

<style scoped>
.rig-sum {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.rig-sum__mono {
  font-family: var(--nw-mono);
  font-variant-numeric: tabular-nums;
  font-size: var(--nw-fs-xs);
  color: var(--nw-text);
}
.rig-sum__actions {
  padding-top: 2px;
}
</style>
