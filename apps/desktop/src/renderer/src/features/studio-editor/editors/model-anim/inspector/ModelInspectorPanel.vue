<script setup lang="ts">
/** 模型属性与 9 槽位展示预览检查器：自适应 96px 表单网格、可折叠分组、多选批处理与实时拖拽数值。 */
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { NTag } from 'naive-ui'
import {
  hasRenderableSceneNodes,
  type CubeFaceDir,
  type CubeNode,
  type ModelFormatProfile,
  type SceneDocument,
  type SceneNode
} from '@workbench/mc-model-anim-engine'
import type { ProjectAssetEntry } from '../../../../../../../shared/dto/studio-editor'
import MarqueeText from '../../../../../components/base/MarqueeText.vue'
import { batchSetNodesLocked, batchSetNodesVisible } from '../components/outliner-ops'
import RigAttachmentsSection from '../components/RigAttachmentsSection.vue'
import type { AttachmentEntry } from '../composables/display-scene-builder'
import type { MannequinVariant } from '../display'
import type { DisplaySlotId, DisplaySlotTransform } from '../rendering/types'
import { InspectorRigSummary, type InspectorRigSummaryProps } from '../rig'
import DisplayModeSection from './DisplayModeSection.vue'
import InspectorMultiSelectBar from './InspectorMultiSelectBar.vue'
import InspectorSection from './InspectorSection.vue'
import InspectorTransformSection from './InspectorTransformSection.vue'
import InspectorUvSection from './InspectorUvSection.vue'

const props = withDefaults(
  defineProps<{
    readonly projectId: string | null
    readonly doc: SceneDocument | null
    readonly profile: ModelFormatProfile | null
    readonly selectedIds: readonly string[]
    readonly selectedFaceDir: string | null
    readonly previewNodeMap?: Readonly<Record<string, SceneNode>> | null
    readonly displayModeActive: boolean
    readonly activeDisplaySlot: DisplaySlotId
    readonly mannequinVariant: MannequinVariant
    readonly vanillaSkinLoaded: boolean
    readonly attachments: readonly AttachmentEntry[]
    readonly projectFiles: readonly ProjectAssetEntry[]
    readonly readonly?: boolean
    readonly hasRenderableModel?: boolean
    readonly availableAttachmentBones?: readonly string[]
    readonly attachmentsLoading?: boolean
    readonly rigSummary?: InspectorRigSummaryProps
  }>(),
  {
    previewNodeMap: null,
    readonly: false,
    hasRenderableModel: undefined,
    availableAttachmentBones: () => [],
    attachmentsLoading: false,
    rigSummary: undefined
  }
)

const emit = defineEmits<{
  commit: [nextDoc: SceneDocument, selectedPath?: string | null]
  selectFace: [faceDir: CubeFaceDir]
  openRigSetup: []
  'update:activeDisplaySlot': [slot: DisplaySlotId]
  'update:mannequinVariant': [variant: MannequinVariant]
  'update:displaySlotTransform': [slot: DisplaySlotId, tf: DisplaySlotTransform]
  'update:attachments': [attachments: readonly AttachmentEntry[]]
  addProjectAttachment: [filePath: string]
  addExternalAttachment: []
  updateAttachment: [
    id: string,
    patch: Partial<
      Pick<AttachmentEntry, 'targetBone' | 'offset' | 'rotationDeg' | 'scale' | 'visible'>
    >
  ]
  toggleAttachmentVisible: [id: string]
  removeAttachment: [id: string]
}>()

const { t } = useI18n()

const primaryNodeId = computed(() => props.selectedIds[0] ?? null)
const selectedNode = computed<SceneNode | null>(() => {
  if (!props.doc || !primaryNodeId.value) return null
  return props.previewNodeMap?.[primaryNodeId.value] ?? props.doc.nodes[primaryNodeId.value] ?? null
})

const openOverview = ref(!selectedNode.value)
const openDisplay = ref(true)
const openRig = ref(true)
const openAttachments = ref(true)
const openTransform = ref(true)
const openUv = ref(true)

const effectiveHasModel = computed(
  () => props.hasRenderableModel ?? hasRenderableSceneNodes(props.doc)
)

const resolvedBones = computed(() => {
  if (props.availableAttachmentBones.length > 0) return props.availableAttachmentBones
  if (!props.doc) return []
  return Object.values(props.doc.nodes)
    .filter((n) => (n.kind === 'group' || n.kind === 'locator') && n.name)
    .map((n) => n.name)
})

watch(selectedNode, (node, prev) => {
  if (node && !prev) openOverview.value = false
  else if (!node) openOverview.value = true
})

