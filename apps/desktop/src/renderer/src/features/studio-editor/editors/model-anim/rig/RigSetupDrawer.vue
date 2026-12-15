<script setup lang="ts">
/** 骨骼装配、单段弯折、战斗姿态基准与关节限位面板：支持停靠 3D 视口右侧或切换可拖拽悬浮窗。 */
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { NButton, NSelect, NTag, type SelectOption } from 'naive-ui'
import {
  GripVertical,
  PanelRight,
  PictureInPicture2,
  RotateCcw,
  Sparkles,
  X
} from 'lucide-vue-next'
import type * as eng from '@workbench/mc-model-anim-engine'
import MarqueeText from '../../../../../components/base/MarqueeText.vue'
import type { CentralPoseResetScope } from '../composables/ik/ik-pose-reset'
import JointLimitEditor from './JointLimitEditor.vue'
import RigBendSection from './RigBendSection.vue'
import RigIkSection from './RigIkSection.vue'
import RigStanceSection from './RigStanceSection.vue'
import {
  buildBoneSelectOptions,
  buildRoleSelectOptions,
  DEFAULT_STANCE_BASE_POSE,
  renderRigMarqueeLabel,
  resolvePickedBoneName
} from './rig-drawer-constants'
import { useRigDrawerDrag } from './use-rig-drawer-drag'

const props = withDefaults(
  defineProps<{
    readonly projectId: string | null
    readonly doc: eng.SceneDocument | null
    readonly rigMeta: eng.RigPhysicsMeta | null
    readonly bendConfig: eng.SingleSegmentBendConfig
    readonly canBend: boolean
    readonly bendApplied: boolean
    readonly bendAvailableReason?: string
    readonly canSplitTorso?: boolean
    readonly canSwitchToAnimMode?: boolean
    readonly stanceBasePose?: eng.StanceBasePoseConfig
    readonly hasActiveClip?: boolean
    readonly selectedNodeIds: readonly string[]
    readonly fbikMode: boolean
    readonly torsoFollow?: boolean
    readonly torsoFollowStiffness?: number
    readonly headLookAt?: boolean
    readonly pinnedChainIds: ReadonlySet<string>
    readonly storageMode: 'project_sidecar' | 'memory_only'
    readonly exportingBendGeo: boolean
    readonly floating?: boolean
  }>(),
  {
    bendAvailableReason: '',
    canSplitTorso: true,
    canSwitchToAnimMode: false,
    stanceBasePose: () => DEFAULT_STANCE_BASE_POSE,
    hasActiveClip: false,
    torsoFollow: false,
    torsoFollowStiffness: 0.5,
    headLookAt: false,
    floating: false
  }
)

const emit = defineEmits<{
  close: []
  toggleFloat: []
  autoDetect: []
  reset: []
  'update:bendConfig': [patch: Partial<eng.SingleSegmentBendConfig>]
  exportBendGeo: []
  switchToAnimMode: []
  'update:stanceBasePose': [next: eng.StanceBasePoseConfig]
  captureStancePose: []
  clearStancePose: []
  bakeStanceToClip: []
  'update:boneRole': [boneName: string, role: eng.RigBoneRole]
  'update:jointLimit': [boneName: string, limit: eng.RigJointLimit]
  resetJointLimit: [boneName: string]
  'update:fbikMode': [enabled: boolean]
  'update:torsoFollow': [value: boolean]
  'update:torsoFollowStiffness': [value: number]
  'update:headLookAt': [value: boolean]
  toggleChainPin: [chainId: string]
  resetCentralPose: [scope?: CentralPoseResetScope]
}>()

const { t } = useI18n()
const tr = (key: string): string => t(`studioEditor.modelAnim.tools.${key}`)
const pickedBoneName = ref<string | null>(null)
const boneOptions = computed<SelectOption[]>(() => buildBoneSelectOptions(props.doc))
const roleOptions = computed<SelectOption[]>(() => buildRoleSelectOptions(tr))
watch(
  () => [props.selectedNodeIds, props.doc] as const,
  ([selectedNodeIds, doc]) => {
    pickedBoneName.value = resolvePickedBoneName({
      doc,
      selectedNodeIds,
      current: pickedBoneName.value,
      options: boneOptions.value
    })
  },
  { immediate: true }
)
const activeBoneName = computed(
  () => pickedBoneName.value ?? String(boneOptions.value[0]?.value ?? '')
)
const activeBoneRole = computed<eng.RigBoneRole>(
  () => props.rigMeta?.boneRoles[activeBoneName.value] ?? 'custom'
)
const activeJointLimit = computed<eng.RigJointLimit | null>(
  () => props.rigMeta?.jointLimits[activeBoneName.value] ?? null
)
const drawerRef = ref<HTMLElement | null>(null)
const { dragging, floatingStyle, onHeaderPointerDown } = useRigDrawerDrag(
  drawerRef,
  () => props.floating
)
const kindTag = computed(() => (props.rigMeta ? tr(`rigKinds.${props.rigMeta.skeletonKind}`) : ''))
const storageTag = computed(() =>
  tr(props.storageMode === 'project_sidecar' ? 'rigStorageSidecar' : 'rigStorageMemory')
)
</script>

