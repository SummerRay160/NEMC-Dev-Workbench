<script setup lang="ts">
/** 模型与动作顶部工具栏：子模式切换、条件 Gizmo 工具、空间/视口/动作叠层浮层与导出保存。 */
import { computed, h, nextTick, ref, type Component } from 'vue'
import { useI18n } from 'vue-i18n'
import { NButton, NSelect, NTooltip, type SelectOption } from 'naive-ui'
import {
  BoxSelect,
  Focus,
  LocateFixed,
  Maximize2,
  Move,
  MoveDiagonal,
  Orbit,
  RotateCw,
  Scaling,
  Undo2,
  Redo2
} from 'lucide-vue-next'
import type { ModelFormatProfile } from '@workbench/mc-model-anim-engine'
import type { EditorSubmode } from '../../../../../../../shared/dto/studio-editor'
import MarqueeText from '../../../../../components/base/MarqueeText.vue'
import type { MovingGroundConfig } from '../composables/use-controller-preview'
import type { UsePreviewRigReturn } from '../composables/use-preview-rig'
import {
  ACTION_BAR_VIEWPORT_MODES,
  resolveActionBarGizmoKeys,
  type ActionBarOverlayState,
  type RigOverlayUiState
} from '../composables/use-model-anim-workbench-extensions'
import type {
  CameraPresetDirection,
  CameraProjection,
  GizmoMode,
  PerTab3DState,
  RecordFormat,
  ViewportMode
} from '../rendering/types'
import type { MotionTrailOverlayConfig, OnionSkinOverlayConfig } from '../viewport'
import ModelActionBarEndActions from './ModelActionBarEndActions.vue'
import ModelAnimOverlayPopover from './ModelAnimOverlayPopover.vue'
import ModelSpacePopover from './ModelSpacePopover.vue'
import ModelViewportOptionsPopover from './ModelViewportOptionsPopover.vue'
import PreviewRigPopover from './PreviewRigPopover.vue'

const props = defineProps<{
  readonly submode: EditorSubmode
  readonly canSwitch3d: boolean
  readonly canUndo: boolean
  readonly canRedo: boolean
  readonly dirty: boolean
  readonly externalChanged: boolean
  readonly recording: boolean
  readonly tabState: PerTab3DState
  readonly profile: ModelFormatProfile | null
  readonly boxSelectActive: boolean
  readonly canOpenBlockbench: boolean
  readonly openingBlockbench: boolean
  readonly overlayState?: ActionBarOverlayState
  readonly showPreviewRigPicker?: boolean
  readonly previewRig?: UsePreviewRigReturn
  readonly hasActiveClip?: boolean
  readonly physicsGhostEnabled?: boolean
  readonly physicsDrawerOpen?: boolean
  readonly hasDraft?: boolean
  readonly draftOverlayVisible?: boolean
}>()

const emit = defineEmits<{
  'update:submode': [value: EditorSubmode]
  'update:boxSelectActive': [value: boolean]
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
  resetCentralPose: [scope?: 'auto' | 'all_central' | 'head' | 'torso' | 'pelvis']
  patchState: [patch: Partial<PerTab3DState>]
  setProjection: [value: CameraProjection]
  setPreset: [value: CameraPresetDirection]
  focusSelection: []
  screenshot: [scale: 1 | 2]
  sendToAgent: []
  openAgent: []
  record: [format: RecordFormat]
  undo: []
  redo: []
  save: []
  reload: []
  openInBlockbench: []
}>()

const { t } = useI18n()
const rigPopoverOpen = ref(false)
const previewRigRef = ref<InstanceType<typeof PreviewRigPopover> | null>(null)

defineExpose({
  openPreviewRigPicker: () => (
    (rigPopoverOpen.value = true),
    void nextTick(() => previewRigRef.value?.focusSearch())
  )
})

