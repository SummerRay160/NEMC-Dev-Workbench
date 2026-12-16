<script setup lang="ts">
/** 属性检查器自定义渲染器区：按 renderer 分发渐变、原版/网易纸娃娃与物品渲染字段。 */
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { NInput, NInputNumber, NSelect, NSwitch } from 'naive-ui'
import type { JsonUiEditableNode } from '../../../../../../../../shared/dto/studio-editor'
import JsonUiColorField from '../JsonUiColorField.vue'
import {
  hexToUnitRgba,
  ORIENTATION_OPTIONS,
  RENDERER_OPTIONS,
  unitRgbaToHex
} from '../inspector-fields'

const props = defineProps<{ readonly node: JsonUiEditableNode }>()
const emit = defineEmits<{ patch: [value: Record<string, unknown>] }>()

const { t } = useI18n()
const draftModel = ref('')
const draftEntity = ref('')
const draftSkeleton = ref('')
const draftAnim = ref('')
const draftItem = ref('')

const bag = computed<Record<string, unknown>>(() => {
  const raw = props.node.props['property_bag']
  return raw && typeof raw === 'object' && !Array.isArray(raw)
    ? (raw as Record<string, unknown>)
    : {}
})

watch(
  () => [props.node.path, props.node.props],
  () => {
    draftModel.value = String(props.node.props['modelname'] ?? '')
    draftEntity.value = String(props.node.props['entity_identifier'] ?? '')
    draftSkeleton.value = String(props.node.props['skeleton_model_name'] ?? '')
    draftAnim.value = String(props.node.props['animation'] ?? '')
    draftItem.value = String(bag.value['itemName'] ?? '')
  },
  { immediate: true }
)

const renderer = computed(() => String(props.node.props['renderer'] ?? ''))
const isGradient = computed(() => renderer.value === 'gradient_renderer')
const isPaperDoll = computed(
  () => renderer.value === 'paper_doll_renderer' || renderer.value === 'live_player_renderer'
)
const isNeteaseDoll = computed(() => renderer.value === 'netease_paper_doll_renderer')
const isItem = computed(() => renderer.value === 'inventory_item_renderer')

const color1Hex = computed(() => unitRgbaToHex(props.node.props['color1'], '#141A26D0'))
const color2Hex = computed(() => unitRgbaToHex(props.node.props['color2'], '#141A2628'))

function patchRgba(key: 'color1' | 'color2', hex: string): void {
  const rgba = hexToUnitRgba(hex)
  if (rgba) emit('patch', { [key]: [...rgba] })
}

function patchBag(delta: Record<string, unknown>): void {
  emit('patch', { property_bag: { ...bag.value, ...delta } })
}
</script>

