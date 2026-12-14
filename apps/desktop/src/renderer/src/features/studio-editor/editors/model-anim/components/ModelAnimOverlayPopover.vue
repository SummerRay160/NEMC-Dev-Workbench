<script setup lang="ts">
/** 动作视口叠加层浮层：3D 运动轨迹（最多 8 路）、前红后蓝洋葱皮与移动地面模拟开关。 */
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { NButton, NInputNumber, NPopover, NSlider, NSwitch, NTag } from 'naive-ui'
import { Sparkles } from 'lucide-vue-next'
import type { MotionTrailOverlayConfig, OnionSkinOverlayConfig } from '../viewport'
import type { CentralPoseResetScope } from '../composables/ik-pose-reset'
import type { MovingGroundConfig } from '../composables/use-controller-preview'
import { RigIkOverlaySection, type RigOverlayUiState } from '../rig'
import ModelAnimOverlaySection from './ModelAnimOverlaySection.vue'

const props = withDefaults(
  defineProps<{
    readonly trailConfig?: MotionTrailOverlayConfig
    readonly onionConfig?: OnionSkinOverlayConfig
    readonly unlockTrailPosition?: boolean
    readonly movingGround?: MovingGroundConfig
    readonly trackedTrailCount?: number
    readonly rigOverlay?: RigOverlayUiState
    readonly hasModel?: boolean
    readonly hasActiveClip?: boolean
    readonly canBend?: boolean
    readonly bendAvailableReason?: string
    readonly physicsGhostEnabled?: boolean
    readonly physicsDrawerOpen?: boolean
    readonly hasDraft?: boolean
    readonly draftOverlayVisible?: boolean
  }>(),
  {
    trailConfig: () => ({ enabled: false, showDots: true, showTangents: true }),
    onionConfig: () => ({
      enabled: false,
      preCount: 2,
      postCount: 2,
      frameStep: 1,
      wireframe: false,
      fps: 30
    }),
    unlockTrailPosition: false,
    movingGround: () => ({ enabled: false, speed: 4, angleDeg: 0 }),
    trackedTrailCount: 0,
    rigOverlay: () => ({
      ikEnabled: false,
      showPoleVectors: true,
      showJointLimits: true,
      bendEnabled: false,
      deformationMode: 'flexible_dqs',
      torsoFollow: false,
      torsoFollowStiffness: 0.5,
      headLookAt: false
    }),
    hasModel: false,
    hasActiveClip: false,
    canBend: false,
    bendAvailableReason: '',
    physicsGhostEnabled: false,
    physicsDrawerOpen: false,
    hasDraft: false,
    draftOverlayVisible: true
  }
)

const emit = defineEmits<{
  'update:trailConfig': [patch: Partial<MotionTrailOverlayConfig>]
  'update:onionConfig': [patch: Partial<OnionSkinOverlayConfig>]
  'update:unlockTrailPosition': [unlocked: boolean]
  'update:movingGround': [patch: Partial<MovingGroundConfig>]
  'update:rigOverlay': [patch: Partial<RigOverlayUiState>]
  'update:physicsGhostEnabled': [enabled: boolean]
  'update:draftOverlayVisible': [visible: boolean]
  compareDraft: []
  openRigSetup: []
  openPhysicsSim: []
  resetCentralPose: [scope?: CentralPoseResetScope]
}>()

const { t } = useI18n()
const tr = (key: string, params?: Record<string, unknown>): string =>
  t(`studioEditor.modelAnim.tools.${key}`, params ?? {})

const popoverOpen = ref(false)

function closeAndEmit(ev: 'openRigSetup' | 'openPhysicsSim'): void {
  popoverOpen.value = false
  if (ev === 'openRigSetup') emit('openRigSetup')
  else emit('openPhysicsSim')
}

const hasActiveOverlay = computed(
  () =>
    props.trailConfig.enabled ||
    props.onionConfig.enabled ||
    props.movingGround.enabled ||
    props.rigOverlay.ikEnabled ||
    props.rigOverlay.bendEnabled ||
    props.physicsGhostEnabled ||
    props.physicsDrawerOpen ||
    (props.hasDraft && props.draftOverlayVisible)
)

function clampInt(
  val: number | null,
  bounds: { readonly min: number; readonly max: number; readonly fb: number }
): number {
  const n = val === null || !Number.isFinite(val) ? bounds.fb : Math.round(val)
  return n < bounds.min ? bounds.min : n > bounds.max ? bounds.max : n
}
</script>

