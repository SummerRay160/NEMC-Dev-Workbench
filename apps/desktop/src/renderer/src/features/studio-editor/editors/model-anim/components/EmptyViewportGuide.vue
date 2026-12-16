<script setup lang="ts">
/** 空视口交互引导卡片：在无几何体节点时提供选择项目模型、内置玩家人偶与外部只读导入入口。 */
import { useI18n } from 'vue-i18n'
import { NButton } from 'naive-ui'
import { Box, FolderOpen, Layers, User } from 'lucide-vue-next'

withDefaults(
  defineProps<{
    readonly loading?: boolean
  }>(),
  { loading: false }
)

const emit = defineEmits<{
  pickProject: []
  useBuiltin: [variant: 'steve' | 'alex']
  importExternal: []
}>()

const { t } = useI18n()
</script>

<template>
  <div class="evg-wrap">
    <div class="evg-card">
      <div class="evg-head">
        <span class="evg-head__ico"><Box :size="18" /></span>
        <div class="evg-head__copy">
          <div class="evg-head__title">
            {{ t('studioEditor.modelAnim.previewRig.emptyGuideTitle') }}
          </div>
          <div class="evg-head__desc">
            {{ t('studioEditor.modelAnim.previewRig.emptyGuideDesc') }}
          </div>
        </div>
      </div>

      <div class="evg-actions">
        <NButton
          size="medium"
          type="primary"
          :disabled="loading"
          class="evg-btn"
          @click="emit('pickProject')"
        >
          <template #icon><FolderOpen :size="15" /></template>
          {{ t('studioEditor.modelAnim.previewRig.emptyPickProject') }}
        </NButton>

        <div class="evg-split">
          <NButton
            size="medium"
            secondary
            :loading="loading"
            class="evg-split__btn"
            @click="emit('useBuiltin', 'steve')"
          >
            <template #icon><User :size="15" /></template>
            {{ t('studioEditor.modelAnim.previewRig.emptyUseBuiltin', { variant: 'Steve' }) }}
          </NButton>
          <NButton
            size="medium"
            secondary
            :loading="loading"
            class="evg-split__btn"
            @click="emit('useBuiltin', 'alex')"
          >
            <template #icon><User :size="15" /></template>
            {{ t('studioEditor.modelAnim.previewRig.emptyUseBuiltin', { variant: 'Alex' }) }}
          </NButton>
        </div>

        <NButton
          size="medium"
          secondary
          :loading="loading"
          class="evg-btn"
          @click="emit('importExternal')"
        >
          <template #icon><Layers :size="15" /></template>
          {{ t('studioEditor.modelAnim.previewRig.emptyImportExternal') }}
        </NButton>
      </div>
    </div>
  </div>
</template>

<style scoped>
.evg-wrap {
  position: absolute;
  inset: 0;
  z-index: 4;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: var(--nw-sp-4);
  pointer-events: none;
}
.evg-card {
  pointer-events: auto;
  width: min(380px, 100%);
  max-height: 100%;
  overflow-y: auto;
  background: var(--nw-bg-overlay);
  border: 1px solid var(--nw-border-strong);
  border-radius: var(--nw-radius-lg);
  box-shadow: 0 8px 24px var(--nw-shadow);
  padding: var(--nw-sp-4);
  display: flex;
  flex-direction: column;
  gap: var(--nw-sp-3);
}
.evg-head {
  display: flex;
  align-items: flex-start;
  gap: 10px;
}
.evg-head__ico {
  width: 32px;
  height: 32px;
  border-radius: var(--nw-radius-md);
  background: var(--nw-primary-soft);
  color: var(--nw-primary);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}
.evg-head__copy {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.evg-head__title {
  font-size: var(--nw-fs-md);
  font-weight: 600;
  color: var(--nw-text);
  line-height: 1.3;
}
.evg-head__desc {
  font-size: var(--nw-fs-xs);
  color: var(--nw-text-2);
  line-height: 1.45;
}
.evg-actions {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.evg-btn {
  width: 100%;
}
.evg-split {
  display: flex;
  gap: 8px;
}
.evg-split__btn {
  flex: 1;
  min-width: 0;
}
</style>
