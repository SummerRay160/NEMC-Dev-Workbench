<script setup lang="ts">
/** 模型与动作停靠槽位分发器：挂载大纲、贴图 UV、五模式时间轴（含效率工具与状态机插槽）及检查器。 */
import { computed, type Ref } from 'vue'
import { useI18n } from 'vue-i18n'
import type {
  AnimationClip,
  AnimationController,
  BoneChannel,
  ClipAudioBinding,
  CubeFaceDir,
  ModelFormatProfile,
  RigCombatFrame,
  SceneDocument,
  SceneNode
} from '@workbench/mc-model-anim-engine'
import type {
  AssetTextureSearchItem,
  ModelContextRelatedAsset,
  ProjectAssetEntry
} from '../../../../../../../shared/dto/studio-editor'
import { DockPanel, type DockSlot, type ModelAnimDockPanelId } from '../../../dock'
import type { AttachmentEntry } from '../composables/display-scene-builder'
import type { TextureBindTarget } from '../composables/session-texture-helpers'
import type { UseModelAnimContextReturn } from '../composables/use-model-anim-context'
import type { DecodedTextureInfo } from '../composables/use-model-anim-session'
import {
  resolveDockBoneName,
  type AnimLayersApi,
  type ControllerPreviewApi,
  type EfficiencyActionHandlers,
  type InspectorRigSummaryProps
} from '../composables/use-model-anim-workbench-extensions'
import type { MannequinVariant } from '../display'
import ModelInspectorPanel from '../inspector/ModelInspectorPanel.vue'
import type {
  DisplaySlotId,
  DisplaySlotTransform,
  PerTab3DState,
  TimelinePlaybackState
} from '../rendering/types'
import { ControllerGraphCanvas, MolangSandboxPanel } from '../state-machine'
import AnimationTimelinePanel from '../timeline/AnimationTimelinePanel.vue'
import AnimEfficiencyBar from '../timeline/AnimEfficiencyBar.vue'
import type { TimelineWorkspaceMode } from '../timeline/timeline-ops'
import ModelOutlinerPanel from './ModelOutlinerPanel.vue'
import ModelTextureUvPanel from './ModelTextureUvPanel.vue'

const props = withDefaults(
  defineProps<{
    readonly slotName: DockSlot
    readonly panelId: ModelAnimDockPanelId
    readonly collapsed: boolean
    readonly draggingPanel: ModelAnimDockPanelId | null
    readonly projectId: string | null
    readonly tabId?: string | null
    readonly activeFilePath: string | null
    readonly doc: SceneDocument | null
    readonly renderDoc?: SceneDocument | null
    readonly profile: ModelFormatProfile | null
    readonly clips: readonly AnimationClip[]
    readonly controllers?: readonly AnimationController[]
    readonly tabState: PerTab3DState
    readonly playbackTimeRef?: Ref<number>
    readonly previewNodeMap?: Readonly<Record<string, SceneNode>> | null
    readonly textureMetaMap: ReadonlyMap<string, DecodedTextureInfo>
    readonly textureVersion: number
    readonly relatedAssets: readonly ModelContextRelatedAsset[]
    readonly molangVars: Record<string, number>
    readonly mannequinVariant: MannequinVariant
    readonly vanillaSkinLoaded: boolean
    readonly attachments: readonly AttachmentEntry[]
    readonly projectFiles: readonly ProjectAssetEntry[]
    readonly timelineMode?: TimelineWorkspaceMode
    readonly readonly?: boolean
    readonly modelContext?: UseModelAnimContextReturn
    readonly animLayers?: AnimLayersApi
    readonly controllerPreview?: ControllerPreviewApi
    readonly efficiencyActions?: EfficiencyActionHandlers
    readonly rigSummary?: InspectorRigSummaryProps
    readonly audioTrack?: ClipAudioBinding | null
  }>(),
  {
    tabId: null,
    playbackTimeRef: undefined,
    renderDoc: undefined,
    controllers: () => [],
    previewNodeMap: null,
    timelineMode: undefined,
    readonly: false,
    modelContext: undefined,
    animLayers: undefined,
    controllerPreview: undefined,
    efficiencyActions: undefined,
    rigSummary: undefined,
    audioTrack: undefined
  }
)

