<script setup lang="ts">
/** Cascadeur 风格动画效率工具栏：区间衰减编辑、Tween Machine、增量叠加层与姿态镜像库。 */
import { computed, h } from 'vue'
import { useI18n } from 'vue-i18n'
import {
  NButton,
  NInputNumber,
  NSelect,
  NSlider,
  NSwitch,
  NTab,
  NTabs,
  type SelectOption
} from 'naive-ui'
import { Headphones, Plus, RotateCcw, Trash2, Volume2, VolumeX } from 'lucide-vue-next'
import type {
  AnimationClip,
  BoneChannel,
  IntervalDecayMode,
  PoseLibraryEntry,
  Vec3
} from '@workbench/mc-model-anim-engine'
import MarqueeText from '../../../../../components/base/MarqueeText.vue'
import type { AdditiveLayerEntry, IntervalEditState } from '../composables/use-anim-layers'

const props = defineProps<{
  readonly activeClip: AnimationClip | null
  readonly clips: readonly AnimationClip[]
  readonly currentTime: number
  readonly selectedBone: string
  readonly selectedChannel: BoneChannel
  readonly intervalEdit: IntervalEditState
  readonly tweenBias: number
  readonly additiveLayers: readonly AdditiveLayerEntry[]
  readonly poseLibrary: readonly PoseLibraryEntry[]
}>()

const emit = defineEmits<{
  'update:intervalEdit': [patch: Partial<IntervalEditState>]
  applyInterval: []
  'update:tweenBias': [bias: number]
  previewTween: [bias: number]
  commitTween: []
  addAdditiveLayer: [clipId: string]
  updateAdditiveLayer: [layerId: string, patch: Partial<AdditiveLayerEntry>]
  removeAdditiveLayer: [layerId: string]
  bakeAdditiveLayer: [layerId: string]
  capturePose: []
  applyPose: [poseId: string, mirror: boolean]
  removePose: [poseId: string]
}>()

const { t } = useI18n()
const tr = (k: string): string => t(`studioEditor.modelAnim.tools.${k}`)

const clipOptions = computed<SelectOption[]>(() =>
  props.clips.map((c) => ({ label: c.name || c.id, value: c.id }))
)
const canOperateBone = computed(() => Boolean(props.activeClip && props.selectedBone))

const rangeFields = [
  { key: 'startTime' as const, ph: 'startSec' },
  { key: 'endTime' as const, ph: 'endSec' }
] as const

const deltaAxes = [
  { axis: 0 as const, ph: 'deltaX' },
  { axis: 1 as const, ph: 'deltaY' },
  { axis: 2 as const, ph: 'deltaZ' }
] as const

function renderMarqueeLabel(option: SelectOption) {
  const text = String(option.label ?? '')
  return h(MarqueeText, { text, title: text })
}

function updateDeltaAxis(axis: 0 | 1 | 2, val: number | null): void {
  const next: [number, number, number] = [
    props.intervalEdit.delta[0],
    props.intervalEdit.delta[1],
    props.intervalEdit.delta[2]
  ]
  next[axis] = Number.isFinite(val) ? (val ?? 0) : 0
  emit('update:intervalEdit', { delta: next as Vec3 })
}

function handleAddLayer(): void {
  const fallback = props.clips.find((c) => c.id !== props.activeClip?.id) ?? props.clips[0]
  if (fallback) emit('addAdditiveLayer', fallback.id)
}

function handleTweenSlide(val: number): void {
  emit('update:tweenBias', val)
  emit('previewTween', val)
}

const patchInterval = (p: Partial<IntervalEditState>): void => emit('update:intervalEdit', p)
const patchLayer = (id: string, p: Partial<AdditiveLayerEntry>): void =>
  emit('updateAdditiveLayer', id, p)
</script>

