<script setup lang="ts">
/** 五模式时间轴主体宿主：摄影表、曲线图、战斗帧，以及工具与状态机具名插槽。 */
import { computed, ref, watch, type Ref } from 'vue'
import { useI18n } from 'vue-i18n'
import type { SelectOption } from 'naive-ui'
import type {
  AnimationClip,
  BoneChannel,
  Keyframe,
  ModelFormatProfile,
  RigCombatFrame,
  SceneDocument
} from '@workbench/mc-model-anim-engine'
import type { ProjectAudioEntry } from '../../../../../../../shared/dto/studio-editor'
import { collapseTransition } from '../../../../../lib/collapse-transition'
import { collectClipMolangVars } from '../composables/animation-pose-eval'
import type { AudioTrackState } from '../composables/timeline-audio-sync'
import type { TimelinePlaybackState } from '../rendering/types'
import CombatFrameTrack from './CombatFrameTrack.vue'
import DopeSheetCanvas from './DopeSheetCanvas.vue'
import EffectTrackRow from './EffectTrackRow.vue'
import GraphEditorCanvas from './GraphEditorCanvas.vue'
import TimelineKeyframeEditor from './TimelineKeyframeEditor.vue'
import TimelineModeHeader from './TimelineModeHeader.vue'
import {
  removeKeyframeFromClip,
  upsertKeyframeOnClip,
  type TimelineWorkspaceMode
} from './timeline-ops'
import { makePoseSampledKeyframe } from './timeline-pose-sample'

export type { TimelineWorkspaceMode }

const props = withDefaults(
  defineProps<{
    readonly doc: SceneDocument | null
    readonly profile?: ModelFormatProfile | null
    readonly clips: readonly AnimationClip[]
    readonly activeClip: AnimationClip | null
    readonly clipDuration: number
    readonly timeline: TimelinePlaybackState
    readonly playbackTimeRef?: Ref<number>
    readonly molangVars: Record<string, number>
    readonly boneOptions: readonly SelectOption[]
    readonly selectedBone: string
    readonly selectedChannel: BoneChannel
    readonly selectedKfId: string | null
    readonly tabId?: string | null
    readonly projectId?: string | null
    readonly combatFrames?: readonly RigCombatFrame[]
    readonly mode?: TimelineWorkspaceMode
    readonly audioState: AudioTrackState
    readonly audioEntries: readonly ProjectAudioEntry[]
    readonly waveformPeaks: Float32Array | null
    readonly scrubAudition: boolean
    readonly loadingAudio: boolean
    readonly importingAudio: boolean
  }>(),
  {
    profile: null,
    playbackTimeRef: undefined,
    tabId: null,
    projectId: null,
    combatFrames: () => [],
    mode: undefined
  }
)

const emit = defineEmits<{
  'update:timeline': [next: TimelinePlaybackState]
  'update:clips': [next: readonly AnimationClip[]]
  'update:molangVars': [next: Record<string, number>]
  'update:selectedBone': [bone: string]
  'update:selectedChannel': [channel: BoneChannel]
  'update:selectedKfId': [kfId: string | null]
  'update:combatFrames': [next: readonly RigCombatFrame[]]
  'update:mode': [mode: TimelineWorkspaceMode]
  'update:audioState': [patch: Partial<AudioTrackState>]
  'update:scrubAudition': [val: boolean]
  importAudio: []
  audition: [timeSec: number]
}>()

defineSlots<{
  tools?: () => unknown
  controller?: () => unknown
}>()

const { t } = useI18n()
const internalMode = ref<TimelineWorkspaceMode>(props.mode ?? 'dopesheet')
const showEffects = ref(false)
const showExprDrawer = ref(false)
const snapEnabled = ref(true)
const canPaste = ref(false)
const hasDopeSelection = ref(false)
const dopeCanvasRef = ref<InstanceType<typeof DopeSheetCanvas> | null>(null)
const tMin = ref(0)
const tMax = ref(Math.max(0.5, props.clipDuration))

watch(
  () => props.mode,
  (m) => {
    if (m) internalMode.value = m
  }
)

watch(
  () => props.clipDuration,
  (dur) => {
    tMin.value = 0
    tMax.value = Math.max(0.5, dur)
  }
)

const activeMode = computed<TimelineWorkspaceMode>({
  get: () => props.mode ?? internalMode.value,
  set: (v) => {
    internalMode.value = v
    emit('update:mode', v)
  }
})

