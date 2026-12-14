<script setup lang="ts">
/** 摄影表动作工具条：帧对齐开关、关键帧复制粘贴、微调平移、缩放、书签与循环区间切换。 */
import { useI18n } from 'vue-i18n'
import { NButton, NTooltip } from 'naive-ui'
import {
  BookmarkPlus,
  ChevronLeft,
  ChevronRight,
  ClipboardCopy,
  ClipboardPaste,
  Magnet,
  Maximize2,
  Minimize2,
  Repeat
} from 'lucide-vue-next'

defineProps<{
  readonly snapEnabled: boolean
  readonly canPaste: boolean
  readonly loopEnabled: boolean
}>()

const emit = defineEmits<{
  'update:snapEnabled': [enabled: boolean]
  copy: []
  paste: []
  shift: [sign: -1 | 1]
  scale: [factor: number]
  addBookmark: []
  toggleLoopRange: []
}>()

const { t } = useI18n()
</script>

<template>
  <div class="ds__toolbar">
    <NTooltip>
      <template #trigger>
        <NButton
          size="small"
          :type="snapEnabled ? 'primary' : 'default'"
          :secondary="snapEnabled"
          :quaternary="!snapEnabled"
          class="ds__icon"
          :aria-label="t('studioEditor.modelAnim.timeline.snapToggle')"
          @click="emit('update:snapEnabled', !snapEnabled)"
        >
          <template #icon><Magnet :size="13" /></template>
        </NButton>
      </template>
      {{ t('studioEditor.modelAnim.timeline.snapToggle') }}
    </NTooltip>
    <NTooltip>
      <template #trigger>
        <NButton size="small" quaternary class="ds__icon" @click="emit('copy')">
          <template #icon><ClipboardCopy :size="13" /></template>
        </NButton>
      </template>
      {{ t('studioEditor.modelAnim.timeline.copyKeyframes') }}
    </NTooltip>
    <NTooltip>
      <template #trigger>
        <NButton
          size="small"
          quaternary
          class="ds__icon"
          :disabled="!canPaste"
          @click="emit('paste')"
        >
          <template #icon><ClipboardPaste :size="13" /></template>
        </NButton>
      </template>
      {{ t('studioEditor.modelAnim.timeline.pasteKeyframes') }}
    </NTooltip>
    <NTooltip>
      <template #trigger>
        <NButton size="small" quaternary class="ds__icon" @click="emit('shift', -1)">
          <template #icon><ChevronLeft :size="13" /></template>
        </NButton>
      </template>
      {{ t('studioEditor.modelAnim.timeline.shiftEarlier') }}
    </NTooltip>
    <NTooltip>
      <template #trigger>
        <NButton size="small" quaternary class="ds__icon" @click="emit('shift', 1)">
          <template #icon><ChevronRight :size="13" /></template>
        </NButton>
      </template>
      {{ t('studioEditor.modelAnim.timeline.shiftLater') }}
    </NTooltip>
    <NTooltip>
      <template #trigger>
        <NButton size="small" quaternary class="ds__icon" @click="emit('scale', 0.8)">
          <template #icon><Minimize2 :size="13" /></template>
        </NButton>
      </template>
      {{ t('studioEditor.modelAnim.timeline.scaleShrink') }}
    </NTooltip>
    <NTooltip>
      <template #trigger>
        <NButton size="small" quaternary class="ds__icon" @click="emit('scale', 1.25)">
          <template #icon><Maximize2 :size="13" /></template>
        </NButton>
      </template>
      {{ t('studioEditor.modelAnim.timeline.scaleExpand') }}
    </NTooltip>
    <NTooltip>
      <template #trigger>
        <NButton size="small" quaternary class="ds__icon" @click="emit('addBookmark')">
          <template #icon><BookmarkPlus :size="13" /></template>
        </NButton>
      </template>
      {{ t('studioEditor.modelAnim.timeline.addBookmark') }}
    </NTooltip>
    <NTooltip>
      <template #trigger>
        <NButton
          size="small"
          :type="loopEnabled ? 'primary' : 'default'"
          :secondary="loopEnabled"
          :quaternary="!loopEnabled"
          class="ds__icon"
          @click="emit('toggleLoopRange')"
        >
          <template #icon><Repeat :size="13" /></template>
        </NButton>
      </template>
      {{ t('studioEditor.modelAnim.timeline.toggleLoopRange') }}
    </NTooltip>
  </div>
</template>

<style scoped>
.ds__toolbar {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  flex-shrink: 0;
}
.ds__icon {
  width: 26px;
  height: 26px;
  padding: 0;
  flex-shrink: 0;
}
</style>