<template>
  <aside
    ref="drawerRef"
    class="rig-drawer rig-col"
    :class="{ 'is-floating': floating, 'is-docked': !floating, 'is-dragging': dragging }"
    :style="floatingStyle"
    :role="floating ? 'dialog' : 'complementary'"
    :aria-label="tr('rigDrawerTitle')"
  >
    <header
      class="rig-drawer__head rig-col rig-shrink0"
      :class="{ 'is-draggable': floating }"
      @pointerdown="onHeaderPointerDown"
    >
      <div class="rig-row">
        <span class="rig-inline rig-drawer__title-wrap">
          <GripVertical v-if="floating" :size="13" class="rig-drawer__grip rig-shrink0" />
          <MarqueeText class="rig-drawer__title" :text="tr('rigDrawerTitle')" />
        </span>
        <div class="rig-inline rig-shrink0 rig-drawer__head-btns">
          <NButton
            size="small"
            quaternary
            :title="tr(floating ? 'rigDockViewport' : 'rigUndockFloat')"
            :aria-label="tr(floating ? 'rigDockViewport' : 'rigUndockFloat')"
            @click="emit('toggleFloat')"
          >
            <template #icon>
              <PanelRight v-if="floating" :size="13" />
              <PictureInPicture2 v-else :size="13" />
            </template>
          </NButton>
          <NButton size="small" quaternary :aria-label="tr('rigClose')" @click="emit('close')">
            <template #icon><X :size="14" /></template>
          </NButton>
        </div>
      </div>
      <div class="rig-row rig-wrap">
        <div class="rig-inline rig-wrap">
          <NTag v-if="kindTag" size="small" type="info" :bordered="false">{{ kindTag }}</NTag>
          <NTag size="small" :bordered="false">{{ storageTag }}</NTag>
        </div>
        <div class="rig-inline rig-wrap">
          <NButton size="small" secondary :disabled="!doc" @click="emit('autoDetect')">
            <template #icon><Sparkles :size="12" /></template>
            {{ tr('rigAutoDetect') }}
          </NButton>
          <NButton size="small" quaternary :disabled="!doc" @click="emit('reset')">
            <template #icon><RotateCcw :size="12" /></template>
            {{ tr('rigReset') }}
          </NButton>
        </div>
      </div>
    </header>
    <div class="rig-drawer__body rig-col">
      <RigBendSection
        :project-id="projectId"
        :bend-config="bendConfig"
        :can-bend="canBend"
        :can-split-torso="canSplitTorso"
        :can-switch-to-anim-mode="canSwitchToAnimMode"
        :bend-available-reason="bendAvailableReason"
        :exporting-bend-geo="exportingBendGeo"
        @update:bend-config="(patch) => emit('update:bendConfig', patch)"
        @export-bend-geo="emit('exportBendGeo')"
        @switch-to-anim-mode="emit('switchToAnimMode')"
      />
      <RigStanceSection
        :doc="doc"
        :stance-base-pose="stanceBasePose"
        :has-active-clip="hasActiveClip"
        @update:stance-base-pose="(next) => emit('update:stanceBasePose', next)"
        @capture-stance-pose="emit('captureStancePose')"
        @clear-stance-pose="emit('clearStancePose')"
        @bake-stance-to-clip="emit('bakeStanceToClip')"
      />
      <RigIkSection
        :doc="doc"
        :rig-meta="rigMeta"
        :has-active-clip="hasActiveClip"
        :fbik-mode="fbikMode"
        :torso-follow="torsoFollow"
        :torso-follow-stiffness="torsoFollowStiffness"
        :head-look-at="headLookAt"
        :pinned-chain-ids="pinnedChainIds"
        @update:fbik-mode="(v) => emit('update:fbikMode', v)"
        @update:torso-follow="(v) => emit('update:torsoFollow', v)"
        @update:torso-follow-stiffness="(v) => emit('update:torsoFollowStiffness', v)"
        @update:head-look-at="(v) => emit('update:headLookAt', v)"
        @toggle-chain-pin="(id) => emit('toggleChainPin', id)"
        @reset-central-pose="(s) => emit('resetCentralPose', s)"
      />
      <section class="rig-card rig-col">
        <div class="rig-row">
          <span class="rig-card__title">{{ tr('rigBoneSectionTitle') }}</span>
        </div>
        <div class="rig-field">
          <span class="rig-lbl">{{ tr('rigTargetBone') }}</span>
          <NSelect
            size="small"
            :value="activeBoneName || null"
            :options="boneOptions"
            :placeholder="tr('rigSelectBonePlaceholder')"
            :consistent-menu-width="false"
            :render-label="renderRigMarqueeLabel"
            @update:value="(v) => (pickedBoneName = v ? String(v) : null)"
          />
        </div>
        <template v-if="activeBoneName">
          <div class="rig-field">
            <span class="rig-lbl">{{ tr('rigBoneRole') }}</span>
            <NSelect
              size="small"
              :value="activeBoneRole"
              :options="roleOptions"
              :consistent-menu-width="false"
              :render-label="renderRigMarqueeLabel"
              @update:value="(v) => emit('update:boneRole', activeBoneName, v as eng.RigBoneRole)"
            />
          </div>
          <JointLimitEditor
            :bone-name="activeBoneName"
            :limit="activeJointLimit"
            @update:limit="(lim) => emit('update:jointLimit', activeBoneName, lim)"
            @reset-limit="emit('resetJointLimit', activeBoneName)"
          />
        </template>
        <p v-else class="rig-card__muted">{{ tr('rigNoBoneSelected') }}</p>
      </section>
    </div>
  </aside>
