<script setup lang="ts">
/** 动画控制器状态/跳转内联检查器：编辑状态名称、动画列表、混出时间与跳转 Molang 条件。 */
import { h, type Component } from 'vue'
import { useI18n } from 'vue-i18n'
import { NButton, NInput, NInputNumber, NSelect, NSwitch } from 'naive-ui'
import { Trash2 } from 'lucide-vue-next'
import type { AnimationController } from '@workbench/mc-model-anim-engine'
import { collapseTransition } from '../../../../../lib/collapse-transition'
import { canDeleteControllerDraft, type ControllerInspectorDraft } from './controller-crud'

const props = defineProps<{
  readonly activeCtrl: AnimationController | null
  readonly stateNames: readonly string[]
}>()

const draft = defineModel<ControllerInspectorDraft | null>('draft', { default: null })

const emit = defineEmits<{
  commit: [del: boolean]
}>()

const { t } = useI18n()
const L = (k: string): string => t(`studioEditor.modelAnim.controller.${k}`)
const iconFn = (Icon: Component) => () => h(Icon, { size: 12 })

function patchDraft(patch: Record<string, unknown>): void {
  if (!draft.value) return
  draft.value = { ...draft.value, ...patch } as ControllerInspectorDraft
}
</script>

<template>
  <Transition name="nw-collapse" v-bind="collapseTransition">
    <div v-if="draft" class="sm-edit">
      <template v-if="draft.kind === 'state'">
        <span class="sm-edit__title">{{ L('inspectorStateTitle') }}</span>
        <NInput
          v-for="[k, ph, st] in [
            ['name', 'stateName', 'width: 112px'],
            ['anims', 'stateAnims', 'flex: 1 1 130px; min-width: 100px']
          ] as const"
          :key="k"
          :value="draft[k]"
          size="small"
          :style="st"
          :placeholder="L(ph)"
          @update:value="(v: string) => patchDraft({ [k]: v })"
        />
        <NInputNumber
          :value="draft.blendTransition"
          size="small"
          style="width: 76px"
          :min="0"
          :max="5"
          :step="0.05"
          @update:value="(v: number | null) => patchDraft({ blendTransition: v ?? 0 })"
        />
        <NSwitch
          :value="draft.shortestPath"
          size="small"
          @update:value="(v: boolean) => patchDraft({ shortestPath: v })"
        /><span>{{ L('shortestPath') }}</span>
        <NSwitch
          :value="draft.makeInitial"
          size="small"
          @update:value="(v: boolean) => patchDraft({ makeInitial: v })"
        /><span>{{ L('setInitial') }}</span>
      </template>
      <template v-else>
        <span class="sm-edit__title">{{ L('inspectorTransitionTitle') }}</span>
        <NSelect
          v-for="k in ['fromState', 'toState'] as const"
          :key="k"
          :value="draft[k]"
          size="small"
          style="width: 112px"
          :options="props.stateNames.map((n) => ({ label: n, value: n }))"
          :consistent-menu-width="false"
          :disabled="k === 'fromState' && draft.index !== null"
          @update:value="(v: string) => patchDraft({ [k]: v })"
        />
        <NInput
          :value="draft.condition"
          size="small"
          style="flex: 1 1 130px; min-width: 100px"
          :placeholder="L('condition')"
          @update:value="(v: string) => patchDraft({ condition: v })"
        />
      </template>
      <NButton size="small" type="primary" @click="emit('commit', false)">{{
        L(draft.kind === 'state' ? 'saveState' : 'saveTransition')
      }}</NButton>
      <NButton
        v-if="canDeleteControllerDraft(props.activeCtrl, draft)"
        size="small"
        quaternary
        :aria-label="L(draft.kind === 'state' ? 'deleteState' : 'deleteTransition')"
        :render-icon="iconFn(Trash2)"
        @click="emit('commit', true)"
      />
      <NButton size="small" quaternary @click="draft = null">{{ L('cancelEdit') }}</NButton>
    </div>
  </Transition>
</template>

<style scoped>
.sm-edit {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  flex-shrink: 0;
  padding: 6px 8px;
  background: var(--nw-bg-raised);
  border: 1px solid var(--nw-border);
  border-radius: var(--nw-radius-sm);
}
.sm-edit :deep(.n-input-number-input) {
  font-variant-numeric: tabular-nums;
}
.sm-edit__title {
  font-weight: 600;
  color: var(--nw-text);
}
</style>