const nodeCount = computed(() => (props.doc ? Object.keys(props.doc.nodes).length : 0))
const isMultiSelect = computed(() => props.selectedIds.length > 1)
const allSelectedVisible = computed(() =>
  props.doc ? props.selectedIds.every((id) => props.doc?.nodes[id]?.visible !== false) : true
)
const allSelectedLocked = computed(() =>
  props.doc ? props.selectedIds.every((id) => Boolean(props.doc?.nodes[id]?.locked)) : false
)

function patchNode(patch: Partial<SceneNode>): void {
  if (props.readonly || !props.doc || !primaryNodeId.value) return
  const base = props.doc.nodes[primaryNodeId.value]
  if (!base) return
  const nextNode = { ...base, ...patch } as SceneNode
  emit(
    'commit',
    { ...props.doc, nodes: { ...props.doc.nodes, [nextNode.id]: nextNode } },
    nextNode.id
  )
}

function toggleBatchVisible(): void {
  if (props.readonly || !props.doc) return
  const next = batchSetNodesVisible(props.doc, props.selectedIds, !allSelectedVisible.value)
  if (next !== props.doc) emit('commit', next, primaryNodeId.value)
}

function toggleBatchLocked(): void {
  if (props.readonly || !props.doc) return
  const next = batchSetNodesLocked(props.doc, props.selectedIds, !allSelectedLocked.value)
  if (next !== props.doc) emit('commit', next, primaryNodeId.value)
}
</script>

<template>
  <div class="ma-insp">
    <div v-if="(effectiveHasModel || selectedNode) && doc" class="ma-insp__scroll">
      <div class="ma-insp__pane">
        <div class="ma-insp__meta">
          <template v-if="isMultiSelect && selectedNode">
            <NTag size="small" type="info" :bordered="false">
              {{ t('studioEditor.modelAnim.inspector.multiHeader', { n: selectedIds.length }) }}
            </NTag>
            <MarqueeText
              class="ma-insp__path"
              :text="
                t('studioEditor.modelAnim.inspector.multiPrimary', { name: selectedNode.name })
              "
            />
          </template>
          <template v-else>
            <MarqueeText
              class="ma-insp__path"
              :text="selectedNode ? selectedNode.name : doc.modelIdentifier || doc.name"
            />
            <div class="ma-insp__tags">
              <NTag v-if="readonly" size="small" type="info" :bordered="false">
                {{ t('studioEditor.modelAnim.inspector.readonlyBadge') }}
              </NTag>
              <NTag v-if="selectedNode?.locked" size="small" type="warning" :bordered="false">
                {{ t('studioEditor.modelAnim.inspector.lockedBadge') }}
              </NTag>
              <NTag size="small" :bordered="false">
                {{
                  selectedNode
                    ? t(`studioEditor.modelAnim.outliner.kinds.${selectedNode.kind}`)
                    : (profile?.label ?? doc.formatId)
                }}
              </NTag>
            </div>
          </template>
        </div>

        <InspectorMultiSelectBar
          v-if="isMultiSelect && !readonly"
          :all-visible="allSelectedVisible"
          :all-locked="allSelectedLocked"
          @toggle-visible="toggleBatchVisible"
          @toggle-locked="toggleBatchLocked"
        />

        <InspectorSection
          v-if="doc"
          :title="t('studioEditor.modelAnim.inspector.overviewTitle')"
          :open="openOverview"
          @toggle="openOverview = !openOverview"
        >
          <div class="field">
            <span class="field__label">{{
              t('studioEditor.modelAnim.inspector.formatLabel')
            }}</span>
            <span class="ma-insp__val">{{ profile?.label ?? doc.formatId }}</span>
          </div>
          <div class="field">
            <span class="field__label">{{ t('studioEditor.modelAnim.inspector.modelId') }}</span>
            <MarqueeText class="ma-insp__mono" :text="doc.modelIdentifier || doc.name" />
          </div>
          <div class="field">
            <span class="field__label">{{ t('studioEditor.modelAnim.inspector.texSize') }}</span>
            <code class="ma-insp__mono">{{ `${doc.textureWidth}×${doc.textureHeight}` }}</code>
          </div>
          <div class="field">
            <span class="field__label">{{ t('studioEditor.modelAnim.inspector.nodeCount') }}</span>
            <code class="ma-insp__mono">{{ nodeCount }}</code>
          </div>
        </InspectorSection>

        <InspectorSection
          v-if="displayModeActive && doc"
          :title="t('studioEditor.modelAnim.inspector.displayTitle')"
          :open="openDisplay"
          @toggle="openDisplay = !openDisplay"
        >
          <DisplayModeSection
            :project-id="projectId"
            :doc="doc"
            :active-display-slot="activeDisplaySlot"
            :mannequin-variant="mannequinVariant"
            :vanilla-skin-loaded="vanillaSkinLoaded"
            :attachments="attachments"
            :project-files="projectFiles"
            @update:active-display-slot="(s) => emit('update:activeDisplaySlot', s)"
            @update:mannequin-variant="(v) => emit('update:mannequinVariant', v)"
            @update:display-slot-transform="(s, tf) => emit('update:displaySlotTransform', s, tf)"
            @update:attachments="(v) => emit('update:attachments', v)"
          />
        </InspectorSection>

        <InspectorSection
          v-if="effectiveHasModel && !displayModeActive && rigSummary"
          :title="t('studioEditor.modelAnim.tools.rigInspectorTitle')"
          :open="openRig"
          @toggle="openRig = !openRig"
        >
          <InspectorRigSummary :summary="rigSummary" @open-rig-setup="emit('openRigSetup')" />
        </InspectorSection>

        <InspectorSection
          v-if="effectiveHasModel && !displayModeActive"
          :title="t('studioEditor.modelAnim.attachments.sectionTitle')"
          :open="openAttachments"
          @toggle="openAttachments = !openAttachments"
        >
          <RigAttachmentsSection
            :attachments="attachments"
            :available-bones="resolvedBones"
            :project-files="projectFiles"
            :loading="attachmentsLoading"
            @add-project="(fp) => emit('addProjectAttachment', fp)"
            @add-external="emit('addExternalAttachment')"
            @update-attachment="(id, patch) => emit('updateAttachment', id, patch)"
            @toggle-visible="(id) => emit('toggleAttachmentVisible', id)"
            @remove-attachment="(id) => emit('removeAttachment', id)"
          />
        </InspectorSection>

        <InspectorSection
          v-if="selectedNode"
          :title="t('studioEditor.modelAnim.inspector.transform')"
          :open="openTransform"
          @toggle="openTransform = !openTransform"
        >
          <InspectorTransformSection
            :doc="doc"
            :profile="profile"
            :node="selectedNode"
            :readonly="readonly"
            @patch-node="patchNode"
          />
        </InspectorSection>

        <InspectorSection
          v-if="selectedNode?.kind === 'cube'"
          :title="t('studioEditor.modelAnim.inspector.uvSettings')"
          :open="openUv"
          @toggle="openUv = !openUv"
        >
          <InspectorUvSection
            :doc="doc"
            :cube="selectedNode"
            :selected-face-dir="selectedFaceDir"
            :readonly="readonly"
            @patch-cube="(p) => patchNode(p as Partial<CubeNode>)"
            @select-face="(dir) => emit('selectFace', dir)"
          />
        </InspectorSection>

        <p v-if="!selectedNode && !displayModeActive && !effectiveHasModel" class="ma-insp__empty">
          {{ t('studioEditor.modelAnim.inspector.empty') }}
        </p>
      </div>
    </div>

    <p v-else class="ma-insp__empty">
      {{ t('studioEditor.modelAnim.inspector.empty') }}
    </p>
  </div>
