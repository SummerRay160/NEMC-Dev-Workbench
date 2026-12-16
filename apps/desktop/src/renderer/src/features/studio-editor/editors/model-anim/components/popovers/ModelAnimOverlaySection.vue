<script setup lang="ts">
/** 动作叠层面板的草稿半透明虚影与物理模拟预览区块。 */
import { useI18n } from 'vue-i18n'
import { NButton, NSwitch } from 'naive-ui'
import { Columns2, Orbit } from 'lucide-vue-next'

withDefaults(
  defineProps<{
    readonly hasModel: boolean
    readonly physicsGhostEnabled: boolean
    readonly hasDraft?: boolean
    readonly draftOverlayVisible?: boolean
  }>(),
  { hasDraft: false, draftOverlayVisible: true }
)

const emit = defineEmits<{
  'update:physicsGhostEnabled': [enabled: boolean]
  'update:draftOverlayVisible': [visible: boolean]
  compareDraft: []
  openPhysicsSim: []
}>()

const { t } = useI18n()
</script>

<template>
  <div v-if="hasDraft" class="ma-ov-pop__sec">
    <div class="ma-ov-pop__head">
      <span class="ma-ov-pop__title">{{
        t('studioEditor.modelAnim.draftOverlay.sectionTitle')
      }}</span>
      <NButton size="small" secondary @click="emit('compareDraft')">
        <template #icon><Columns2 :size="12" /></template>
        {{ t('studioEditor.modelAnim.draftOverlay.compareBtn') }}
      </NButton>
    </div>
    <label class="ma-ov-pop__sw">
      <span>{{ t('studioEditor.modelAnim.draftOverlay.enableLabel') }}</span>
      <NSwitch
        size="small"
        :value="draftOverlayVisible"
        @update:value="(v) => emit('update:draftOverlayVisible', v)"
      />
    </label>
    <div class="ma-ov-pop__legend">
      <span class="ma-ov-pop__swatch">
        <i class="ma-ov-pop__chip ma-ov-pop__chip--draft" />
        {{ t('studioEditor.modelAnim.draftOverlay.legendLabel') }}
      </span>
    </div>
  </div>

  <div class="ma-ov-pop__sec">
    <div class="ma-ov-pop__head">
      <span class="ma-ov-pop__title">{{ t('studioEditor.modelAnim.physics.sectionTitle') }}</span>
      <NButton size="small" secondary :disabled="!hasModel" @click="emit('openPhysicsSim')">
        <template #icon><Orbit :size="12" /></template>
        {{ t('studioEditor.modelAnim.physics.openDrawer') }}
      </NButton>
    </div>
    <label class="ma-ov-pop__sw">
      <span>{{ t('studioEditor.modelAnim.physics.ghostPreview') }}</span>
      <NSwitch
        size="small"
        :disabled="!hasModel"
        :value="physicsGhostEnabled"
        @update:value="(v) => emit('update:physicsGhostEnabled', v)"
      />
    </label>
  </div>
</template>

<style scoped>
.ma-ov-pop__sec {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding-bottom: 8px;
  border-bottom: 1px solid var(--nw-border);
}
.ma-ov-pop__sec:last-child {
  padding-bottom: 0;
  border-bottom: none;
}
.ma-ov-pop__head,
.ma-ov-pop__sw {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-height: var(--nw-h-sm);
  color: var(--nw-text-2);
}
.ma-ov-pop__title {
  font-weight: 600;
  color: var(--nw-text-3);
}
.ma-ov-pop__legend {
  display: flex;
  align-items: center;
  gap: 12px;
  color: var(--nw-text-3);
}
.ma-ov-pop__swatch {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}
.ma-ov-pop__chip {
  width: 10px;
  height: 10px;
  border-radius: 2px;
  display: inline-block;
}
.ma-ov-pop__chip--draft {
  background: var(--nw-info);
  opacity: 0.65;
}
</style>
