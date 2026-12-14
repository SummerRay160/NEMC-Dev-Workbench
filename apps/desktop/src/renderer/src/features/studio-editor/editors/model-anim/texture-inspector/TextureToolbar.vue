<script setup lang="ts">
/** 纹理检视顶部工具栏：左区工具与变换操作可横向滚动，右区快捷绑定与保存固定可见。 */
import { useI18n } from 'vue-i18n'
import { NButton } from 'naive-ui'
import {
  Crop,
  Eraser,
  FlipHorizontal2,
  FlipVertical2,
  Link2,
  MousePointer,
  Pencil,
  Pipette,
  Redo2,
  Save,
  Undo2,
  ZoomIn,
  ZoomOut
} from 'lucide-vue-next'
import type { TexturePixelTool } from '../composables/use-texture-inspector'
import OpenBlockbenchButton from '../components/OpenBlockbenchButton.vue'

defineProps<{
  readonly canUndo: boolean
  readonly canRedo: boolean
  readonly tool: TexturePixelTool
  readonly brushColor: string
  readonly zoom: number
  readonly hasTextureRef: boolean
  readonly dirty: boolean
  readonly canOpenBlockbench: boolean
  readonly openingBlockbench: boolean
}>()

const emit = defineEmits<{
  undo: []
  redo: []
  'update:tool': [tool: TexturePixelTool]
  'update:brushColor': [color: string]
  'update:zoom': [zoom: number]
  flipH: []
  flipV: []
  cropSquare: []
  openBind: []
  save: []
  openInBlockbench: []
}>()

const { t } = useI18n()
</script>

<template>
  <div class="tex-tb">
    <div class="tex-tb__left">
      <NButton
        size="small"
        quaternary
        class="tex-tb__icon"
        :disabled="!canUndo"
        :aria-label="t('studioEditor.toolbar.undo')"
        @click="emit('undo')"
      >
        <template #icon><Undo2 :size="14" /></template>
      </NButton>
      <NButton
        size="small"
        quaternary
        class="tex-tb__icon"
        :disabled="!canRedo"
        :aria-label="t('studioEditor.toolbar.redo')"
        @click="emit('redo')"
      >
        <template #icon><Redo2 :size="14" /></template>
      </NButton>
      <span class="tex-tb__sep" />

      <NButton
        size="small"
        :type="tool === 'inspect' ? 'primary' : 'default'"
        :secondary="tool === 'inspect'"
        @click="emit('update:tool', 'inspect')"
      >
        <template #icon><MousePointer :size="13" /></template>
        {{ t('studioEditor.modelAnim.texInspector.toolPreview') }}
      </NButton>
      <NButton
        size="small"
        :type="tool === 'pencil' ? 'primary' : 'default'"
        :secondary="tool === 'pencil'"
        @click="emit('update:tool', 'pencil')"
      >
        <template #icon><Pencil :size="13" /></template>
        {{ t('studioEditor.modelAnim.texInspector.toolPencil') }}
      </NButton>
      <NButton
        size="small"
        :type="tool === 'eraser' ? 'primary' : 'default'"
        :secondary="tool === 'eraser'"
        @click="emit('update:tool', 'eraser')"
      >
        <template #icon><Eraser :size="13" /></template>
        {{ t('studioEditor.modelAnim.texInspector.toolEraser') }}
      </NButton>
      <NButton
        size="small"
        :type="tool === 'eyedropper' ? 'primary' : 'default'"
        :secondary="tool === 'eyedropper'"
        @click="emit('update:tool', 'eyedropper')"
      >
        <template #icon><Pipette :size="13" /></template>
        {{ t('studioEditor.modelAnim.texInspector.toolEyedropper') }}
      </NButton>
      <input
        :value="brushColor"
        type="color"
        class="tex-tb__color"
        :aria-label="t('studioEditor.modelAnim.texInspector.brushColor')"
        @input="emit('update:brushColor', ($event.target as HTMLInputElement).value)"
      />

      <span class="tex-tb__sep" />
      <NButton size="small" quaternary @click="emit('flipH')">
        <template #icon><FlipHorizontal2 :size="13" /></template>
        {{ t('studioEditor.modelAnim.texInspector.flipH') }}
      </NButton>
      <NButton size="small" quaternary @click="emit('flipV')">
        <template #icon><FlipVertical2 :size="13" /></template>
        {{ t('studioEditor.modelAnim.texInspector.flipV') }}
      </NButton>
      <NButton size="small" quaternary @click="emit('cropSquare')">
        <template #icon><Crop :size="13" /></template>
        {{ t('studioEditor.modelAnim.texInspector.cropSquare') }}
      </NButton>

      <span class="tex-tb__sep" />
      <NButton
        size="small"
        quaternary
        class="tex-tb__icon"
        :aria-label="t('studioEditor.modelAnim.texInspector.zoomOut')"
        @click="emit('update:zoom', Math.max(1, zoom - 2))"
      >
        <template #icon><ZoomOut :size="13" /></template>
      </NButton>
      <span class="tex-tb__zoom">{{ `${zoom}x` }}</span>
      <NButton
        size="small"
        quaternary
        class="tex-tb__icon"
        :aria-label="t('studioEditor.modelAnim.texInspector.zoomIn')"
        @click="emit('update:zoom', Math.min(32, zoom + 2))"
      >
        <template #icon><ZoomIn :size="13" /></template>
      </NButton>
    </div>

    <div class="tex-tb__right">
      <OpenBlockbenchButton
        :can-open="canOpenBlockbench"
        :loading="openingBlockbench"
        @click="emit('openInBlockbench')"
      />
      <NButton size="small" secondary :disabled="!hasTextureRef" @click="emit('openBind')">
        <template #icon><Link2 :size="13" /></template>
        {{ t('studioEditor.modelAnim.texInspector.quickBind') }}
      </NButton>
      <NButton
        size="small"
        :type="dirty ? 'primary' : 'default'"
        :disabled="!dirty"
        @click="emit('save')"
      >
        <template #icon><Save :size="13" /></template>
        {{ t('studioEditor.modelAnim.texInspector.saveTex') }}
      </NButton>
    </div>
  </div>
</template>

<style scoped>
.tex-tb {
  height: 42px;
  padding: 0 var(--nw-sp-3);
  border-bottom: 1px solid var(--nw-border);
  background: var(--nw-bg-panel);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  overflow: hidden;
  flex-shrink: 0;
}
.tex-tb__left {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 6px;
  overflow-x: auto;
  scrollbar-width: none;
}
.tex-tb__left::-webkit-scrollbar {
  display: none;
}
.tex-tb__right {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  gap: 6px;
  padding-left: 8px;
  border-left: 1px solid var(--nw-border);
}
.tex-tb__icon {
  width: 28px;
  height: 28px;
  padding: 0;
  flex-shrink: 0;
}
.tex-tb__sep {
  width: 1px;
  height: 18px;
  background: var(--nw-border);
  flex-shrink: 0;
}
.tex-tb__color {
  width: 28px;
  height: var(--nw-h-sm);
  border: 1px solid var(--nw-border-control);
  border-radius: var(--nw-radius-sm);
  background: transparent;
  padding: 0;
  cursor: pointer;
  flex-shrink: 0;
}
.tex-tb__zoom {
  font-family: var(--nw-mono);
  font-size: var(--nw-fs-xs);
  color: var(--nw-text-2);
  min-width: 32px;
  text-align: center;
  flex-shrink: 0;
}
</style>
