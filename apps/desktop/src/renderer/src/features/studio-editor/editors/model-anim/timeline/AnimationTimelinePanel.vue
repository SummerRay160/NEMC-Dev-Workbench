<script setup lang="ts">
/** 动画时间轴面板：双行紧凑头栏、音频同步宿主与五模式时间轴分发。 */
import { computed, h, ref, toRef, watch, type Ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { NButton, NSelect, NTag, NTooltip, type SelectOption } from 'naive-ui'
import { FilePlus2, Save } from 'lucide-vue-next'
import type {
  AnimationClip,
  BoneChannel,
  ClipAudioBinding,
  ModelFormatProfile,
  RigCombatFrame,
  SceneDocument
} from '@workbench/mc-model-anim-engine'
import type { ProjectAssetEntry } from '../../../../../../../shared/dto/studio-editor'
import MarqueeText from '../../../../../components/base/MarqueeText.vue'
import { useTimelineAudioSync } from '../composables/timeline-audio-sync'
import type { TimelinePlaybackState } from '../rendering/types'
import CreateAnimationDialog from './CreateAnimationDialog.vue'
import TimelineBodyHost, { type TimelineWorkspaceMode } from './TimelineBodyHost.vue'
import TimelineTransportBar from './TimelineTransportBar.vue'
import { createStarterClip } from './timeline-ops'

const props = withDefaults(
  defineProps<{
    readonly doc: SceneDocument | null
    readonly profile?: ModelFormatProfile | null
    readonly clips: readonly AnimationClip[]
    readonly timeline: TimelinePlaybackState
    readonly playbackTimeRef?: Ref<number>
    readonly molangVars: Record<string, number>
    readonly selectedIds: readonly string[]
    readonly tabId?: string | null
    readonly projectId?: string | null
    readonly activeFilePath?: string | null
    readonly projectFiles?: readonly ProjectAssetEntry[]
    readonly combatFrames?: readonly RigCombatFrame[]
    readonly timelineMode?: TimelineWorkspaceMode
    readonly canPlayController?: boolean
    readonly showMountedTargetBar?: boolean
    readonly mountedKind?: 'none' | 'animation' | 'controller'
    readonly mountedTargetFilePath?: string | null
    readonly mountedTargetRelativePath?: string | null
    readonly mountedDirty?: boolean
    readonly mountedSaving?: boolean
    readonly mountedHasPendingEdits?: boolean
    readonly audioTrack?: ClipAudioBinding | null
  }>(),
  {
    profile: null,
    tabId: null,
    playbackTimeRef: undefined,
    projectId: null,
    activeFilePath: null,
    projectFiles: () => [],
    combatFrames: () => [],
    timelineMode: undefined,
    canPlayController: false,
    showMountedTargetBar: false,
    mountedKind: 'none',
    mountedTargetFilePath: null,
    mountedTargetRelativePath: null,
    mountedDirty: false,
    mountedSaving: false,
    mountedHasPendingEdits: false,
    audioTrack: undefined
  }
)

const emit = defineEmits<{
  'update:timeline': [next: TimelinePlaybackState]
  'update:clips': [next: readonly AnimationClip[]]
  'update:molangVars': [next: Record<string, number>]
  'update:combatFrames': [next: readonly RigCombatFrame[]]
  'update:timelineMode': [mode: TimelineWorkspaceMode]
  'update:audioTrack': [next: ClipAudioBinding | null]
  selectBoneNode: [nodeId: string]
  mountAnimationFile: [filePath: string]
  clearMountedTarget: []
  createAnimationFile: [
    payload: { readonly packRoot: string; readonly fileName: string; readonly clipName?: string }
  ]
  saveMountedTarget: []
}>()

defineSlots<{
  tools?: () => unknown
  controller?: () => unknown
}>()

const { t } = useI18n()
const createDialogOpen = ref(false)
const selectedBone = ref('')
const selectedChannel = ref<BoneChannel>('rotation')
const selectedKfId = ref<string | null>(null)

const mountTargetOptions = computed<SelectOption[]>(() =>
  props.projectFiles
    .filter((f) => f.assetKind === 'animation' || f.assetKind === 'animation_controller')
    .map((f) => ({ label: f.relativePath, value: f.filePath }))
)

const hasMountedTarget = computed(
  () => props.mountedKind === 'animation' && Boolean(props.mountedTargetFilePath)
)

function renderMarqueeLabel(option: SelectOption) {
  const text = String(option.label ?? '')
  return h(MarqueeText, { text, title: text })
}

function handleMountSelect(val: string | null): void {
  if (val) emit('mountAnimationFile', val)
  else emit('clearMountedTarget')
}

function handleCreateSubmit(payload: {
  readonly packRoot: string
  readonly fileName: string
  readonly clipName?: string
}): void {
  emit('createAnimationFile', payload)
  createDialogOpen.value = false
}

const activeClip = computed(
  () => props.clips.find((c) => c.id === props.timeline.clipId) ?? props.clips[0] ?? null
)
const clipDuration = computed(() =>
  Math.max(0.1, activeClip.value?.length || props.timeline.duration || 2)
)

const audioSync = useTimelineAudioSync({
  tabId: toRef(props, 'tabId'),
  projectId: toRef(props, 'projectId'),
  activeClip,
  timeline: toRef(props, 'timeline'),
  playbackTime: props.playbackTimeRef,
  audioTrack: toRef(props, 'audioTrack'),
  onUpdateAudioTrack: (next) => emit('update:audioTrack', next)
})

const boneOptions = computed(() => {
  const names = new Set<string>()
  if (props.doc) {
    for (const node of Object.values(props.doc.nodes)) {
      if (node.kind === 'group') names.add(node.name)
    }
  }
  for (const tr of activeClip.value?.tracks ?? []) names.add(tr.boneName)
  return [...names].map((n) => ({ label: n, value: n }))
})

function resolveSelectedBoneName(ids: readonly string[]): string | null {
  if (!props.doc || ids.length === 0) return null
  for (const id of ids) {
    let cur = props.doc.nodes[id]
    while (cur) {
      if (cur.kind === 'group') return cur.name
      cur = cur.parentId ? props.doc.nodes[cur.parentId] : undefined
    }
  }
  return null
}

watch(
  () => props.selectedIds,
  (ids) => {
    const boneName = resolveSelectedBoneName(ids)
    if (!boneName) return
    const match = boneOptions.value.find((b) => b.value.toLowerCase() === boneName.toLowerCase())
    if (match) selectedBone.value = match.value
  },
  { immediate: true }
)

watch(
  boneOptions,
  (list) => {
    const first = list[0]
    if (first && !list.some((b) => b.value === selectedBone.value)) {
      selectedBone.value = first.value
    }
  },
  { immediate: true }
)

function handleBoneSelect(boneName: string): void {
  selectedBone.value = boneName
  if (!props.doc) return
  const lower = boneName.toLowerCase()
  const match = Object.values(props.doc.nodes).find(
    (n) => n.kind === 'group' && n.name.toLowerCase() === lower
  )
  if (match) emit('selectBoneNode', match.id)
}

function handleCreateClip(): void {
  const created = createStarterClip(props.clips.length + 1)
  emit('update:clips', [...props.clips, created])
  emit('update:timeline', { ...props.timeline, clipId: created.id, duration: created.length })
}
</script>

<template>
  <div class="tl">
    <div class="tl__inner">
      <div class="tl__row1">
        <div v-if="showMountedTargetBar" class="tl__mount-bar">
          <NSelect
            size="small"
            clearable
            filterable
            class="tl__mount-sel"
            :value="mountedTargetFilePath"
            :options="mountTargetOptions"
            :consistent-menu-width="false"
            :render-label="renderMarqueeLabel"
            :placeholder="t('studioEditor.modelAnim.mountedAnim.mountExisting')"
            @update:value="handleMountSelect"
          />
          <span v-if="mountedDirty" class="tl__mount-dot" />
          <NTooltip>
            <template #trigger>
              <NButton
                size="small"
                secondary
                class="tl__mount-btn"
                :aria-label="t('studioEditor.modelAnim.mountedAnim.createNew')"
                @click="createDialogOpen = true"
              >
                <template #icon><FilePlus2 :size="12" /></template>
              </NButton>
            </template>
            {{ t('studioEditor.modelAnim.mountedAnim.createNew') }}
          </NTooltip>
          <NTooltip>
            <template #trigger>
              <NButton
                size="small"
                class="tl__mount-btn"
                :type="mountedDirty ? 'primary' : 'default'"
                :secondary="!mountedDirty"
                :disabled="!hasMountedTarget || !mountedDirty"
                :loading="mountedSaving"
                :aria-label="t('studioEditor.modelAnim.mountedAnim.saveTarget')"
                @click="emit('saveMountedTarget')"
              >
                <template #icon><Save :size="12" /></template>
              </NButton>
            </template>
            {{ t('studioEditor.modelAnim.mountedAnim.saveTarget') }}
          </NTooltip>
          <NTag
            v-if="!hasMountedTarget && mountedHasPendingEdits && mountedKind !== 'controller'"
            size="small"
            type="warning"
            :bordered="false"
            class="tl__mount-tag"
          >
            {{ t('studioEditor.modelAnim.mountedAnim.unsavedPrompt') }}
          </NTag>
          <NTag
            v-else-if="mountedKind === 'controller' && mountedTargetRelativePath"
            size="small"
            type="info"
            :bordered="false"
            class="tl__mount-tag"
          >
            {{
              t('studioEditor.modelAnim.mountedAnim.controllerMountHint', {
                name: mountedTargetRelativePath.split('/').at(-1) ?? mountedTargetRelativePath
              })
            }}
          </NTag>
        </div>

        <TimelineTransportBar
          :clips="clips"
          :active-clip="activeClip"
          :clip-duration="clipDuration"
          :timeline="timeline"
          :playback-time-ref="playbackTimeRef"
          :can-play-controller="canPlayController"
          @update:timeline="(v) => emit('update:timeline', v)"
          @create-clip="handleCreateClip"
        />
      </div>

      <TimelineBodyHost
        :doc="doc"
        :profile="profile"
        :clips="clips"
        :active-clip="activeClip"
        :clip-duration="clipDuration"
        :timeline="timeline"
        :playback-time-ref="playbackTimeRef"
        :molang-vars="molangVars"
        :bone-options="boneOptions"
        :selected-bone="selectedBone"
        :selected-channel="selectedChannel"
        :selected-kf-id="selectedKfId"
        :tab-id="tabId"
        :project-id="projectId"
        :combat-frames="combatFrames"
        :mode="timelineMode"
        :audio-state="audioSync.audioState.value"
        :audio-entries="audioSync.audioEntries.value"
        :waveform-peaks="audioSync.waveformPeaks.value"
        :scrub-audition="audioSync.scrubAudition.value"
        :loading-audio="audioSync.loadingAudio.value"
        :importing-audio="audioSync.importingAudio.value"
        @update:timeline="(v) => emit('update:timeline', v)"
        @update:clips="(v) => emit('update:clips', v)"
        @update:molang-vars="(v) => emit('update:molangVars', v)"
        @update:selected-bone="handleBoneSelect"
        @update:selected-channel="(c) => (selectedChannel = c)"
        @update:selected-kf-id="(id) => (selectedKfId = id)"
        @update:combat-frames="(v) => emit('update:combatFrames', v)"
        @update:mode="(m) => emit('update:timelineMode', m)"
        @update:audio-state="audioSync.updateAudioState"
        @update:scrub-audition="(v) => (audioSync.scrubAudition.value = v)"
        @import-audio="() => void audioSync.importLocalAudio()"
        @audition="audioSync.auditionAtTime"
      >
        <template #tools><slot name="tools" /></template>
        <template #controller><slot name="controller" /></template>
      </TimelineBodyHost>

      <CreateAnimationDialog
        :show="createDialogOpen"
        :project-files="projectFiles"
        :active-file-path="activeFilePath"
        :busy="mountedSaving"
        @close="createDialogOpen = false"
        @create="handleCreateSubmit"
      />
    </div>
  </div>
</template>

<style scoped>
.tl {
  container-type: inline-size;
  container-name: timeline;
  flex: 1;
  width: 100%;
  background: var(--nw-bg-panel);
  min-height: 0;
  display: flex;
  flex-direction: column;
}
.tl__inner {
  --nw-timeline-gutter-w: 176px;
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  padding: 4px 8px;
  gap: 4px;
  font-size: var(--nw-fs-xs);
}
.tl__row1 {
  min-height: 28px;
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: nowrap;
  overflow-x: auto;
  scrollbar-width: none;
  flex-shrink: 0;
}
.tl__row1::-webkit-scrollbar {
  display: none;
}
.tl__mount-bar {
  display: inline-flex;
  align-items: center;
  flex-wrap: nowrap;
  gap: 4px;
  padding-right: 6px;
  border-right: 1px solid var(--nw-border);
  flex-shrink: 0;
}
.tl__mount-sel {
  width: 136px;
  min-width: 88px;
  flex-shrink: 0;
}
.tl__mount-btn {
  width: 26px;
  height: 26px;
  padding: 0;
  flex-shrink: 0;
}
.tl__mount-tag {
  flex-shrink: 0;
}
.tl__mount-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--nw-warning);
  flex-shrink: 0;
}
@container timeline (max-width: 599px) {
  .tl__inner {
    --nw-timeline-gutter-w: 124px;
  }
  .tl__row1 {
    flex-wrap: wrap;
    overflow-x: visible;
  }
}
</style>