const activeTrack = computed(
  () =>
    props.activeClip?.tracks.find(
      (tr) =>
        tr.boneName.toLowerCase() === props.selectedBone.toLowerCase() &&
        tr.channel === props.selectedChannel
    ) ?? null
)
const keyframes = computed(() =>
  [...(activeTrack.value?.keyframes ?? [])].sort((a, b) => a.time - b.time)
)
const activeKf = computed<Keyframe | null>(
  () => keyframes.value.find((k) => k.id === props.selectedKfId) ?? keyframes.value[0] ?? null
)
const clipVarNames = computed(() => collectClipMolangVars(props.activeClip))

function updateClip(nextClip: AnimationClip): void {
  emit(
    'update:clips',
    props.clips.map((c) => (c.id === nextClip.id ? nextClip : c))
  )
}

function handleAddKf(): void {
  if (!props.activeClip || !props.selectedBone) return
  if (activeMode.value === 'dopesheet' && dopeCanvasRef.value) {
    dopeCanvasRef.value.insertPoseKeyframe()
    return
  }
  const kf = makePoseSampledKeyframe({
    doc: props.doc,
    clip: props.activeClip,
    currentTime: props.playbackTimeRef?.value ?? props.timeline.currentTime,
    boneName: props.selectedBone,
    channel: props.selectedChannel,
    vars: props.molangVars,
    profile: props.profile
  })
  emit('update:selectedKfId', kf.id)
  updateClip(
    upsertKeyframeOnClip(props.activeClip, {
      boneName: props.selectedBone,
      channel: props.selectedChannel,
      keyframe: kf
    })
  )
}

function handleDeleteKf(): void {
  if (activeMode.value === 'dopesheet' && dopeCanvasRef.value) {
    dopeCanvasRef.value.deleteSelected()
    return
  }
  if (!props.activeClip || !props.selectedBone || !activeKf.value) return
  updateClip(
    removeKeyframeFromClip(props.activeClip, {
      boneName: activeTrack.value?.boneName ?? props.selectedBone,
      channel: props.selectedChannel,
      keyframeId: activeKf.value.id
    })
  )
}

function patchActiveKf(nextKf: Keyframe): void {
  if (!props.activeClip || !props.selectedBone) return
  updateClip(
    upsertKeyframeOnClip(props.activeClip, {
      boneName: activeTrack.value?.boneName ?? props.selectedBone,
      channel: props.selectedChannel,
      keyframe: nextKf
    })
  )
}
</script>

