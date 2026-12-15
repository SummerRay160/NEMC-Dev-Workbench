<script setup lang="ts">
/** 停靠槽位分发器：根据当前停靠分配，在任意停靠槽位渲染节点树、控件库、项目资源或属性检查器。 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type {
  InspectedSourceNode,
  JsonUiControlKind,
  JsonUiDiagnostic,
  JsonUiEditableNode,
  JsonUiMutationInput,
  JsonUiSceneNode,
  ProjectAssetEntry
} from '../../../../../../shared/dto/studio-editor'
import StudioAssetDrawer from '../../components/StudioAssetDrawer.vue'
import PluginDockTabs from '../../components/PluginDockTabs.vue'
import type { EditorAgentAttachment } from '../../agent'
import { DockPanel, type DockPanelId, type DockSlot } from '../../dock'
import { JsonUiInspector } from './inspector'
import { JsonUiControlPalette, JsonUiNodeTree } from './tree'

const props = defineProps<{
  readonly slotName: DockSlot
  readonly panelId: DockPanelId
  readonly collapsed: boolean
  readonly draggingPanel: DockPanelId | null
  readonly nodes: readonly JsonUiEditableNode[]
  readonly sceneNodes: readonly JsonUiSceneNode[]
  readonly selectedPath: string | null
  readonly selectedEditable: JsonUiEditableNode | null
  readonly selectedSceneNode: JsonUiSceneNode | null
  readonly editablePaths: ReadonlySet<string>
  readonly fallbackEditable: JsonUiEditableNode | null
  readonly unlockedSource: InspectedSourceNode | null
  readonly addTargetPath: string
  readonly hasScreen: boolean
  readonly hasClipboard: boolean
  readonly diagnostics: readonly JsonUiDiagnostic[]
  readonly projectFiles: readonly ProjectAssetEntry[]
  readonly activeFilePath: string | null
}>()

const emit = defineEmits<{
  dragStart: [panelId: DockPanelId]
  dragEnd: []
  dropPanel: [panelId: DockPanelId, targetSlot: DockSlot]
  toggleCollapse: [panelId: DockPanelId]
  select: [path: string | null]
  hover: [path: string | null]
  mutate: [mutation: JsonUiMutationInput, targetFile?: string]
  copy: [path: string]
  cut: [path: string]
  paste: [parentPath: string]
  jumpSource: [filePath: string, nodePath: string]
  unlockSource: [filePath: string, nodePath: string]
  saveSource: []
  exitInlineEdit: []
  openFile: [filePath: string, initialSelectedPath?: string]
  revealFile: [filePath: string]
  openExternal: [filePath: string]
  openLauncher: []
  sendToAgent: [attachment: EditorAgentAttachment, draft?: string]
}>()

const { t } = useI18n()

const titleMap: Readonly<Record<DockPanelId, string>> = {
  outline: 'studioEditor.tree.title',
  palette: 'studioEditor.palette.title',
  assets: 'studioEditor.drawer.title',
  inspector: 'studioEditor.inspector.title'
}

const title = computed(() => t(titleMap[props.panelId]))

function addFromPalette(controlType: JsonUiControlKind): void {
  const parentPath =
    controlType === 'screen' || controlType === 'base_screen' ? '/' : props.addTargetPath
  if (!parentPath) return
  emit('mutate', { kind: 'add', parentPath, controlType })
}
</script>

<template>
  <DockPanel
    :panel-id="panelId"
    :slot-name="slotName"
    :title="title"
    :collapsed="collapsed"
    :dragging-panel="draggingPanel"
    @drag-start="(id) => emit('dragStart', id)"
    @drag-end="emit('dragEnd')"
    @drop-panel="(id, target) => emit('dropPanel', id, target)"
    @toggle-collapse="(id) => emit('toggleCollapse', id)"
  >
    <PluginDockTabs :slot-name="slotName" domain="jsonui" :builtin-title="title">
      <JsonUiNodeTree
        v-if="panelId === 'outline'"
        :nodes="nodes"
        :scene-nodes="sceneNodes"
        :active-file-path="activeFilePath"
        :selected-path="selectedPath"
        :has-clipboard="hasClipboard"
        :diagnostics="diagnostics"
        @select="(p) => emit('select', p)"
        @hover="(p) => emit('hover', p)"
        @mutate="(m) => emit('mutate', m)"
        @copy="(p) => emit('copy', p)"
        @cut="(p) => emit('cut', p)"
        @paste="(p) => emit('paste', p)"
        @send-to-agent="(att, draft) => emit('sendToAgent', att, draft)"
      />

      <JsonUiControlPalette
        v-else-if="panelId === 'palette'"
        :target-path="addTargetPath"
        :has-screen="hasScreen"
        @add-control="addFromPalette"
      />

      <StudioAssetDrawer
        v-else-if="panelId === 'assets'"
        :project-files="projectFiles"
        :diagnostics="diagnostics"
        :active-file-path="activeFilePath"
        @open-file="(fp) => emit('openFile', fp)"
        @reveal-file="(fp) => emit('revealFile', fp)"
        @open-external="(fp) => emit('openExternal', fp)"
        @open-launcher="emit('openLauncher')"
        @select-node="(np) => emit('select', np)"
        @send-to-agent="(att, draft) => emit('sendToAgent', att, draft)"
      />

      <JsonUiInspector
        v-else
        :node="selectedEditable"
        :scene-node="selectedSceneNode"
        :scene-nodes="sceneNodes"
        :editable-paths="editablePaths"
        :fallback-editable="fallbackEditable"
        :unlocked-source="unlockedSource"
        :diagnostics="diagnostics"
        @select="(p) => emit('select', p)"
        @mutate="(m, tf) => emit('mutate', m, tf)"
        @jump-source="(fp, np) => emit('jumpSource', fp, np)"
        @unlock-source="(fp, np) => emit('unlockSource', fp, np)"
        @save-source="emit('saveSource')"
        @exit-inline-edit="emit('exitInlineEdit')"
        @send-to-agent="(att, draft) => emit('sendToAgent', att, draft)"
      />
    </PluginDockTabs>
  </DockPanel>
</template>