<template>
  <NPopover v-model:show="popoverOpen" trigger="click" placement="bottom" :width="316">
    <template #trigger>
      <NButton
        size="small"
        :type="hasActiveOverlay ? 'primary' : 'default'"
        :secondary="hasActiveOverlay"
        :quaternary="!hasActiveOverlay"
        class="ma-ov-btn"
      >
        <template #icon><Sparkles :size="13" /></template>
        <span>{{ tr('overlaysBtn') }}</span>
        <span v-if="hasActiveOverlay" class="ma-ov-btn__dot" />
      </NButton>
    </template>

    <div class="ma-ov-pop">
      <div class="ma-ov-pop__sec">
        <div class="ma-ov-pop__head">
          <span class="ma-ov-pop__title">{{ tr('motionTrailSection') }}</span>
          <NTag size="small" :type="trackedTrailCount > 0 ? 'info' : 'default'">
            {{ tr('motionTrailCount', { n: Math.min(8, trackedTrailCount) }) }}
          </NTag>
        </div>
        <label class="ma-ov-pop__sw">
          <span>{{ tr('motionTrailEnable') }}</span>
          <NSwitch
            size="small"
            :value="trailConfig.enabled"
            @update:value="(v) => emit('update:trailConfig', { enabled: v })"
          />
        </label>
        <label class="ma-ov-pop__sw">
          <span>{{ tr('motionTrailDots') }}</span>
          <NSwitch
            size="small"
            :disabled="!trailConfig.enabled"
            :value="trailConfig.showDots ?? true"
            @update:value="(v) => emit('update:trailConfig', { showDots: v })"
          />
        </label>
        <label class="ma-ov-pop__sw">
          <span>{{ tr('motionTrailTangents') }}</span>
          <NSwitch
            size="small"
            :disabled="!trailConfig.enabled"
            :value="trailConfig.showTangents ?? true"
            @update:value="(v) => emit('update:trailConfig', { showTangents: v })"
          />
        </label>
        <label class="ma-ov-pop__sw">
          <span>{{ tr('motionTrailUnlockPos') }}</span>
          <NSwitch
            size="small"
            :disabled="!trailConfig.enabled"
            :value="unlockTrailPosition"
            @update:value="(v) => emit('update:unlockTrailPosition', v)"
          />
        </label>
      </div>

      <div class="ma-ov-pop__sec">
        <div class="ma-ov-pop__head">
          <span class="ma-ov-pop__title">{{ tr('onionSkinSection') }}</span>
          <NSwitch
            size="small"
            :value="onionConfig.enabled"
            @update:value="(v) => emit('update:onionConfig', { enabled: v })"
          />
        </div>
        <div class="ma-ov-pop__grid">
          <label v-for="k in ['preCount', 'postCount'] as const" :key="k" class="ma-ov-pop__field">
            <span>{{ tr(k === 'preCount' ? 'onionPreCount' : 'onionPostCount') }}</span>
            <NInputNumber
              size="small"
              class="ma-ov-pop__num"
              :min="0"
              :max="3"
              :step="1"
              :disabled="!onionConfig.enabled"
              :value="onionConfig[k]"
              @update:value="
                (v) => emit('update:onionConfig', { [k]: clampInt(v, { min: 0, max: 3, fb: 2 }) })
              "
            />
          </label>
        </div>
        <div class="ma-ov-pop__grid">
          <label class="ma-ov-pop__field">
            <span>{{ tr('onionFrameStep') }}</span>
            <NInputNumber
              size="small"
              class="ma-ov-pop__num"
              :min="1"
              :max="10"
              :step="1"
              :disabled="!onionConfig.enabled"
              :value="onionConfig.frameStep"
              @update:value="
                (v) =>
                  emit('update:onionConfig', { frameStep: clampInt(v, { min: 1, max: 10, fb: 1 }) })
              "
            />
          </label>
          <label class="ma-ov-pop__sw">
            <span>{{ tr('onionWireframe') }}</span>
            <NSwitch
              size="small"
              :disabled="!onionConfig.enabled"
              :value="onionConfig.wireframe"
              @update:value="(v) => emit('update:onionConfig', { wireframe: v })"
            />
          </label>
        </div>
        <div class="ma-ov-pop__legend">
          <span class="ma-ov-pop__swatch">
            <i class="ma-ov-pop__chip ma-ov-pop__chip--pre" />{{ tr('onionPreLegend') }}
          </span>
          <span class="ma-ov-pop__swatch">
            <i class="ma-ov-pop__chip ma-ov-pop__chip--post" />{{ tr('onionPostLegend') }}
          </span>
        </div>
      </div>

      <div class="ma-ov-pop__sec">
        <div class="ma-ov-pop__head">
          <span class="ma-ov-pop__title">{{ tr('movingGroundSection') }}</span>
          <NSwitch
            size="small"
            :value="movingGround.enabled"
            @update:value="(v) => emit('update:movingGround', { enabled: v })"
          />
        </div>
        <div class="ma-ov-pop__slider-row">
          <span class="ma-ov-pop__lbl">{{ tr('movingGroundSpeed') }}</span>
          <NSlider
            :min="0"
            :max="16"
            :step="0.1"
            :format-tooltip="(v: number) => `${v.toFixed(1)} m/s`"
            :disabled="!movingGround.enabled"
            :value="movingGround.speed"
            @update:value="(v) => emit('update:movingGround', { speed: Number(v) })"
          />
          <span class="ma-ov-pop__readout">{{ movingGround.speed.toFixed(1) }}</span>
        </div>
        <div class="ma-ov-pop__sw">
          <span>{{ tr('movingGroundAngle') }}</span>
          <NInputNumber
            size="small"
            class="ma-ov-pop__num"
            :min="0"
            :max="360"
            :step="15"
            :disabled="!movingGround.enabled"
            :value="movingGround.angleDeg"
            @update:value="(v) => emit('update:movingGround', { angleDeg: Number(v ?? 0) })"
          />
        </div>
      </div>

      <RigIkOverlaySection
        :rig-overlay="rigOverlay"
        :has-model="hasModel"
        :has-active-clip="hasActiveClip"
        :can-bend="canBend"
        :bend-available-reason="bendAvailableReason"
        @update:rig-overlay="(p) => emit('update:rigOverlay', p)"
        @open-rig-setup="closeAndEmit('openRigSetup')"
        @reset-central-pose="(s) => emit('resetCentralPose', s)"
      />

      <ModelAnimOverlaySection
        :has-model="hasModel"
        :physics-ghost-enabled="physicsGhostEnabled"
        :has-draft="hasDraft"
        :draft-overlay-visible="draftOverlayVisible"
        @update:physics-ghost-enabled="(v) => emit('update:physicsGhostEnabled', v)"
        @update:draft-overlay-visible="(v) => emit('update:draftOverlayVisible', v)"
        @compare-draft="emit('compareDraft')"
        @open-physics-sim="closeAndEmit('openPhysicsSim')"
      />
    </div>
  </NPopover>