const emit = defineEmits<{
  dragStart: [panelId: ModelAnimDockPanelId]
  dragEnd: []
  dropPanel: [panelId: ModelAnimDockPanelId, targetSlot: DockSlot]
  toggleCollapse: [panelId: ModelAnimDockPanelId]
  selectNodes: [ids: readonly string[]]
  selectFace: [faceDir: CubeFaceDir | null]
  commitDoc: [nextDoc: SceneDocument, selectedPath?: string | null]
  commitClips: [nextClips: readonly AnimationClip[]]
  commitControllers: [nextControllers: readonly AnimationController[]]
  bindTexture: [item: AssetTextureSearchItem, target?: TextureBindTarget]
  openFile: [filePath: string]
  openRigSetup: []
  'update:timeline': [next: TimelinePlaybackState]
  'update:molangVars': [next: Record<string, number>]
  'update:activeDisplaySlot': [slot: DisplaySlotId]
  'update:mannequinVariant': [variant: MannequinVariant]
  'update:displaySlotTransform': [slot: DisplaySlotId, tf: DisplaySlotTransform]
  'update:attachments': [next: readonly AttachmentEntry[]]
  'update:timelineMode': [mode: TimelineWorkspaceMode]
  'update:audioTrack': [next: ClipAudioBinding | null]
}>()

const { t } = useI18n()

const titleMap: Readonly<Record<ModelAnimDockPanelId, string>> = {
  outliner: 'studioEditor.modelAnim.dockPanels.outliner',
  textures: 'studioEditor.modelAnim.dockPanels.textures',
  timeline: 'studioEditor.modelAnim.dockPanels.timeline',
  inspector: 'studioEditor.modelAnim.dockPanels.inspector'
}

const title = computed(() => t(titleMap[props.panelId]))

const timelineDoc = computed(() => props.renderDoc ?? props.doc)

const activeClip = computed(
  () => props.clips.find((c) => c.id === props.tabState.timeline.clipId) ?? props.clips[0] ?? null
)

const activeBoneName = computed(() =>
  resolveDockBoneName(
    timelineDoc.value,
    props.tabState.selectedNodeIds,
    activeClip.value?.tracks[0]?.boneName ?? ''
  )
)

const activeChannel = computed<BoneChannel>(() => {
  if (props.tabState.gizmoMode === 'move') return 'position'
  if (props.tabState.gizmoMode === 'scale') return 'scale'
  return 'rotation'
})

const efficiencyTarget = computed(() =>
  activeClip.value
    ? { clip: activeClip.value, bone: activeBoneName.value, channel: activeChannel.value }
    : null
)

const combatClipKey = computed(() =>
  activeClip.value ? activeClip.value.name || activeClip.value.id : ''
)

const activeCombatFrames = computed<readonly RigCombatFrame[]>(() =>
  combatClipKey.value && props.animLayers
    ? props.animLayers.getCombatFrames(combatClipKey.value)
    : []
)

const isReadonlyModel = computed(
  () => props.readonly || Boolean(props.modelContext && !props.modelContext.canEditModel.value)
)

const isVirtualDocReadonly = computed(
  () => isReadonlyModel.value || (Boolean(props.renderDoc) && props.renderDoc !== props.doc)
)

const entityContextFilePath = computed(() => {
  const src = props.modelContext?.previewRig.rigSource.value
  if (src?.kind === 'project' && (src.assetKind === 'entity' || src.assetKind === 'attachable')) {
    return src.filePath
  }
  return null
})