<template>
  <div class="eff-grid">
    <section class="eff-card">
      <header class="eff-card__head">
        <span class="eff-card__title">{{ tr('intervalEdit') }}</span>
        <NSwitch
          size="small"
          :value="intervalEdit.enabled"
          @update:value="(v: boolean) => patchInterval({ enabled: v })"
        />
      </header>
      <NTabs
        type="segment"
        size="small"
        :value="intervalEdit.decayMode"
        @update:value="(v: string) => patchInterval({ decayMode: v as IntervalDecayMode })"
      >
        <NTab name="cosine">{{ tr('decayCosine') }}</NTab>
        <NTab name="gaussian">{{ tr('decayGaussian') }}</NTab>
      </NTabs>
      <div class="eff-pair">
        <NInputNumber
          v-for="rf in rangeFields"
          :key="rf.key"
          size="small"
          class="eff-num"
          :min="0"
          :step="0.05"
          :value="intervalEdit[rf.key]"
          :placeholder="tr(rf.ph)"
          @update:value="(v: number | null) => patchInterval({ [rf.key]: v ?? 0 })"
        />
      </div>
      <div class="eff-xyz">
        <NInputNumber
          v-for="item in deltaAxes"
          :key="item.axis"
          size="small"
          class="eff-num"
          :step="0.5"
          :value="intervalEdit.delta[item.axis]"
          :placeholder="tr(item.ph)"
          @update:value="(v: number | null) => updateDeltaAxis(item.axis, v)"
        />
      </div>
      <NButton size="small" type="primary" :disabled="!activeClip" @click="emit('applyInterval')">
        {{ tr('applyInterval') }}
      </NButton>
    </section>

    <section class="eff-card">
      <header class="eff-card__head">
        <span class="eff-card__title">{{ tr('tweenMachine') }}</span>
        <span class="eff-readout">{{ tweenBias.toFixed(2) }}</span>
      </header>
      <NSlider
        :min="-1"
        :max="1"
        :step="0.05"
        :value="tweenBias"
        :disabled="!canOperateBone"
        @update:value="handleTweenSlide"
      />
      <p class="eff-hint">{{ tr('tweenHint') }}</p>
      <div class="eff-actions">
        <NButton
          size="small"
          secondary
          class="eff-grow"
          :disabled="!canOperateBone"
          @click="emit('commitTween')"
        >
          {{ tr('tweenApply') }}
        </NButton>
        <NButton
          size="small"
          quaternary
          class="eff-icon-btn"
          :aria-label="tr('tweenReset')"
          @click="emit('update:tweenBias', 0)"
        >
          <template #icon><RotateCcw :size="13" /></template>
        </NButton>
      </div>
    </section>

    <section class="eff-card">
      <header class="eff-card__head">
        <span class="eff-card__title">{{ tr('additiveLayers') }}</span>
        <NButton size="small" secondary :disabled="clips.length === 0" @click="handleAddLayer">
          <template #icon><Plus :size="12" /></template>
          {{ tr('addLayer') }}
        </NButton>
      </header>
      <div v-if="additiveLayers.length > 0" class="eff-list">
        <div v-for="layer in additiveLayers" :key="layer.id" class="eff-row">
          <NSelect
            size="small"
            class="eff-row__sel"
            :value="layer.clipId"
            :options="clipOptions"
            :consistent-menu-width="false"
            :render-label="renderMarqueeLabel"
            @update:value="(v: string) => patchLayer(layer.id, { clipId: String(v) })"
          />
          <NSlider
            class="eff-row__slider"
            :min="0"
            :max="1"
            :step="0.05"
            :value="layer.weight"
            @update:value="(v: number) => patchLayer(layer.id, { weight: v })"
          />
          <span class="eff-readout">{{ layer.weight.toFixed(2) }}</span>
          <NButton
            size="small"
            quaternary
            class="eff-mini-btn"
            :type="layer.muted ? 'warning' : 'default'"
            :aria-label="tr('layerMute')"
            @click="patchLayer(layer.id, { muted: !layer.muted })"
          >
            <template #icon>
              <VolumeX v-if="layer.muted" :size="12" />
              <Volume2 v-else :size="12" />
            </template>
          </NButton>
          <NButton
            size="small"
            quaternary
            class="eff-mini-btn"
            :type="layer.solo ? 'primary' : 'default'"
            :aria-label="tr('layerSolo')"
            @click="patchLayer(layer.id, { solo: !layer.solo })"
          >
            <template #icon><Headphones :size="12" /></template>
          </NButton>
          <NButton
            size="small"
            secondary
            :disabled="!activeClip"
            @click="emit('bakeAdditiveLayer', layer.id)"
          >
            {{ tr('layerBake') }}
          </NButton>
          <NButton
            size="small"
            quaternary
            class="eff-mini-btn"
            :aria-label="tr('layerDelete')"
            @click="emit('removeAdditiveLayer', layer.id)"
          >
            <template #icon><Trash2 :size="12" /></template>
          </NButton>
        </div>
      </div>
      <p v-else class="eff-empty">{{ tr('noLayers') }}</p>
    </section>

    <section class="eff-card">
      <header class="eff-card__head">
        <span class="eff-card__title">{{ tr('poseLibrary') }}</span>
        <NButton size="small" secondary :disabled="!activeClip" @click="emit('capturePose')">
          <template #icon><Plus :size="12" /></template>
          {{ tr('capturePose') }}
        </NButton>
      </header>
      <div v-if="poseLibrary.length > 0" class="eff-list">
        <div v-for="pose in poseLibrary" :key="pose.id" class="eff-row">
          <MarqueeText class="eff-row__name" :text="pose.name" :title="pose.name" />
          <NButton
            size="small"
            secondary
            :disabled="!activeClip"
            @click="emit('applyPose', pose.id, false)"
          >
            {{ tr('applyPose') }}
          </NButton>
          <NButton
            size="small"
            quaternary
            :disabled="!activeClip"
            @click="emit('applyPose', pose.id, true)"
          >
            {{ tr('mirrorPose') }}
          </NButton>
          <NButton
            size="small"
            quaternary
            class="eff-mini-btn"
            :aria-label="tr('deletePose')"
            @click="emit('removePose', pose.id)"
          >
            <template #icon><Trash2 :size="12" /></template>
          </NButton>
        </div>
      </div>
      <p v-else class="eff-empty">{{ tr('noPoses') }}</p>
    </section>
  </div>
