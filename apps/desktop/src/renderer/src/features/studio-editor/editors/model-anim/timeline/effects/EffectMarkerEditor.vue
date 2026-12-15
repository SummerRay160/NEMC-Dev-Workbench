<script setup lang="ts">
/** 音画事件标记内联编辑条：编辑时间、事件内容、粒子定位点/前置脚本与删除。 */
import { useI18n } from 'vue-i18n'
import { NButton, NInput, NInputNumber } from 'naive-ui'
import { Trash2 } from 'lucide-vue-next'
import type { EffectChannel, EffectKeyframe } from '@workbench/mc-model-anim-engine'

defineProps<{
  readonly channel: EffectChannel
  readonly marker: EffectKeyframe
}>()

const emit = defineEmits<{
  patch: [patch: Partial<EffectKeyframe>]
  delete: []
}>()

const { t } = useI18n()

function channelLabel(ch: EffectChannel): string {
  if (ch === 'sound') return t('studioEditor.modelAnim.timeline.effectSound')
  if (ch === 'particle') return t('studioEditor.modelAnim.timeline.effectParticle')
  return t('studioEditor.modelAnim.timeline.effectTimeline')
}
</script>

<template>
  <div class="ef-edit">
    <span class="ef-edit__tag">{{ channelLabel(channel) }}</span>
    <NInputNumber
      size="small"
      class="ef-edit__time"
      :value="marker.time"
      :min="0"
      :step="0.05"
      @update:value="(v) => emit('patch', { time: Math.max(0, Number(v ?? 0)) })"
    />
    <NInput
      size="small"
      class="ef-edit__val"
      :value="marker.effect"
      :placeholder="t('studioEditor.modelAnim.timeline.markerEffectPlaceholder')"
      @update:value="(v) => emit('patch', { effect: v })"
    />
    <NInput
      v-if="channel === 'particle'"
      size="small"
      class="ef-edit__loc"
      :value="marker.locator ?? ''"
      :placeholder="t('studioEditor.modelAnim.timeline.markerLocatorPlaceholder')"
      @update:value="(v) => emit('patch', { locator: v || undefined })"
    />
    <NInput
      v-if="channel === 'particle'"
      size="small"
      class="ef-edit__loc"
      :value="marker.preEffectScript ?? ''"
      :placeholder="t('studioEditor.modelAnim.timeline.markerScriptPlaceholder')"
      @update:value="(v) => emit('patch', { preEffectScript: v || undefined })"
    />
    <NButton
      size="small"
      quaternary
      class="ef-edit__del"
      :aria-label="t('studioEditor.modelAnim.timeline.deleteMarker')"
      @click="emit('delete')"
    >
      <template #icon><Trash2 :size="12" /></template>
    </NButton>
  </div>
</template>

<style scoped>
.ef-edit {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 4px 6px;
  border: 1px solid var(--nw-border);
  border-radius: var(--nw-radius-sm);
  background: var(--nw-bg-raised);
}
.ef-edit__tag {
  font-family: var(--nw-mono);
  font-size: var(--nw-fs-xs);
  color: var(--nw-text-2);
  padding: 1px 6px;
  border-radius: var(--nw-radius-sm);
  background: var(--nw-bg-panel);
  border: 1px solid var(--nw-border);
  flex-shrink: 0;
}
.ef-edit__time {
  width: 74px;
  flex-shrink: 0;
}
.ef-edit__val {
  flex: 1;
  min-width: 80px;
}
.ef-edit__loc {
  flex: 0.7;
  min-width: 64px;
}
.ef-edit__del {
  width: 22px;
  height: 22px;
  padding: 0;
  flex-shrink: 0;
}
</style>
