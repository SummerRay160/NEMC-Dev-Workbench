<script setup lang="ts">
/** 物理模拟与次级弹簧设置面板：支持停靠 3D 视口右侧或切换可拖拽悬浮窗。 */
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { NButton, NSelect, NTag, type SelectOption } from 'naive-ui'
import { GripVertical, PanelRight, PictureInPicture2, X } from 'lucide-vue-next'
import type {
  ParabolicArcSolution,
  RigSecondarySpringChain,
  SceneDocument,
  Vec3
} from '@workbench/mc-model-anim-engine'
import MarqueeText from '../../../../../components/base/MarqueeText.vue'
import { createDelayedFlag } from '../composables/physics-space-ops'
import type { PhysicsSimConfig, PhysicsSpaceKind } from '../composables/use-physics-sim'
import { buildBoneSelectOptions, renderRigMarqueeLabel } from '../rig/rig-drawer-constants'
import { useRigDrawerDrag } from '../rig/use-rig-drawer-drag'
import PhysicsSpaceSection from './PhysicsSpaceSection.vue'
import PhysicsSpringSection from './PhysicsSpringSection.vue'
import PhysicsTrajectorySection from './PhysicsTrajectorySection.vue'

const props = withDefaults(
  defineProps<{
    readonly doc: SceneDocument | null
    readonly config: PhysicsSimConfig
    readonly arcSolution: ParabolicArcSolution | null
    readonly chains: readonly RigSecondarySpringChain[]
    readonly activeChain: RigSecondarySpringChain | null
    readonly hasActiveClip: boolean
    readonly simulating: boolean
    readonly baking?: boolean
    readonly lastBakeCount: number | null
    readonly lastSpaceResult: { readonly position: Vec3; readonly rotationDeg: Vec3 } | null
    readonly floating?: boolean
  }>(),
  { baking: false, floating: false }
)

const emit = defineEmits<{
  close: []
  toggleFloat: []
  'update:config': [patch: Partial<PhysicsSimConfig>]
  setLaunchTimeToCurrent: []
  switchSpace: [space: PhysicsSpaceKind]
  bakeSpaceRange: []
  resetObb: []
  bakeRigidBody: []
  bakeSpring: []
}>()

const { t } = useI18n()
const tp = (key: string, params?: Record<string, unknown>): string =>
  t(`studioEditor.modelAnim.physics.${key}`, params ?? {})

const boneOptions = computed<SelectOption[]>(() => buildBoneSelectOptions(props.doc))
const drawerRef = ref<HTMLElement | null>(null)
const { dragging, floatingStyle, onHeaderPointerDown } = useRigDrawerDrag(
  drawerRef,
  () => props.floating
)
const disabled = computed(() => !props.doc)
const showSimulatingTag = ref(false)
const simDelayFlag = createDelayedFlag(200, (v) => {
  showSimulatingTag.value = v
})
watch(
  () => props.simulating,
  (val) => simDelayFlag.sync(val),
  { immediate: true }
)
onBeforeUnmount(() => simDelayFlag.dispose())
</script>