<template>
  <div class="group">
    <div class="group__title">{{ t('studioEditor.inspector.customSection') }}</div>

    <div class="field">
      <span class="field__label">{{ t('studioEditor.inspector.renderer') }}</span>
      <NSelect
        size="small"
        filterable
        tag
        :value="renderer"
        :options="RENDERER_OPTIONS"
        @update:value="(v) => emit('patch', { renderer: String(v) })"
      />
    </div>

    <template v-if="isGradient">
      <div class="field">
        <span class="field__label">{{ t('studioEditor.inspector.color1') }}</span>
        <JsonUiColorField
          :show-alpha="true"
          :value="color1Hex"
          @commit="(v) => patchRgba('color1', v)"
        />
      </div>
      <div class="field">
        <span class="field__label">{{ t('studioEditor.inspector.color2') }}</span>
        <JsonUiColorField
          :show-alpha="true"
          :value="color2Hex"
          @commit="(v) => patchRgba('color2', v)"
        />
      </div>
      <div class="field">
        <span class="field__label">{{ t('studioEditor.inspector.gradientDir') }}</span>
        <NSelect
          size="small"
          :value="String(node.props['gradient_direction'] ?? 'vertical')"
          :options="ORIENTATION_OPTIONS"
          @update:value="(v) => emit('patch', { gradient_direction: String(v) })"
        />
      </div>
    </template>

    <template v-if="isPaperDoll">
      <div class="field">
        <span class="field__label">{{ t('studioEditor.inspector.modelName') }}</span>
        <NInput
          v-model:value="draftModel"
          size="small"
          @blur="emit('patch', { modelname: draftModel })"
          @keyup.enter="emit('patch', { modelname: draftModel })"
        />
      </div>
      <div class="field">
        <span class="field__label">{{ t('studioEditor.inspector.modelSize') }}</span>
        <NInputNumber
          size="small"
          :step="0.1"
          :min="0.1"
          :value="Number(node.props['modelsize'] ?? 1) || 1"
          @update:value="(v) => v !== null && emit('patch', { modelsize: v })"
        />
      </div>
      <div class="field">
        <span class="field__label">{{ t('studioEditor.inspector.scissorTest') }}</span>
        <NSwitch
          size="small"
          :value="Boolean(node.props['enable_scissor_test'])"
          @update:value="(v) => emit('patch', { enable_scissor_test: Boolean(v) })"
        />
      </div>
    </template>

    <template v-if="isNeteaseDoll">
      <div class="field">
        <span class="field__label">{{ t('studioEditor.inspector.entityId') }}</span>
        <NInput
          v-model:value="draftEntity"
          size="small"
          @blur="emit('patch', { entity_identifier: draftEntity })"
          @keyup.enter="emit('patch', { entity_identifier: draftEntity })"
        />
      </div>
      <div class="field">
        <span class="field__label">{{ t('studioEditor.inspector.skeletonModel') }}</span>
        <NInput
          v-model:value="draftSkeleton"
          size="small"
          @blur="emit('patch', { skeleton_model_name: draftSkeleton })"
          @keyup.enter="emit('patch', { skeleton_model_name: draftSkeleton })"
        />
      </div>
      <div class="field">
        <span class="field__label">{{ t('studioEditor.inspector.screenScale') }}</span>
        <NInputNumber
          size="small"
          :step="0.1"
          :min="0.1"
          :value="Number(node.props['screen_scale'] ?? 1) || 1"
          @update:value="(v) => v !== null && emit('patch', { screen_scale: v })"
        />
      </div>
      <div class="field">
        <span class="field__label">{{ t('studioEditor.inspector.initRot') }}</span>
        <div class="field__triple">
          <NInputNumber
            size="small"
            :value="Number(node.props['init_rot_x'] ?? 0) || 0"
            @update:value="(v) => v !== null && emit('patch', { init_rot_x: v })"
          />
          <NInputNumber
            size="small"
            :value="Number(node.props['init_rot_y'] ?? 0) || 0"
            @update:value="(v) => v !== null && emit('patch', { init_rot_y: v })"
          />
          <NInputNumber
            size="small"
            :value="Number(node.props['init_rot_z'] ?? 0) || 0"
            @update:value="(v) => v !== null && emit('patch', { init_rot_z: v })"
          />
        </div>
      </div>
      <div class="field">
        <span class="field__label">{{ t('studioEditor.inspector.animation') }}</span>
        <NInput
          v-model:value="draftAnim"
          size="small"
          @blur="emit('patch', { animation: draftAnim })"
          @keyup.enter="emit('patch', { animation: draftAnim })"
        />
      </div>
      <div class="field">
        <span class="field__label">{{ t('studioEditor.inspector.animationLooped') }}</span>
        <NSwitch
          size="small"
          :value="node.props['animation_looped'] !== false"
          @update:value="(v) => emit('patch', { animation_looped: Boolean(v) })"
        />
      </div>
      <div class="field">
        <span class="field__label">{{ t('studioEditor.inspector.scissorTest') }}</span>
        <NSwitch
          size="small"
          :value="Boolean(node.props['enable_scissor_test'])"
          @update:value="(v) => emit('patch', { enable_scissor_test: Boolean(v) })"
        />
      </div>
    </template>

    <template v-if="isItem">
      <div class="field">
        <span class="field__label">{{ t('studioEditor.inspector.itemName') }}</span>
        <NInput
          v-model:value="draftItem"
          size="small"
          @blur="patchBag({ itemName: draftItem })"
          @keyup.enter="patchBag({ itemName: draftItem })"
        />
      </div>
      <div class="field">
        <span class="field__label">{{ t('studioEditor.inspector.auxValue') }}</span>
        <NInputNumber
          size="small"
          :min="0"
          :value="Number(bag['auxValue'] ?? 0) || 0"
          @update:value="(v) => v !== null && patchBag({ auxValue: v })"
        />
      </div>
      <div class="field">
        <span class="field__label">{{ t('studioEditor.inspector.isEnchanted') }}</span>
        <NSwitch
          size="small"
          :value="Boolean(bag['isEnchanted'])"
          @update:value="(v) => patchBag({ isEnchanted: Boolean(v) })"
        />
      </div>
    </template>
  </div>
</template>