</template>

<style scoped>
.eff-grid {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
  gap: 8px;
  align-content: start;
  font-size: var(--nw-fs-xs);
}
.eff-card {
  padding: 8px;
  background: var(--nw-bg-raised);
  border: 1px solid var(--nw-border);
  border-radius: var(--nw-radius-sm);
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}
.eff-card__head {
  justify-content: space-between;
  min-height: var(--nw-h-sm);
}
.eff-card__head,
.eff-actions,
.eff-row {
  display: flex;
  align-items: center;
  gap: 4px;
}
.eff-card__title {
  font-weight: 600;
  color: var(--nw-text);
}
.eff-pair,
.eff-xyz {
  display: grid;
  gap: 4px;
}
.eff-pair {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}
.eff-xyz {
  grid-template-columns: repeat(3, minmax(0, 1fr));
}
.eff-num,
.eff-readout {
  font-family: var(--nw-mono);
  font-variant-numeric: tabular-nums;
}
.eff-num {
  width: 100%;
}
.eff-readout {
  min-width: 40px;
  text-align: right;
  color: var(--nw-text-2);
}
.eff-hint,
.eff-empty {
  margin: 0;
  color: var(--nw-text-3);
}
.eff-empty {
  padding: 8px 0;
  text-align: center;
}
.eff-grow,
.eff-row__name {
  flex: 1;
  min-width: 0;
}
.eff-icon-btn {
  width: var(--nw-h-sm);
  height: var(--nw-h-sm);
  padding: 0;
}
.eff-list {
  max-height: 120px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.eff-row {
  min-height: var(--nw-h-sm);
  min-width: 0;
}
.eff-row__sel {
  flex: 1 1 88px;
  min-width: 72px;
}
.eff-row__slider {
  flex: 1 1 60px;
  min-width: 48px;
}
.eff-row__name {
  color: var(--nw-text-2);
}
.eff-mini-btn {
  width: 24px;
  height: 24px;
  padding: 0;
  flex-shrink: 0;
}
</style>