<template>
  <div class="tl-host">
    <TimelineModeHeader
      :mode="activeMode"
      :bone-options="boneOptions"
      :selected-bone="selectedBone"
      :selected-channel="selectedChannel"
      :has-active-clip="Boolean(activeClip)"
      :has-active-kf="activeMode === 'dopesheet' ? hasDopeSelection : Boolean(activeKf)"
      :show-effects="showEffects"
      :show-expr-drawer="showExprDrawer"
      :snap-enabled="snapEnabled"
      :can-paste="canPaste"
      :loop-enabled="timeline.loopRange?.enabled ?? false"
      @update:mode="(m) => (activeMode = m)"
      @update:selected-bone="(b) => emit('update:selectedBone', b)"
      @update:show-effects="(v) => (showEffects = v)"
      @update:show-expr-drawer="(v) => (showExprDrawer = v)"
      @update:snap-enabled="(v) => (snapEnabled = v)"
      @add-keyframe="handleAddKf"
      @delete-keyframe="handleDeleteKf"
      @copy="dopeCanvasRef?.copy()"
      @paste="dopeCanvasRef?.paste()"
      @shift="(s) => dopeCanvasRef?.shift(s)"
      @scale="(f) => dopeCanvasRef?.scale(f)"
      @add-bookmark="dopeCanvasRef?.addBookmark()"
      @toggle-loop-range="dopeCanvasRef?.toggleLoopRange()"
    />

    <div class="tl-host__body">
      <template v-if="activeMode === 'dopesheet' && activeClip">
        <DopeSheetCanvas
          ref="dopeCanvasRef"
          :doc="doc"
          :profile="profile"
          :clip="activeClip"
          :clips="clips"
          :timeline="timeline"
          :playback-time-ref="playbackTimeRef"
          :molang-vars="molangVars"
          :selected-bone="selectedBone"
          :selected-channel="selectedChannel"
          :selected-kf-id="selectedKfId"
          :t-min="tMin"
          :t-max="tMax"
          :snap-enabled="snapEnabled"
          @update:timeline="(v) => emit('update:timeline', v)"
          @update:clips="(v) => emit('update:clips', v)"
          @update:selected-bone="(b) => emit('update:selectedBone', b)"
          @update:selected-channel="(c) => emit('update:selectedChannel', c)"
          @update:selected-kf-id="(id) => emit('update:selectedKfId', id)"
          @update:view-window="(lo, hi) => ((tMin = lo), (tMax = hi))"
          @update:can-paste="(v) => (canPaste = v)"
          @update:has-selection="(v) => (hasDopeSelection = v)"
          @audition="(timeSec) => emit('audition', timeSec)"
        />
        <Transition name="nw-collapse" v-bind="collapseTransition">
          <EffectTrackRow
            v-if="showEffects"
            :project-id="projectId"
            :clip="activeClip"
            :clips="clips"
            :timeline="timeline"
            :playback-time-ref="playbackTimeRef"
            :t-min="tMin"
            :t-max="tMax"
            :audio-state="audioState"
            :audio-entries="audioEntries"
            :waveform-peaks="waveformPeaks"
            :scrub-audition="scrubAudition"
            :loading-audio="loadingAudio"
            :importing-audio="importingAudio"
            @update:timeline="(v) => emit('update:timeline', v)"
            @update:clips="(v) => emit('update:clips', v)"
            @update:audio-state="(p) => emit('update:audioState', p)"
            @update:scrub-audition="(v) => emit('update:scrubAudition', v)"
            @import-audio="emit('importAudio')"
            @audition="(timeSec) => emit('audition', timeSec)"
          />
        </Transition>
        <Transition name="nw-collapse" v-bind="collapseTransition">
          <div v-if="showExprDrawer" class="tl-host__drawer">
            <div class="tl-host__drawer-scroll">
              <TimelineKeyframeEditor
                :active-kf="activeKf"
                :selected-bone="selectedBone"
                :selected-channel="selectedChannel"
                :clip-var-names="clipVarNames"
                :molang-vars="molangVars"
                @patch-kf="patchActiveKf"
                @update:molang-vars="(v) => emit('update:molangVars', v)"
              />
            </div>
          </div>
        </Transition>
      </template>

      <GraphEditorCanvas
        v-else-if="activeMode === 'graph' && activeClip"
        :clip="activeClip"
        :clips="clips"
        :timeline="timeline"
        :playback-time-ref="playbackTimeRef"
        :selected-bone="selectedBone"
        :selected-channel="selectedChannel"
        :selected-kf-id="selectedKfId"
        :t-min="tMin"
        :t-max="tMax"
        @update:clips="(v) => emit('update:clips', v)"
        @update:selected-bone="(b) => emit('update:selectedBone', b)"
        @update:selected-channel="(c) => emit('update:selectedChannel', c)"
        @update:selected-kf-id="(id) => emit('update:selectedKfId', id)"
      />

      <CombatFrameTrack
        v-else-if="activeMode === 'combat' && activeClip"
        :tab-id="tabId"
        :clip-name="activeClip.name"
        :clip-duration="clipDuration"
        :current-time="
          activeMode === 'combat'
            ? (playbackTimeRef?.value ?? timeline.currentTime)
            : timeline.currentTime
        "
        :frames="combatFrames"
        @update:frames="(v) => emit('update:combatFrames', v)"
      />

      <slot v-else-if="activeMode === 'tools'" name="tools" />
      <slot v-else-if="activeMode === 'controller'" name="controller" />
      <p v-else class="tl-host__empty">{{ t('studioEditor.modelAnim.timeline.noClips') }}</p>
    </div>
  </div>
</template>

<style scoped>
.tl-host {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.tl-host__body {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
  overflow-y: auto;
  overflow-x: hidden;
}
.tl-host__drawer {
  flex-shrink: 0;
}
.tl-host__drawer-scroll {
  display: flex;
  flex-direction: column;
  gap: 4px;
  max-height: 148px;
  overflow-y: auto;
}
.tl-host__empty {
  margin: 16px 0;
  text-align: center;
  color: var(--nw-text-3);
}
</style>
