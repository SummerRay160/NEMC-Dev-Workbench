<script setup lang="ts">
/** 动画控制器状态机 DAG 编辑器：状态节点拖拽、有向跳转边高亮、状态/跳转编辑与实时跳转日志。 */
import { h, ref, type Component } from 'vue'
import { useI18n } from 'vue-i18n'
import { NButton, NInput, NInputNumber, NSelect, NSwitch, NTag, type SelectOption } from 'naive-ui'
import { ArrowRightLeft, History, Plus, RotateCcw, StepForward, Trash2 } from 'lucide-vue-next'
import type {
  AnimationClip,
  AnimationController,
  ControllerRuntimeState,
  ControllerTransitionLogEntry
} from '@workbench/mc-model-anim-engine'
import type { ProjectAssetEntry } from '../../../../../../../shared/dto/studio-editor'
import EmptyState from '../../../../../components/base/EmptyState.vue'
import MarqueeText from '../../../../../components/base/MarqueeText.vue'
import { collapseTransition } from '../../../../../lib/collapse-transition'
import {
  useDagGraphBindings,
  type TransitionFlashState
} from '../composables/use-controller-preview'
import type { MountedControllerAnimFile } from '../composables/use-preview-rig'
import ControllerContextBar from './ControllerContextBar.vue'
import ControllerTransitionLog from './ControllerTransitionLog.vue'
import * as dag from './controller-graph-layout'
import type { DagEdgeModel } from './controller-graph-layout'

const props = withDefaults(
  defineProps<{
    readonly controllers: readonly AnimationController[]
    readonly activeControllerId: string | null
    readonly runtime: ControllerRuntimeState | null
    readonly transitionLog: readonly ControllerTransitionLogEntry[]
    readonly lastTransitionFlash?: TransitionFlashState | null
    readonly showContextBar?: boolean
    readonly projectFiles?: readonly ProjectAssetEntry[]
    readonly entityFilePath?: string | null
    readonly mountedAnimFiles?: readonly MountedControllerAnimFile[]
    readonly clips?: readonly AnimationClip[]
    readonly shortNames?: readonly string[]
    readonly shortNameBindings?: Readonly<Record<string, string>>
  }>(),
  {
    lastTransitionFlash: null,
    showContextBar: false,
    projectFiles: () => [],
    entityFilePath: null,
    mountedAnimFiles: () => [],
    clips: () => [],
    shortNames: () => [],
    shortNameBindings: () => ({})
  }
)
const emit = defineEmits<{
  'update:controllers': [next: readonly AnimationController[]]
  'select-controller': [id: string | null]
  step: []
  reset: []
  selectEntityContext: [filePath: string | null]
  mountAnimFile: [filePath: string]
  unmountAnimFile: [filePath: string]
  setShortNameBinding: [shortName: string, clipName: string]
  autoMatchShortNames: []
}>()

const { t } = useI18n()
const L = (k: string, p?: Record<string, unknown>): string =>
  t(`studioEditor.modelAnim.controller.${k}`, p ?? {})
const showLog = ref(true)
const {
  draft,
  activeCtrl,
  stateNames,
  edges,
  bounds,
  editTarget,
  commitDraft,
  handleCreate,
  nodeDrag,
  nodeStyle
} = useDagGraphBindings({
  controllers: () => props.controllers,
  activeId: () => props.activeControllerId,
  onUpdateControllers: (next) => emit('update:controllers', next),
  onSelectController: (id) => emit('select-controller', id)
})
const iconFn = (Icon: Component) => () => h(Icon, { size: 12 })
const isFlash = (e: DagEdgeModel): boolean =>
  props.lastTransitionFlash?.fromState === e.fromState &&
  props.lastTransitionFlash?.toState === e.toState
</script>