</template>

<style scoped>
.ma-ov-btn {
  position: relative;
  flex-shrink: 0;
}
.ma-ov-btn__dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--nw-primary);
  margin-left: 4px;
}
.ma-ov-pop,
.ma-ov-pop__sec,
.ma-ov-pop__field {
  display: flex;
  flex-direction: column;
}
.ma-ov-pop {
  gap: 10px;
  max-height: min(520px, calc(100vh - 156px));
  overflow-y: auto;
  overscroll-behavior: contain;
  box-sizing: border-box;
  padding-right: 2px;
  font-size: var(--nw-fs-xs);
}
.ma-ov-pop__sec {
  gap: 6px;
  padding-bottom: 8px;
  border-bottom: 1px solid var(--nw-border);
}
.ma-ov-pop__sec:last-child {
  padding-bottom: 0;
  border-bottom: none;
}
.ma-ov-pop__head,
.ma-ov-pop__sw {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-height: var(--nw-h-sm);
  color: var(--nw-text-2);
}
.ma-ov-pop__title {
  font-weight: 600;
  color: var(--nw-text-3);
}
.ma-ov-pop__grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 6px 8px;
  align-items: center;
}
.ma-ov-pop__field {
  gap: 2px;
  color: var(--nw-text-2);
}
.ma-ov-pop__num,
.ma-ov-pop__readout {
  font-family: var(--nw-mono);
  font-variant-numeric: tabular-nums;
}
.ma-ov-pop__num {
  width: 100%;
  max-width: 108px;
}
.ma-ov-pop__legend {
  display: flex;
  align-items: center;
  gap: 12px;
  color: var(--nw-text-3);
}
.ma-ov-pop__swatch {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}
.ma-ov-pop__chip {
  width: 10px;
  height: 10px;
  border-radius: 2px;
  display: inline-block;
}
.ma-ov-pop__chip--pre {
  background: var(--nw-error);
}
.ma-ov-pop__chip--post {
  background: var(--nw-info);
}
.ma-ov-pop__slider-row {
  display: grid;
  grid-template-columns: minmax(72px, 96px) minmax(0, 1fr) 36px;
  align-items: center;
  gap: 6px;
  min-height: var(--nw-h-sm);
}
.ma-ov-pop__lbl {
  color: var(--nw-text-2);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.ma-ov-pop__readout {
  text-align: right;
  color: var(--nw-text-2);
}
</style>