const GIZMO_META: Readonly<Record<GizmoMode, readonly [string, Component]>> = {
  move: ['gizmoMoveTip', Move],
  resize: ['gizmoResizeTip', Maximize2],
  rotate: ['gizmoRotateTip', RotateCw],
  pivot: ['gizmoPivotTip', LocateFixed],
  scale: ['gizmoScaleTip', Scaling],
  stretch: ['gizmoStretchTip', MoveDiagonal]
}
const gizmoTools = computed(() => [
  ...resolveActionBarGizmoKeys(props.submode, Boolean(props.profile?.stretchCubes)).map(
    (m) =>
      [
        m,
        props.tabState.gizmoMode === m && !props.boxSelectActive,
        t(`studioEditor.modelAnim.toolbar.${GIZMO_META[m][0]}`),
        GIZMO_META[m][1],
        () => (emit('update:boxSelectActive', false), emit('patchState', { gizmoMode: m }))
      ] as const
  ),
  [
    'box',
    props.boxSelectActive,
    t('studioEditor.modelAnim.toolbar.boxSelectTip'),
    BoxSelect,
    () => emit('update:boxSelectActive', !props.boxSelectActive)
  ] as const
])
const tipIconBtns = computed(() => {
  const act = Boolean(props.physicsDrawerOpen || props.physicsGhostEnabled)
  const pTip = t('studioEditor.modelAnim.physics.openDrawer')
  const fTip = t('studioEditor.modelAnim.toolbar.focusSelectionTip')
  return [
    ...(props.submode === 'animation'
      ? [[act, pTip, Orbit, () => emit('openPhysicsSim')] as const]
      : []),
    [false, fTip, Focus, () => emit('focusSelection')] as const
  ]
})
</script>

<template>
  <div class="ma-bar">
    <div class="ma-bar__left">
      <PreviewRigPopover
        v-if="showPreviewRigPicker && previewRig"
        ref="previewRigRef"
        v-model:show="rigPopoverOpen"
        :preview-rig="previewRig"
        :has-active-clip="hasActiveClip"
      />

      <div v-if="canSwitch3d" class="ma-bar__seg">
        <button
          v-for="m in ['model', 'animation'] as const"
          :key="m"
          type="button"
          class="ma-seg-btn"
          :class="{ 'is-active': submode === m }"
          @click="emit('update:submode', m)"
        >
          {{ t(`studioEditor.modelAnim.submodes.${m}`) }}
        </button>
      </div>

      <NButton
        v-for="[dis, lbl, ic] in [
          [!canUndo, 'undo', Undo2],
          [!canRedo, 'redo', Redo2]
        ] as const"
        :key="lbl"
        size="small"
        quaternary
        class="ma-bar__icon"
        :disabled="dis"
        :aria-label="t(`studioEditor.toolbar.${lbl}`)"
        @click="lbl === 'undo' ? emit('undo') : emit('redo')"
      >
        <template #icon><component :is="ic" :size="14" /></template>
      </NButton>

      <template v-if="submode !== 'texture_inspector'">
        <span class="ma-bar__sep" />
        <div class="ma-bar__seg">
          <NTooltip v-for="[k, act, tip, ic, fn] in gizmoTools" :key="k">
            <template #trigger>
              <button
                type="button"
                class="ma-tool-btn"
                :class="{ 'is-active': act }"
                :aria-label="tip"
                @click="fn"
              >
                <component :is="ic" :size="13" />
              </button>
            </template>
            {{ tip }}
          </NTooltip>
        </div>

        <ModelSpacePopover
          :gizmo-space="tabState.gizmoSpace"
          :gizmo-snap="tabState.gizmoSnap"
          @update:gizmo-space="(s) => emit('patchState', { gizmoSpace: s })"
          @update:gizmo-snap="(v) => emit('patchState', { gizmoSnap: v })"
        />
        <span class="ma-bar__sep" />
        <NSelect
          size="small"
          class="ma-bar__shading"
          :value="tabState.viewportMode"
          :options="
            ACTION_BAR_VIEWPORT_MODES.map(([value, k]) => ({
              label: t(`studioEditor.modelAnim.toolbar.${k}`),
              value
            }))
          "
          :consistent-menu-width="false"
          :render-label="
            (o: SelectOption) =>
              h(MarqueeText, { text: String(o.label ?? ''), title: String(o.label ?? '') })
          "
          @update:value="(v) => emit('patchState', { viewportMode: v as ViewportMode })"
        />
        <ModelViewportOptionsPopover
          :tab-state="tabState"
          @patch-state="(p) => emit('patchState', p)"
          @set-projection="(p) => emit('setProjection', p)"
          @set-preset="(p) => emit('setPreset', p)"
        />
        <ModelAnimOverlayPopover
          v-if="submode === 'animation'"
          v-bind="overlayState"
          :physics-ghost-enabled="physicsGhostEnabled"
          :physics-drawer-open="physicsDrawerOpen"
          :has-draft="hasDraft"
          :draft-overlay-visible="draftOverlayVisible"
          @update:trail-config="(p) => emit('update:trailConfig', p)"
          @update:onion-config="(p) => emit('update:onionConfig', p)"
          @update:unlock-trail-position="(v) => emit('update:unlockTrailPosition', v)"
          @update:moving-ground="(p) => emit('update:movingGround', p)"
          @update:rig-overlay="(p) => emit('update:rigOverlay', p)"
          @update:physics-ghost-enabled="(v) => emit('update:physicsGhostEnabled', v)"
          @update:draft-overlay-visible="(v) => emit('update:draftOverlayVisible', v)"
          @compare-draft="emit('compareDraft')"
          @open-rig-setup="emit('openRigSetup')"
          @open-physics-sim="emit('openPhysicsSim')"
          @reset-central-pose="(s) => emit('resetCentralPose', s)"
        />
        <NTooltip v-for="([act, tip, ic, fn], idx) in tipIconBtns" :key="idx">
          <template #trigger>
            <NButton
              size="small"
              :type="act ? 'primary' : 'default'"
              :secondary="act"
              :quaternary="!act"
              class="ma-bar__icon"
              :aria-label="tip"
              @click="fn"
            >
              <template #icon><component :is="ic" :size="14" /></template>
            </NButton>
          </template>
          {{ tip }}
        </NTooltip>
      </template>
    </div>

    <ModelActionBarEndActions
      :submode="submode"
      :recording="recording"
      :can-open-blockbench="canOpenBlockbench"
      :opening-blockbench="openingBlockbench"
      :external-changed="externalChanged"
      :dirty="dirty"
      :has-draft="hasDraft"
      @screenshot="(s) => emit('screenshot', s)"
      @send-to-agent="emit('sendToAgent')"
      @open-agent="emit('openAgent')"
      @record="(f) => emit('record', f)"
      @save="emit('save')"
      @reload="emit('reload')"
      @open-in-blockbench="emit('openInBlockbench')"
    />
  </div>
