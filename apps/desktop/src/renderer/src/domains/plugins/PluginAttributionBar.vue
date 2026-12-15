<script setup lang="ts">
/** 不可移除的插件宿主归属栏：在声明式与沙箱视图顶部展示插件来源与信任等级。 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { Puzzle } from 'lucide-vue-next'
import { NTag } from 'naive-ui'
import type { PluginTrustLevel } from '@workbench/plugin-contract'
import type { PluginInstallSourceKind } from '../../../../shared/dto/plugins'
import MarqueeText from '../../components/base/MarqueeText.vue'

const props = withDefaults(
  defineProps<{
    pluginName: string
    viewTitle?: string
    trustLevel: PluginTrustLevel
    sourceKind?: PluginInstallSourceKind
    embedded?: boolean
  }>(),
  {
    viewTitle: '',
    sourceKind: undefined,
    embedded: false
  }
)

const { t } = useI18n()

const trustTagType = computed<'success' | 'info' | 'warning' | 'default'>(() => {
  if (props.trustLevel === 'official') return 'success'
  if (props.trustLevel === 'verified') return 'info'
  if (props.trustLevel === 'community') return 'warning'
  return 'default'
})

const singleBadge = computed(() =>
  props.sourceKind === 'dev-dir'
    ? { label: t('plugins.sourceKind.devDir'), type: 'default' as const }
    : { label: t(`plugins.trust.${props.trustLevel}`), type: trustTagType.value }
)
</script>

<template>
  <div class="attribution-bar" :class="{ 'is-embedded': embedded }">
    <div class="attribution-bar__left">
      <Puzzle :size="13" class="attribution-bar__icon" />
      <MarqueeText
        class="attribution-bar__label"
        :text="t('plugins.attribution.prefix', { name: pluginName })"
      />
      <template v-if="viewTitle">
        <span class="attribution-bar__sep" aria-hidden="true">/</span>
        <MarqueeText class="attribution-bar__view" :text="viewTitle" />
      </template>
      <NTag size="tiny" :bordered="false" :type="singleBadge.type" class="attribution-bar__tag">
        {{ singleBadge.label }}
      </NTag>
    </div>
    <div v-if="$slots.actions" class="attribution-bar__actions">
      <slot name="actions" />
    </div>
  </div>
</template>

<style scoped>
.attribution-bar {
  position: relative;
  z-index: 2;
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--nw-sp-2);
  min-height: 36px;
  padding: 4px var(--nw-sp-4);
  border-bottom: 1px solid var(--nw-border);
  background: var(--nw-bg-raised);
  user-select: none;
}

.attribution-bar.is-embedded {
  min-height: 32px;
  padding: 4px var(--nw-sp-5);
  background: transparent;
}

.attribution-bar__left {
  display: flex;
  align-items: center;
  gap: 6px;
  flex: 1;
  min-width: 0;
}

.attribution-bar__icon {
  flex: none;
  color: var(--nw-primary-hover);
}

.attribution-bar__label {
  flex: 0 1 auto;
  max-width: 100%;
  font-size: var(--nw-fs-xs);
  font-weight: 600;
  color: var(--nw-text-2);
}

.attribution-bar__sep {
  flex: none;
  font-size: var(--nw-fs-xs);
  color: var(--nw-text-3);
  opacity: 0.6;
}

.attribution-bar__view {
  flex: 0 1 auto;
  max-width: 100%;
  font-size: var(--nw-fs-xs);
  color: var(--nw-text-3);
}

.attribution-bar__tag {
  flex: none;
}

.attribution-bar__actions {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  flex: none;
}
</style>