</template>

<style scoped>
.rig-col {
  display: flex;
  flex-direction: column;
  min-width: 0;
}
.rig-shrink0,
.rig-wrap {
  flex-shrink: 0;
}
.rig-wrap {
  flex-wrap: wrap;
}
.rig-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  min-width: 0;
  gap: var(--nw-sp-2);
  min-height: var(--nw-h-sm);
}
.rig-drawer {
  overflow: hidden;
  background: var(--nw-bg-panel);
}
.rig-drawer.is-docked {
  flex: 0 1 clamp(268px, 38%, 328px);
  min-width: 240px;
  max-width: calc(100% - 160px);
  height: 100%;
  min-height: 0;
  border-left: 1px solid var(--nw-border);
}
.rig-drawer.is-floating {
  position: absolute;
  top: var(--nw-sp-2);
  right: var(--nw-sp-2);
  z-index: 20;
  width: min(336px, calc(100% - 16px));
  max-height: calc(100% - 16px);
  background: var(--nw-bg-overlay);
  border: 1px solid var(--nw-border-strong);
  border-radius: var(--nw-radius-md);
  box-shadow: 0 8px 24px var(--nw-shadow);
}
.rig-drawer__head {
  gap: var(--nw-sp-2);
  padding: var(--nw-sp-2) var(--nw-sp-3);
  border-bottom: 1px solid var(--nw-border);
  background: var(--nw-bg-panel);
}
.rig-drawer__head.is-draggable {
  cursor: grab;
  user-select: none;
}
.rig-drawer.is-dragging .rig-drawer__head.is-draggable {
  cursor: grabbing;
}
.rig-drawer__title-wrap {
  flex: 1;
  min-width: 0;
}
.rig-drawer__grip {
  color: var(--nw-text-3);
}
.rig-drawer__title {
  flex: 1;
  min-width: 0;
  font-size: var(--nw-fs-sm);
  font-weight: 600;
  color: var(--nw-text);
}
.rig-drawer__body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: var(--nw-sp-3);
  gap: var(--nw-sp-3);
  font-size: var(--nw-fs-xs);
  color: var(--nw-text-2);
}
.rig-card {
  background: var(--nw-bg-raised);
  border: 1px solid var(--nw-border);
  border-radius: var(--nw-radius-sm);
  padding: var(--nw-sp-2) var(--nw-sp-3);
  gap: var(--nw-sp-2);
}
.rig-inline {
  display: inline-flex;
  align-items: center;
  gap: var(--nw-sp-1);
  min-width: 0;
}
.rig-card__title {
  font-weight: 600;
  color: var(--nw-text-3);
}
.rig-card__muted {
  margin: 0;
  color: var(--nw-text-3);
}
.rig-lbl {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.rig-field {
  display: grid;
  align-items: center;
  gap: var(--nw-sp-2);
  grid-template-columns: 80px minmax(0, 1fr);
}
</style>
