<script setup lang="ts">
/** 模型与动作编辑器底部 28px 状态栏：展示选中节点面包屑、节点总数、格式档案、撤销步数与视口遥测。 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { NTag } from 'naive-ui'
import type { ModelFormatProfile, SceneDocument } from '@workbench/mc-model-anim-engine'
import MarqueeText from '../../../../../components/base/MarqueeText.vue'
import type { PerTab3DState } from '../rendering/types'

const props = withDefaults(
  defineProps<{
    readonly doc: SceneDocument
    readonly profile: ModelFormatProfile | null
    readonly tabState: PerTab3DState
    readonly undoCount: number
    readonly slotCount: number
    readonly activeViewportIndex: number
    readonly rigSourceLabel?: string
    readonly boneMatchText?: string
  }>(),
  { rigSourceLabel: '', boneMatchText: '' }
)

const { t } = useI18n()

const breadcrumb = computed(() => {
  const sel = props.tabState.selectedNodeIds
  if (sel.length > 1) return t('studioEditor.modelAnim.status.multiSelected', { n: sel.length })
  if (sel.length === 1 && sel[0]) {
    const node = props.doc.nodes[sel[0]]
    if (node) {
      return props.tabState.selectedFaceDir
        ? `${node.name} / ${props.tabState.selectedFaceDir}`
        : node.name
    }
  }
  return props.doc.modelIdentifier || props.doc.name
})

const telemetry = computed(() => {
  const st = props.tabState
  const modeMap: Record<string, string> = {
    textured: t('studioEditor.modelAnim.toolbar.modeTextured'),
    solid: t('studioEditor.modelAnim.toolbar.modeSolid'),
    colored_solid: t('studioEditor.modelAnim.toolbar.modeColoredSolid'),
    wireframe: t('studioEditor.modelAnim.toolbar.modeWireframe'),
    normal: t('studioEditor.modelAnim.toolbar.modeNormal'),
    uv: t('studioEditor.modelAnim.toolbar.modeUv')
  }
  const projLabel =
    st.camera.projection === 'orthographic'
      ? t('studioEditor.modelAnim.toolbar.orthographic')
      : t('studioEditor.modelAnim.toolbar.perspective')
  const parts: string[] = []
  if (st.displayModeActive) {
    parts.push(t('studioEditor.modelAnim.toolbar.displayMode'), st.activeDisplaySlot)
  } else {
    parts.push(modeMap[st.viewportMode] ?? st.viewportMode, projLabel)
    if (props.slotCount > 1) {
      parts.push(
        t('studioEditor.modelAnim.status.slotPrefix', { n: props.activeViewportIndex + 1 })
      )
    }
  }
  if (st.timeline.playing) parts.push(`${st.timeline.fps} FPS`)
  return parts.join(' · ')
})
</script>

<template>
  <footer class="ma-editor__status">
    <MarqueeText class="ma-editor__status-crumb" :text="breadcrumb" />
    <NTag v-if="rigSourceLabel" size="small" :bordered="false" class="ma-editor__status-tag">
      {{ rigSourceLabel }}
    </NTag>
    <span v-if="boneMatchText" class="ma-editor__status-item">{{ boneMatchText }}</span>
    <span class="ma-editor__status-item">
      {{ t('studioEditor.modelAnim.status.nodeCount', { n: Object.keys(doc.nodes).length }) }}
    </span>
    <span class="ma-editor__status-item">{{ profile?.label ?? doc.formatId }}</span>
    <span class="ma-editor__status-item">{{
      t('studioEditor.modelAnim.status.undoCount', { n: undoCount })
    }}</span>
    <span class="ma-editor__status-right">{{ telemetry }}</span>
  </footer>
</template>

<style scoped>
.ma-editor__status {
  height: var(--nw-h-sm);
  padding: 0 var(--nw-sp-3);
  background: var(--nw-bg-base);
  border-top: 1px solid var(--nw-border);
  display: flex;
  align-items: center;
  gap: var(--nw-sp-3);
  font-family: var(--nw-mono);
  font-size: var(--nw-fs-xs);
  color: var(--nw-text-3);
  flex-shrink: 0;
  overflow: hidden;
  white-space: nowrap;
}
.ma-editor__status-crumb {
  min-width: 0;
  max-width: 280px;
  flex-shrink: 1;
}
.ma-editor__status-tag,
.ma-editor__status-item {
  flex-shrink: 0;
}
.ma-editor__status-right {
  margin-left: auto;
  flex-shrink: 0;
}
</style>