</template>

<style scoped>
.ma-bar {
  height: 42px;
  padding: 0 var(--nw-sp-3);
  background: var(--nw-bg-panel);
  border-bottom: 1px solid var(--nw-border);
  gap: 8px;
}
.ma-bar,
.ma-bar__left,
.ma-bar__seg {
  display: flex;
  align-items: center;
}
.ma-bar,
.ma-bar__seg,
.ma-bar__icon,
.ma-bar__sep,
.ma-bar__shading {
  flex-shrink: 0;
}
.ma-bar__left {
  flex: 1 1 320px;
  min-width: 0;
  gap: 8px;
  overflow-x: auto;
  scrollbar-width: none;
}
@media (max-width: 1120px) {
  .ma-bar {
    height: auto;
    min-height: var(--nw-h-lg);
    padding: 4px var(--nw-sp-2);
    flex-wrap: wrap;
    gap: 4px;
  }
  .ma-bar__left {
    flex: 1 1 100%;
    flex-wrap: wrap;
    overflow-x: visible;
    gap: 4px;
  }
}
.ma-bar__seg {
  height: var(--nw-h-sm);
  padding: 2px;
  gap: 2px;
  border-radius: var(--nw-radius-sm);
  background: var(--nw-bg-base);
  border: 1px solid var(--nw-border);
}
.ma-seg-btn,
.ma-tool-btn {
  height: 22px;
  border: none;
  border-radius: var(--nw-radius-sm);
  background: transparent;
  color: var(--nw-text-2);
  cursor: pointer;
}
.ma-seg-btn {
  padding: 0 10px;
  font-size: var(--nw-fs-sm);
  white-space: nowrap;
}
.ma-seg-btn:hover,
.ma-tool-btn:hover {
  color: var(--nw-text);
}
.ma-seg-btn.is-active {
  background: var(--nw-bg-strong);
  color: var(--nw-text);
  font-weight: 600;
}
.ma-tool-btn,
.ma-bar__icon {
  padding: 0;
}
.ma-tool-btn {
  width: 26px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}
.ma-tool-btn:hover {
  background: var(--nw-bg-raised);
}
.ma-tool-btn.is-active {
  background: var(--nw-primary-soft);
  color: var(--nw-primary);
}
.ma-bar__icon {
  width: 28px;
  height: 28px;
}
.ma-bar__sep {
  width: 1px;
  height: 18px;
  background: var(--nw-border);
}
.ma-bar__shading {
  width: 104px;
}
</style>