function handleCombatFramesUpdate(frames: readonly RigCombatFrame[]): void {
  if (combatClipKey.value && props.animLayers) {
    props.animLayers.setCombatFrames(combatClipKey.value, frames)
  }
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
    <ModelOutlinerPanel
      v-if="panelId === 'outliner'"
      :doc="timelineDoc"
      :profile="profile"
      :selected-ids="tabState.selectedNodeIds"
      :readonly="isVirtualDocReadonly"
      @select="(ids) => emit('selectNodes', ids)"
      @commit="(d, sel) => emit('commitDoc', d, sel)"
    />

    <ModelTextureUvPanel
      v-else-if="panelId === 'textures'"
      :project-id="projectId"
      :active-file-path="activeFilePath"
      :doc="doc"
      :profile="profile"
      :selected-node-id="tabState.selectedNodeIds[0] ?? null"
      :selected-face-dir="tabState.selectedFaceDir"
      :texture-meta-map="textureMetaMap"
      :texture-version="textureVersion"
      :related-assets="relatedAssets"
      :readonly="isReadonlyModel"
      @bind-texture="(item, target) => emit('bindTexture', item, target)"
      @select-face="(dir) => emit('selectFace', dir)"
      @open-file="(fp) => emit('openFile', fp)"
    />

    <AnimationTimelinePanel
      v-else-if="panelId === 'timeline'"
      :doc="timelineDoc"
      :profile="profile"
      :clips="clips"
      :timeline="tabState.timeline"
      :playback-time-ref="playbackTimeRef"
      :molang-vars="molangVars"
      :selected-ids="tabState.selectedNodeIds"
      :tab-id="tabId"
      :project-id="projectId"
      :active-file-path="activeFilePath"
      :project-files="projectFiles"
      :combat-frames="activeCombatFrames"
      :timeline-mode="timelineMode"
      :can-play-controller="controllers.length > 0"
      :show-mounted-target-bar="modelContext?.assetKind.value === 'model'"
      :mounted-kind="modelContext?.mountedAnim.mountedKind.value ?? 'none'"
      :mounted-target-file-path="modelContext?.mountedAnim.targetFilePath.value ?? null"
      :mounted-target-relative-path="modelContext?.mountedAnim.targetRelativePath.value ?? null"
      :mounted-dirty="modelContext?.mountedAnim.dirty.value ?? false"
      :mounted-saving="modelContext?.mountedAnim.saving.value ?? false"
      :mounted-has-pending-edits="modelContext?.mountedAnim.hasPendingUnsavedEdits.value ?? false"
      :audio-track="audioTrack"
      @update:timeline="(v) => emit('update:timeline', v)"
      @update:clips="(v) => emit('commitClips', v)"
      @update:molang-vars="(v) => emit('update:molangVars', v)"
      @update:combat-frames="handleCombatFramesUpdate"
      @update:timeline-mode="(m) => emit('update:timelineMode', m)"
      @update:audio-track="(v) => emit('update:audioTrack', v)"
      @select-bone-node="(id) => emit('selectNodes', [id])"
      @mount-animation-file="(fp) => void modelContext?.mountedAnim.mountProjectAnimation(fp)"
      @clear-mounted-target="() => modelContext?.mountedAnim.clearTarget()"
      @create-animation-file="(p) => void modelContext?.mountedAnim.createNewAnimationFile(p)"
      @save-mounted-target="() => void modelContext?.mountedAnim.saveMountedAnimation()"
    >
      <template #tools>
        <AnimEfficiencyBar
          v-if="animLayers && efficiencyActions"
          :active-clip="activeClip"
          :clips="clips"
          :current-time="tabState.timeline.currentTime"
          :selected-bone="activeBoneName"
          :selected-channel="activeChannel"
          :interval-edit="animLayers.intervalEdit.value"
          :tween-bias="animLayers.tweenBias.value"
          :additive-layers="animLayers.additiveLayers.value"
          :pose-library="animLayers.poseLibrary.value"
          @update:interval-edit="animLayers.setIntervalEdit"
          @apply-interval="efficiencyTarget && efficiencyActions?.applyInterval(efficiencyTarget)"
          @update:tween-bias="animLayers.setTweenBias"
          @preview-tween="
            (b) => efficiencyTarget && efficiencyActions?.previewTween(efficiencyTarget, b)
          "
          @commit-tween="efficiencyTarget && efficiencyActions?.commitTween(efficiencyTarget)"
          @add-additive-layer="(cid) => animLayers?.addAdditiveLayer(cid)"
          @update-additive-layer="(lid, p) => animLayers?.updateAdditiveLayer(lid, p)"
          @remove-additive-layer="(lid) => animLayers?.removeAdditiveLayer(lid)"
          @bake-additive-layer="
            (lid) => activeClip && efficiencyActions?.bakeLayer(activeClip, lid)
          "
          @capture-pose="activeClip && efficiencyActions?.capturePose(activeClip)"
          @apply-pose="
            (pid, mir) => activeClip && efficiencyActions?.applyPose(activeClip, pid, mir)
          "
          @remove-pose="(pid) => animLayers?.removePose(pid)"
        />
      </template>

      <template #controller>
        <div v-if="controllerPreview" class="ma-ctrl-split">
          <ControllerGraphCanvas
            class="ma-ctrl-split__dag"
            :controllers="controllers"
            :active-controller-id="controllerPreview.activeControllerId.value"
            :runtime="controllerPreview.runtime.value"
            :transition-log="controllerPreview.transitionLog.value"
            :last-transition-flash="controllerPreview.lastTransitionFlash.value"
            :show-context-bar="modelContext?.assetKind.value === 'animation_controller'"
            :project-files="projectFiles"
            :entity-file-path="entityContextFilePath"
            :mounted-anim-files="modelContext?.previewRig.mountedAnimFiles.value ?? []"
            :clips="clips"
            :short-names="modelContext?.previewRig.controllerShortNames.value ?? []"
            :short-name-bindings="modelContext?.effectiveShortNameBindings.value ?? {}"
            @update:controllers="(next) => emit('commitControllers', next)"
            @select-controller="(id) => controllerPreview?.selectController(id)"
            @step="controllerPreview.stepTick(1 / 20, true)"
            @reset="controllerPreview.resetRuntime()"
            @select-entity-context="
              (fp) =>
                fp
                  ? void modelContext?.previewRig.selectEntityContext(fp)
                  : modelContext?.previewRig.clearPreviewRig()
            "
            @mount-anim-file="(fp) => void modelContext?.previewRig.mountControllerAnimFile(fp)"
            @unmount-anim-file="(fp) => modelContext?.previewRig.unmountControllerAnimFile(fp)"
            @set-short-name-binding="
              (sn, cn) => modelContext?.previewRig.setShortNameBinding(sn, cn)
            "
            @auto-match-short-names="() => modelContext?.previewRig.autoMatchShortNames()"
          />
          <MolangSandboxPanel
            class="ma-ctrl-split__sandbox"
            :var-entries="controllerPreview.sandboxVarEntries.value"
            :moving-ground="controllerPreview.movingGround.value"
            :distance-moved="controllerPreview.distanceMoved.value"
            @update:var="(n, v) => controllerPreview?.setSandboxVar(n, v)"
            @update:moving-ground="(p) => controllerPreview?.setMovingGround(p)"
          />
        </div>
      </template>
    </AnimationTimelinePanel>

    <ModelInspectorPanel
      v-else
      :project-id="projectId"
      :doc="timelineDoc"
      :profile="profile"
      :selected-ids="tabState.selectedNodeIds"
      :selected-face-dir="tabState.selectedFaceDir"
      :preview-node-map="previewNodeMap"
      :display-mode-active="tabState.displayModeActive"
      :active-display-slot="tabState.activeDisplaySlot"
      :mannequin-variant="mannequinVariant"
      :vanilla-skin-loaded="vanillaSkinLoaded"
      :attachments="attachments"
      :project-files="projectFiles"
      :readonly="isVirtualDocReadonly"
      :has-renderable-model="modelContext?.hasModel.value"
      :available-attachment-bones="modelContext?.rigAttachments.availableBones.value ?? []"
      :attachments-loading="modelContext?.rigAttachments.loading.value ?? false"
      :rig-summary="rigSummary"
      @commit="(d, sel) => emit('commitDoc', d, sel)"
      @open-rig-setup="emit('openRigSetup')"
      @select-face="(dir) => emit('selectFace', dir)"
      @update:active-display-slot="(s) => emit('update:activeDisplaySlot', s)"
      @update:mannequin-variant="(v) => emit('update:mannequinVariant', v)"
      @update:display-slot-transform="(s, tf) => emit('update:displaySlotTransform', s, tf)"
      @update:attachments="(v) => emit('update:attachments', v)"
      @add-project-attachment="(fp) => void modelContext?.rigAttachments.addProjectAttachment(fp)"
      @add-external-attachment="() => void modelContext?.rigAttachments.addExternalAttachment()"
      @update-attachment="(id, patch) => modelContext?.rigAttachments.updateAttachment(id, patch)"
      @toggle-attachment-visible="(id) => modelContext?.rigAttachments.toggleAttachmentVisible(id)"
      @remove-attachment="(id) => modelContext?.rigAttachments.removeAttachment(id)"
    />
  </DockPanel>
</template>

<style scoped>
.ma-ctrl-split {
  flex: 1;
  min-height: 0;
  display: flex;
  gap: 8px;
}
.ma-ctrl-split__dag {
  flex: 1;
  min-width: 260px;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow-y: auto;
}
.ma-ctrl-split__sandbox {
  width: 268px;
  flex-shrink: 0;
  min-height: 0;
  overflow-y: auto;
}
@container timeline (max-width: 599px) {
  .ma-ctrl-split {
    flex-direction: column;
    overflow-y: auto;
    gap: 8px;
  }
  .ma-ctrl-split__dag {
    flex: 0 0 auto;
    min-width: 0;
    min-height: 0;
    width: 100%;
    overflow-y: visible;
  }
  .ma-ctrl-split__sandbox {
    width: 100%;
    flex: 0 0 auto;
    min-height: 140px;
    overflow-y: visible;
  }
}
</style>