<template>
  <div class="sm-wrap">
    <ControllerContextBar
      v-if="showContextBar"
      :project-files="projectFiles"
      :entity-file-path="entityFilePath"
      :mounted-anim-files="mountedAnimFiles"
      :clips="clips"
      :short-names="shortNames"
      :short-name-bindings="shortNameBindings"
      @select-entity-context="(fp) => emit('selectEntityContext', fp)"
      @mount-anim-file="(fp) => emit('mountAnimFile', fp)"
      @unmount-anim-file="(fp) => emit('unmountAnimFile', fp)"
      @set-binding="(sn, cn) => emit('setShortNameBinding', sn, cn)"
      @auto-match="emit('autoMatchShortNames')"
    />

    <div class="sm-bar">
      <NSelect
        size="small"
        style="width: 140px; min-width: 112px; flex-shrink: 0"
        :value="activeCtrl?.id ?? null"
        :options="controllers.map((c) => ({ label: c.name, value: c.id }))"
        :consistent-menu-width="false"
        :render-label="(o: SelectOption) => h(MarqueeText, { text: String(o.label ?? '') })"
        :placeholder="L('selectController')"
        @update:value="(v) => emit('select-controller', v ? String(v) : null)"
      />
      <NButton
        v-for="[k, ic, dis, fn] in [
          ['stepRuntime', StepForward, !activeCtrl, () => emit('step')],
          ['resetRuntime', RotateCcw, !activeCtrl, () => emit('reset')],
          ['addState', Plus, !activeCtrl, () => editTarget({ kind: 'state', name: null })],
          [
            'addTransition',
            ArrowRightLeft,
            !activeCtrl || stateNames.length === 0,
            () => editTarget({ kind: 'transition', edge: null })
          ],
          ['createController', null, false, handleCreate]
        ] as const"
        :key="k"
        size="small"
        :secondary="Boolean(ic)"
        :quaternary="!ic"
        :disabled="dis"
        :render-icon="ic ? iconFn(ic) : undefined"
        @click="fn"
      >
        {{ L(k) }}
      </NButton>
      <NTag
        v-if="runtime?.circuitBroken"
        size="small"
        type="warning"
        :title="L('circuitBrokenTip')"
        >{{ L('circuitBroken') }}</NTag
      >
      <NButton
        size="small"
        quaternary
        style="margin-left: auto"
        :render-icon="iconFn(History)"
        @click="showLog = !showLog"
      >
        {{ L('logTitle', { n: transitionLog.length }) }}
      </NButton>
    </div>

    <div v-if="activeCtrl" class="sm-canvas">
      <div
        :style="{ position: 'relative', width: `${bounds.width}px`, height: `${bounds.height}px` }"
      >
        <svg
          style="display: block"
          :width="bounds.width"
          :height="bounds.height"
          :aria-label="L('graphAria')"
        >
          <g
            v-for="e in edges"
            :key="e.id"
            :style="{ color: isFlash(e) ? 'var(--nw-primary)' : 'var(--nw-border-strong)' }"
          >
            <path
              :d="e.geometry.pathD"
              fill="none"
              stroke="currentColor"
              :stroke-width="isFlash(e) ? 2.5 : 1.5"
            />
            <polygon :points="e.geometry.arrowPoints" fill="currentColor" />
            <path
              :d="e.geometry.pathD"
              fill="none"
              stroke="transparent"
              stroke-width="12"
              style="cursor: pointer"
              @click="editTarget({ kind: 'transition', edge: e })"
            />
          </g>
        </svg>
        <button
          v-for="e in edges"
          :key="`lbl-${e.id}`"
          type="button"
          class="sm-chip"
          :class="{ 'is-flash': isFlash(e) }"
          :style="{ left: `${e.geometry.labelX}px`, top: `${e.geometry.labelY}px` }"
          @click="editTarget({ kind: 'transition', edge: e })"
        >
          <MarqueeText :text="e.condition" :title="e.condition" />
        </button>
        <div
          v-for="(st, sName) in activeCtrl.states"
          :key="sName"
          class="sm-node"
          :class="{ 'is-active': runtime?.currentState === sName }"
          :style="nodeStyle(String(sName))"
          @pointerdown="(ev) => nodeDrag.start(String(sName), ev)"
          @pointermove="nodeDrag.move"
          @pointerup="nodeDrag.end(String(sName))"
        >
          <div class="sm-head">
            <MarqueeText class="sm-title" :text="String(sName)" />
            <NTag v-if="activeCtrl.initialState === sName" size="small" type="info">{{
              L('initialBadge')
            }}</NTag>
          </div>
          <MarqueeText class="sm-sub" :text="dag.formatStateAnimSummary(st) || L('noAnimRef')" />
        </div>
      </div>
    </div>
    <EmptyState v-else style="padding: 16px" :title="L('emptyTitle')" :description="L('emptyDesc')">
      <template #action
        ><NButton size="small" type="primary" @click="handleCreate">{{
          L('createController')
        }}</NButton></template
      >
    </EmptyState>

    <Transition name="nw-collapse" v-bind="collapseTransition">
      <div v-if="draft" class="sm-edit">
        <template v-if="draft.kind === 'state'">
          <span class="sm-title">{{ L('inspectorStateTitle') }}</span>
          <NInput
            v-for="[k, ph, st] in [
              ['name', 'stateName', 'width: 112px'],
              ['anims', 'stateAnims', 'flex: 1 1 130px; min-width: 100px']
            ] as const"
            :key="k"
            v-model:value="draft[k]"
            size="small"
            :style="st"
            :placeholder="L(ph)"
          />
          <NInputNumber
            v-model:value="draft.blendTransition"
            size="small"
            style="width: 76px"
            :min="0"
            :max="5"
            :step="0.05"
          />
          <NSwitch v-model:value="draft.shortestPath" size="small" /><span>{{
            L('shortestPath')
          }}</span>
          <NSwitch v-model:value="draft.makeInitial" size="small" /><span>{{
            L('setInitial')
          }}</span>
        </template>
        <template v-else>
          <span class="sm-title">{{ L('inspectorTransitionTitle') }}</span>
          <NSelect
            v-for="k in ['fromState', 'toState'] as const"
            :key="k"
            v-model:value="draft[k]"
            size="small"
            style="width: 112px"
            :options="stateNames.map((n) => ({ label: n, value: n }))"
            :consistent-menu-width="false"
            :disabled="k === 'fromState' && draft.index !== null"
          />
          <NInput
            v-model:value="draft.condition"
            size="small"
            style="flex: 1 1 130px; min-width: 100px"
            :placeholder="L('condition')"
          />
        </template>
        <NButton size="small" type="primary" @click="commitDraft(false)">{{
          L(draft.kind === 'state' ? 'saveState' : 'saveTransition')
        }}</NButton>
        <NButton
          v-if="dag.canDeleteControllerDraft(activeCtrl, draft)"
          size="small"
          quaternary
          :render-icon="iconFn(Trash2)"
          @click="commitDraft(true)"
        />
        <NButton size="small" quaternary @click="draft = null">{{ L('cancelEdit') }}</NButton>
      </div>
    </Transition>

    <ControllerTransitionLog v-if="showLog && activeCtrl" :transition-log="transitionLog" />
  </div>