<template>
  <aside
    ref="drawerRef"
    class="phys-drawer phys-col"
    :class="{ 'is-floating': floating, 'is-docked': !floating, 'is-dragging': dragging }"
    :style="floatingStyle"
    :role="floating ? 'dialog' : 'complementary'"
    :aria-label="tp('drawerTitle')"
  >
    <header
      class="phys-drawer__head phys-col phys-shrink0"
      :class="{ 'is-draggable': floating }"
      @pointerdown="onHeaderPointerDown"
    >
      <div class="phys-row">
        <span class="phys-inline phys-drawer__title-wrap">
          <GripVertical v-if="floating" :size="13" class="phys-drawer__grip phys-shrink0" />
          <MarqueeText class="phys-drawer__title" :text="tp('drawerTitle')" />
        </span>
        <div class="phys-inline phys-shrink0">
          <NButton
            size="tiny"
            quaternary
            :title="tp(floating ? 'dockViewport' : 'undockFloat')"
            :aria-label="tp(floating ? 'dockViewport' : 'undockFloat')"
            @click="emit('toggleFloat')"
          >
            <template #icon>
              <PanelRight v-if="floating" :size="13" />
              <PictureInPicture2 v-else :size="13" />
            </template>
          </NButton>
          <NButton size="tiny" quaternary :aria-label="tp('closeDrawer')" @click="emit('close')">
            <template #icon><X :size="14" /></template>
          </NButton>
        </div>
      </div>
      <div class="phys-field">
        <span class="phys-lbl">{{ tp('targetBone') }}</span>
        <NSelect
          size="small"
          filterable
          :disabled="disabled"
          :value="config.selectedBoneName || null"
          :options="boneOptions"
          :placeholder="tp('selectBonePlaceholder')"
          :consistent-menu-width="false"
          :render-label="renderRigMarqueeLabel"
          @update:value="(v) => emit('update:config', { selectedBoneName: v ? String(v) : '' })"
        />
      </div>
      <div class="phys-inline phys-status-strip">
        <NTag v-if="showSimulatingTag" size="small" type="info" :bordered="false">
          {{ tp('simulatingTag') }}
        </NTag>
        <NTag v-if="lastBakeCount !== null" size="small" type="success" :bordered="false">
          {{ tp('bakedCountTag', { n: lastBakeCount }) }}
        </NTag>
      </div>
    </header>

    <div class="phys-drawer__body phys-col">
      <PhysicsSpaceSection
        :config="config"
        :bone-options="boneOptions"
        :has-active-clip="hasActiveClip"
        :disabled="disabled"
        :last-space-result="lastSpaceResult"
        @update:config="(p) => emit('update:config', p)"
        @switch-space="(s) => emit('switchSpace', s)"
        @bake-space-range="emit('bakeSpaceRange')"
      />
      <PhysicsTrajectorySection
        :config="config"
        :arc-solution="arcSolution"
        :has-active-clip="hasActiveClip"
        :disabled="disabled"
        :baking="baking"
        @update:config="(p) => emit('update:config', p)"
        @set-launch-time-to-current="emit('setLaunchTimeToCurrent')"
        @reset-obb="emit('resetObb')"
        @bake-rigid-body="emit('bakeRigidBody')"
      />
      <PhysicsSpringSection
        :config="config"
        :chains="chains"
        :active-chain="activeChain"
        :has-active-clip="hasActiveClip"
        :disabled="disabled"
        :baking="baking"
        @update:config="(p) => emit('update:config', p)"
        @bake-spring="emit('bakeSpring')"
      />
    </div>
  </aside>
</template>

<style scoped>
.phys-col {
  display: flex;
  flex-direction: column;
  min-width: 0;
}
.phys-shrink0 {
  flex-shrink: 0;
}
.phys-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  min-width: 0;
  gap: var(--nw-sp-2);
  min-height: var(--nw-h-sm);
}
.phys-inline {
  display: inline-flex;
  align-items: center;
  gap: var(--nw-sp-1);
  min-width: 0;
}
.phys-status-strip {
  min-height: var(--nw-h-sm);
}
.phys-drawer {
  overflow: hidden;
  background: var(--nw-bg-panel);
}
.phys-drawer.is-docked {
  flex: 0 1 clamp(268px, 38%, 328px);
  min-width: 240px;
  max-width: calc(100% - 160px);
  height: 100%;
  min-height: 0;
  border-left: 1px solid var(--nw-border);
}
.phys-drawer.is-floating {
  position: absolute;
  top: var(--nw-sp-2);
  right: var(--nw-sp-2);
  z-index: 20;
  width: min(340px, calc(100% - 16px));
  max-height: calc(100% - 16px);
  background: var(--nw-bg-overlay);
  border: 1px solid var(--nw-border-strong);
  border-radius: var(--nw-radius-md);
  box-shadow: 0 8px 24px var(--nw-shadow);
}
.phys-drawer__head {
  gap: var(--nw-sp-2);
  padding: var(--nw-sp-2) var(--nw-sp-3);
  border-bottom: 1px solid var(--nw-border);
  background: var(--nw-bg-panel);
}
.phys-drawer__head.is-draggable {
  cursor: grab;
  user-select: none;
}
.phys-drawer.is-dragging .phys-drawer__head.is-draggable {
  cursor: grabbing;
}
.phys-drawer__title-wrap {
  flex: 1;
  min-width: 0;
}
.phys-drawer__grip {
  color: var(--nw-text-3);
}
.phys-drawer__title {
  flex: 1;
  min-width: 0;
  font-size: var(--nw-fs-sm);
  font-weight: 600;
  color: var(--nw-text);
}
.phys-drawer__body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: var(--nw-sp-3);
  gap: var(--nw-sp-3);
  font-size: var(--nw-fs-xs);
  color: var(--nw-text-2);
}
.phys-field {
  display: grid;
  align-items: center;
  gap: var(--nw-sp-2);
  grid-template-columns: 76px minmax(0, 1fr);
}
.phys-lbl {
  color: var(--nw-text-2);
  font-size: var(--nw-fs-xs);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
</style>