</template>

<style scoped>
.ma-insp {
  container-type: inline-size;
  container-name: inspector;
  flex: 1;
  width: 100%;
  background: var(--nw-bg-panel);
  display: flex;
  flex-direction: column;
  min-height: 0;
}
.ma-insp__scroll {
  flex: 1;
  overflow-y: auto;
  padding: var(--nw-sp-3) var(--nw-sp-4);
  display: flex;
  flex-direction: column;
}
.ma-insp__pane {
  display: flex;
  flex-direction: column;
  gap: var(--nw-sp-3);
}
.ma-insp__meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding-bottom: 8px;
  border-bottom: 1px solid var(--nw-border);
  flex-shrink: 0;
}
.ma-insp__tags {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}
.ma-insp__path {
  flex: 1;
  min-width: 0;
  font-family: var(--nw-mono);
  font-size: var(--nw-fs-xs);
  color: var(--nw-text-2);
}
.ma-insp__val {
  font-size: var(--nw-fs-sm);
  color: var(--nw-text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.ma-insp__mono {
  font-family: var(--nw-mono);
  font-size: var(--nw-fs-xs);
  color: var(--nw-text);
  min-width: 0;
}
.ma-insp :deep(.group__title) {
  font-size: var(--nw-fs-xs);
  font-weight: 600;
  color: var(--nw-text-3);
  white-space: nowrap;
}
.ma-insp :deep(.field) {
  display: grid;
  grid-template-columns: 96px minmax(0, 1fr);
  align-items: center;
  gap: 8px;
}
.ma-insp :deep(.field__label) {
  font-size: var(--nw-fs-sm);
  color: var(--nw-text-2);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.ma-insp :deep(.n-switch) {
  justify-self: start;
}
.ma-insp :deep(.field__pair) {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 6px;
}
@container inspector (max-width: 319px) {
  .ma-insp :deep(.field--tuple) {
    grid-template-columns: minmax(0, 1fr);
    gap: 4px;
  }
}
.ma-insp__empty {
  margin: 28px 16px;
  font-size: var(--nw-fs-sm);
  color: var(--nw-text-3);
  text-align: center;
}
</style>