</template>

<style scoped>
.sm-wrap {
  flex: 1 1 auto;
  min-width: 260px;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: var(--nw-fs-xs);
  color: var(--nw-text-2);
}
.sm-bar,
.sm-edit,
.sm-head {
  display: flex;
  align-items: center;
  gap: 6px;
}
.sm-bar {
  flex-wrap: nowrap;
  flex-shrink: 0;
  min-height: var(--nw-h-sm);
  overflow-x: auto;
  scrollbar-width: none;
}
.sm-bar > * {
  flex-shrink: 0;
}
.sm-edit {
  flex-wrap: wrap;
  flex-shrink: 0;
  padding: 6px 8px;
  background: var(--nw-bg-raised);
}
.sm-edit :deep(.n-input-number-input) {
  font-variant-numeric: tabular-nums;
}
.sm-head {
  justify-content: space-between;
  min-width: 0;
}
.sm-canvas {
  flex: 1 1 96px;
  min-height: 84px;
  overflow: auto;
  background: var(--nw-bg-base);
}
.sm-canvas,
.sm-edit {
  border: 1px solid var(--nw-border);
  border-radius: var(--nw-radius-sm);
}
.sm-chip,
.sm-node {
  position: absolute;
  border: 1px solid var(--nw-border-strong);
  background: var(--nw-bg-raised);
}
.sm-chip {
  transform: translate(-50%, -50%);
  max-width: 120px;
  padding: 2px 6px;
  border-radius: var(--nw-radius-sm);
  cursor: pointer;
}
.sm-chip.is-flash,
.sm-node.is-active {
  border-color: var(--nw-primary);
  color: var(--nw-text);
}
.sm-node {
  padding: 6px 8px;
  border-radius: var(--nw-radius-md);
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  cursor: grab;
  user-select: none;
  touch-action: none;
}
.sm-node.is-active {
  background: var(--nw-primary-soft);
}
.sm-title {
  font-weight: 600;
  color: var(--nw-text);
}
.sm-sub {
  color: var(--nw-text-3);
}
.sm-sub,
.sm-chip {
  font-family: var(--nw-mono);
}
@container timeline (max-width: 599px) {
  .sm-wrap {
    min-width: 0;
    min-height: 0;
  }
  .sm-bar {
    flex-wrap: wrap;
    overflow-x: visible;
    gap: 4px;
  }
}
</style>
