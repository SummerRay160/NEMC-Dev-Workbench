<script setup lang="ts">
/** 右侧属性检查器：按控件类型组合属性区，支持继承只读控件双作用域跳转源控件与就地穿透编辑。 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { NButton, NTag } from 'naive-ui'
import { Save, X } from 'lucide-vue-next'
import type {
  InspectedSourceNode,
  JsonUiDiagnostic,
  JsonUiEditableNode,
  JsonUiMutationInput,
  JsonUiSceneNode
} from '../../../../../../../shared/dto/studio-editor'
import MarqueeText from '../../../../../components/base/MarqueeText.vue'
import type { EditorAgentAttachment } from '../../../agent/adapter'
import JsonUiInspectorBase from './sections/JsonUiInspectorBase.vue'
import JsonUiInspectorBehavior from './sections/JsonUiInspectorBehavior.vue'
import JsonUiInspectorContainer from './sections/JsonUiInspectorContainer.vue'
import JsonUiInspectorCustom from './sections/JsonUiInspectorCustom.vue'
import JsonUiInspectorImage from './sections/JsonUiInspectorImage.vue'
import JsonUiInspectorReadOnly from './sections/JsonUiInspectorReadOnly.vue'
import JsonUiInspectorScreen from './sections/JsonUiInspectorScreen.vue'
import JsonUiInspectorText from './sections/JsonUiInspectorText.vue'

const props = defineProps<{
  readonly node: JsonUiEditableNode | null
  readonly sceneNode: JsonUiSceneNode | null
  readonly sceneNodes: readonly JsonUiSceneNode[]
  readonly editablePaths: ReadonlySet<string>
  readonly fallbackEditable: JsonUiEditableNode | null
  readonly unlockedSource: InspectedSourceNode | null
  readonly diagnostics: readonly JsonUiDiagnostic[]
}>()

const emit = defineEmits<{
  mutate: [mutation: JsonUiMutationInput, targetFile?: string]
  select: [path: string]
  jumpSource: [filePath: string, nodePath: string]
  unlockSource: [filePath: string, nodePath: string]
  saveSource: []
  exitInlineEdit: []
  sendToAgent: [attachment: EditorAgentAttachment, draft?: string]
}>()

const { t } = useI18n()

const activeEditable = computed<JsonUiEditableNode | null>(() => {
  if (props.unlockedSource) {
    const raw = props.unlockedSource.node
    return raw.props['type'] === undefined && props.sceneNode
      ? { ...raw, type: props.sceneNode.type }
      : raw
  }
  return props.node
})

const activePath = computed(() => activeEditable.value?.path ?? props.sceneNode?.path ?? null)
const activeType = computed(() => activeEditable.value?.type ?? props.sceneNode?.type ?? null)
const nodeDiags = computed(() =>
  activePath.value ? props.diagnostics.filter((d) => d.nodePath === activePath.value) : []
)

function setProp(patch: Record<string, unknown>): void {
  if (!activeEditable.value) return
  emit(
    'mutate',
    { kind: 'setProps', targetPath: activeEditable.value.path, patch },
    props.unlockedSource?.filePath
  )
}

function renameNode(nextName: string): void {
  if (!activeEditable.value) return
  emit(
    'mutate',
    { kind: 'rename', targetPath: activeEditable.value.path, nextName },
    props.unlockedSource?.filePath
  )
}

function setBaseScreen(inherit: boolean): void {
  if (!activeEditable.value) return
  emit(
    'mutate',
    { kind: 'setBaseScreen', targetPath: activeEditable.value.path, inherit },
    props.unlockedSource?.filePath
  )
}
function sendDiagToAgent(diag: JsonUiDiagnostic, idx: number): void {
  emit(
    'sendToAgent',
    {
      id: `diag:${diag.nodePath}:${idx}`,
      kind: 'diagnostic',
      label: diag.nodePath,
      path: diag.nodePath,
      severity: diag.severity,
      message: diag.message
    },
    t('studioEditor.agentChat.fixDiagPrompt', { path: diag.nodePath, msg: diag.message })
  )
}
</script>

<template>
  <div class="inspector">
    <div v-if="activeEditable" class="inspector__scroll">
      <Transition name="nw-fade" appear>
        <div :key="activeEditable.path" class="inspector__pane">
          <div v-if="unlockedSource" class="notice notice--inline">
            <p class="notice__text">
              {{
                t('studioEditor.inspector.inlineEditActive', {
                  file: unlockedSource.relativePath,
                  path: unlockedSource.node.path
                })
              }}
            </p>
            <div class="notice__actions">
              <NButton
                size="small"
                type="primary"
                :disabled="!unlockedSource.dirty"
                @click="emit('saveSource')"
              >
                <template #icon><Save :size="14" /></template>
                {{ t('studioEditor.inspector.inlineEditSave') }}
              </NButton>
              <NButton size="small" @click="emit('exitInlineEdit')">
                <template #icon><X :size="14" /></template>
                {{ t('studioEditor.inspector.inlineEditExit') }}
              </NButton>
            </div>
          </div>

          <div class="inspector__meta">
            <MarqueeText class="inspector__path" :text="activeEditable.path" />
            <NTag v-if="activeType" size="small" :bordered="false">{{ activeType }}</NTag>
          </div>

          <div v-if="nodeDiags.length > 0" class="group">
            <div class="group__title">{{ t('studioEditor.inspector.diagnostics') }}</div>
            <div
              v-for="(diag, idx) in nodeDiags"
              :key="idx"
              class="diag"
              :class="`diag--${diag.severity}`"
            >
              <span class="diag__text">{{ diag.message }}</span>
              <NButton size="small" secondary @click="sendDiagToAgent(diag, idx)">
                {{ t('studioEditor.agentChat.sendToAgent') }}
              </NButton>
            </div>
          </div>

          <JsonUiInspectorScreen
            v-if="activeEditable.type === 'screen'"
            :node="activeEditable"
            @patch="setProp"
            @rename="renameNode"
            @set-base-screen="setBaseScreen"
          />
          <template v-else>
            <JsonUiInspectorBase :node="activeEditable" @patch="setProp" @rename="renameNode" />
            <JsonUiInspectorText
              v-if="activeEditable.type === 'label'"
              :node="activeEditable"
              @patch="setProp"
            />
            <JsonUiInspectorImage
              v-if="activeEditable.type === 'image'"
              :node="activeEditable"
              @patch="setProp"
            />
            <JsonUiInspectorContainer :node="activeEditable" @patch="setProp" />
            <JsonUiInspectorBehavior :node="activeEditable" @patch="setProp" />
            <JsonUiInspectorCustom
              v-if="activeEditable.type === 'custom'"
              :node="activeEditable"
              @patch="setProp"
            />
          </template>
        </div>
      </Transition>
    </div>

    <div v-else-if="sceneNode" class="inspector__scroll">
      <Transition name="nw-fade" appear>
        <div :key="sceneNode.path" class="inspector__pane">
          <JsonUiInspectorReadOnly
            :scene-node="sceneNode"
            :scene-nodes="sceneNodes"
            :editable-paths="editablePaths"
            :fallback-editable="fallbackEditable"
            @select="(p) => emit('select', p)"
            @jump-source="(fp, np) => emit('jumpSource', fp, np)"
            @unlock-source="(fp, np) => emit('unlockSource', fp, np)"
          />
        </div>
      </Transition>
    </div>

    <p v-else class="inspector__empty">{{ t('studioEditor.inspector.empty') }}</p>
  </div>
</template>

<style scoped>
.inspector {
  flex: 1;
  width: 100%;
  background: var(--nw-bg-panel);
  display: flex;
  flex-direction: column;
  min-height: 0;
}
.inspector__scroll {
  flex: 1;
  overflow-y: auto;
  padding: var(--nw-sp-4);
  display: flex;
  flex-direction: column;
}
.inspector__pane {
  display: flex;
  flex-direction: column;
  gap: var(--nw-sp-4);
}
.inspector__meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding-bottom: 8px;
  border-bottom: 1px solid var(--nw-border);
  flex-shrink: 0;
}
.inspector__path {
  font-family: var(--nw-mono);
  font-size: var(--nw-fs-xs);
  color: var(--nw-text-2);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.notice--inline {
  padding: 10px 12px;
  border-radius: var(--nw-radius-md);
  background: color-mix(in srgb, var(--nw-primary) 12%, var(--nw-bg-raised));
  border: 1px solid color-mix(in srgb, var(--nw-primary) 45%, var(--nw-border));
  display: flex;
  flex-direction: column;
  gap: 10px;
  flex-shrink: 0;
}
.notice__text {
  margin: 0;
  font-size: var(--nw-fs-xs);
  color: var(--nw-text);
  line-height: 1.5;
}
.notice__actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.inspector :deep(.group) {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding-bottom: var(--nw-sp-4);
  border-bottom: 1px solid var(--nw-border);
  flex-shrink: 0;
}
.inspector :deep(.group__title) {
  font-size: var(--nw-fs-xs);
  font-weight: 600;
  color: var(--nw-text-3);
  white-space: nowrap;
}
.inspector :deep(.field) {
  display: grid;
  grid-template-columns: 88px minmax(0, 1fr);
  align-items: center;
  gap: 8px;
}
.inspector :deep(.field--top) {
  align-items: start;
}
.inspector :deep(.field__label) {
  font-size: var(--nw-fs-sm);
  color: var(--nw-text-2);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.inspector :deep(.field__pair) {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 6px;
}
.inspector :deep(.field__triple) {
  display: grid;
  grid-template-columns: 1fr 1fr 1fr;
  gap: 4px;
}
.diag {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
  font-size: var(--nw-fs-xs);
  padding: 8px 10px;
  border-radius: var(--nw-radius-sm);
  line-height: 1.45;
}
.diag__text {
  flex: 1;
  min-width: 0;
  word-break: break-word;
}
.diag--warning {
  background: color-mix(in srgb, var(--nw-warning) 14%, transparent);
  color: var(--nw-warning);
}
.diag--error {
  background: color-mix(in srgb, var(--nw-danger) 14%, transparent);
  color: var(--nw-danger);
}
.diag--info {
  background: var(--nw-bg-raised);
  color: var(--nw-text-2);
}
.inspector__empty {
  margin: 28px 16px;
  font-size: var(--nw-fs-sm);
  color: var(--nw-text-3);
  text-align: center;
}
</style>
