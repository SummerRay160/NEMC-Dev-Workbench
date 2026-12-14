<script setup lang="ts">
/** 动作草稿状态横幅：展示提案摘要、底稿变动告警，并提供叠影开关、视觉对比、丢弃与应用操作。 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { NButton, NTag, NTooltip } from 'naive-ui'
import { Check, Columns2, Eye, EyeOff, Layers, X } from 'lucide-vue-next'
import type { ModelAnimDraftComparison } from '../../../../../../../shared/dto/studio-editor'
import MarqueeText from '../../../../../components/base/MarqueeText.vue'

const props = withDefaults(
  defineProps<{
    readonly comparison: ModelAnimDraftComparison | null
    readonly overlayVisible: boolean
    readonly applying?: boolean
  }>(),
  { applying: false }
)

const emit = defineEmits<{
  'update:overlayVisible': [visible: boolean]
  compare: []
  apply: []
  discard: []
}>()

const { t } = useI18n()
const tb = (key: string, params?: Record<string, unknown>): string =>
  t(`studioEditor.modelAnim.draftBanner.${key}`, params ?? {})

const summaryText = computed(() => {
  const s = props.comparison?.summary
  if (!s) return props.comparison?.draftLabel || tb('badge')
  const deltaNum = s.keyframeDelta
  const delta = deltaNum >= 0 ? `+${deltaNum}` : `${deltaNum}`
  if (s.affectedClips.length > 0) {
    return tb('summaryClips', { clips: s.affectedClips.join(', '), delta })
  }
  return tb('summaryGeneric', { n: Math.abs(deltaNum) })
})
</script>

<template>
  <div
    v-if="comparison?.hasDraft"
    class="ma-draft-banner"
    :class="{ 'is-base-changed': comparison.baseChanged }"
  >
    <div class="ma-draft-banner__info">
      <NTag size="small" type="info" :bordered="false" class="ma-draft-banner__tag">
        <template #icon><Layers :size="12" /></template>
        {{ tb('badge') }}
      </NTag>
      <NTag
        v-if="comparison.baseChanged"
        size="small"
        type="warning"
        :bordered="false"
        class="ma-draft-banner__tag"
      >
        {{ tb('baseChanged') }}
      </NTag>
      <MarqueeText class="ma-draft-banner__summary" :text="summaryText" :title="summaryText" />
    </div>

    <div class="ma-draft-banner__actions">
      <NTooltip>
        <template #trigger>
          <NButton
            size="small"
            type="info"
            :secondary="overlayVisible"
            :quaternary="!overlayVisible"
            @click="emit('update:overlayVisible', !overlayVisible)"
          >
            <template #icon>
              <Eye v-if="overlayVisible" :size="13" />
              <EyeOff v-else :size="13" />
            </template>
            {{ tb(overlayVisible ? 'overlayHide' : 'overlayShow') }}
          </NButton>
        </template>
        {{ tb(overlayVisible ? 'overlayHide' : 'overlayShow') }}
      </NTooltip>
      <NButton size="small" secondary @click="emit('compare')">
        <template #icon><Columns2 :size="13" /></template>
        {{ tb('compare') }}
      </NButton>
      <NButton size="small" quaternary :disabled="applying" @click="emit('discard')">
        <template #icon><X :size="13" /></template>
        {{ tb('discard') }}
      </NButton>
      <NButton size="small" type="primary" :loading="applying" @click="emit('apply')">
        <template #icon><Check :size="13" /></template>
        {{ tb('apply') }}
      </NButton>
    </div>
  </div>
</template>

<style scoped>
.ma-draft-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: var(--nw-sp-1) var(--nw-sp-2);
  min-height: var(--nw-h-md);
  padding: var(--nw-sp-1) var(--nw-sp-3);
  flex-shrink: 0;
  min-width: 0;
  background: var(--nw-info-soft);
  border-bottom: 1px solid color-mix(in srgb, var(--nw-info) 38%, var(--nw-border));
}
.ma-draft-banner.is-base-changed {
  border-bottom-color: color-mix(in srgb, var(--nw-warning) 50%, var(--nw-border));
}
.ma-draft-banner__info {
  display: flex;
  align-items: center;
  gap: var(--nw-sp-2);
  flex: 1 1 180px;
  min-width: 0;
  overflow: hidden;
}
.ma-draft-banner__tag {
  flex-shrink: 0;
}
.ma-draft-banner__summary {
  flex: 1 1 0%;
  min-width: 0;
  font-size: var(--nw-fs-xs);
  color: var(--nw-text);
}
.ma-draft-banner__actions {
  display: flex;
  align-items: center;
  gap: var(--nw-sp-1);
  flex: 0 0 auto;
  margin-left: auto;
  flex-wrap: nowrap;
}
</style>
