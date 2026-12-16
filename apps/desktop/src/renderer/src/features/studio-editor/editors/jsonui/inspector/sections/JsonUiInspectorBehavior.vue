<script setup lang="ts">
/** 属性检查器交互控件区：覆盖按钮、点击面板、输入框、滑动条、开关与轮盘的完整属性。 */
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { NInput, NInputNumber, NSelect, NSwitch } from 'naive-ui'
import type { JsonUiEditableNode } from '../../../../../../../../shared/dto/studio-editor'
import { ORIENTATION_OPTIONS } from '../inspector-fields'

const props = defineProps<{ readonly node: JsonUiEditableNode }>()
const emit = defineEmits<{ patch: [value: Record<string, unknown>] }>()

const { t } = useI18n()
const draftSound = ref('')
const draftDefCtrl = ref('')
const draftHoverCtrl = ref('')
const draftPressCtrl = ref('')
const draftTextBox = ref('')
const draftPlaceholder = ref('')
const draftToggleName = ref('')
const draftStates = ref('')

watch(
  () => [props.node.path, props.node.props],
  () => {
    const p = props.node.props
    draftSound.value = String(p['sound_name'] ?? '')
    draftDefCtrl.value = String(p['default_control'] ?? '')
    draftHoverCtrl.value = String(p['hover_control'] ?? '')
    draftPressCtrl.value = String(p['pressed_control'] ?? '')
    draftTextBox.value = String(p['text_box_name'] ?? '')
    draftPlaceholder.value = String(p['place_holder_text'] ?? '')
    draftToggleName.value = String(p['toggle_name'] ?? '')
    const sc = p['state_controls']
    draftStates.value = Array.isArray(sc) ? sc.map(String).join(', ') : ''
  },
  { immediate: true }
)

const hasSection = computed(() =>
  ['button', 'input_panel', 'edit_box', 'slider', 'toggle', 'selection_wheel'].includes(
    props.node.type
  )
)

function commitStates(): void {
  const list = draftStates.value
    .split(/[\n,]+/)
    .map((s) => s.trim())
    .filter(Boolean)
  emit('patch', { state_controls: list })
}
</script>

<template>
  <div v-if="hasSection" class="group">
    <div class="group__title">{{ t('studioEditor.inspector.behavior') }}</div>

    <template v-if="node.type === 'button'">
      <div class="field">
        <span class="field__label">{{ t('studioEditor.inspector.soundName') }}</span>
        <NInput
          v-model:value="draftSound"
          size="small"
          @blur="emit('patch', { sound_name: draftSound })"
          @keyup.enter="emit('patch', { sound_name: draftSound })"
        />
      </div>
      <div class="field">
        <span class="field__label">{{ t('studioEditor.inspector.soundVolume') }}</span>
        <NInputNumber
          size="small"
          :min="0"
          :max="2"
          :step="0.1"
          :value="Number(node.props['sound_volume'] ?? 1) || 1"
          @update:value="(v) => v !== null && emit('patch', { sound_volume: v })"
        />
      </div>
      <div class="field">
        <span class="field__label">{{ t('studioEditor.inspector.soundPitch') }}</span>
        <NInputNumber
          size="small"
          :min="0"
          :max="2"
          :step="0.1"
          :value="Number(node.props['sound_pitch'] ?? 1) || 1"
          @update:value="(v) => v !== null && emit('patch', { sound_pitch: v })"
        />
      </div>
      <div class="field">
        <span class="field__label">{{ t('studioEditor.inspector.defaultControl') }}</span>
        <NInput
          v-model:value="draftDefCtrl"
          size="small"
          @blur="emit('patch', { default_control: draftDefCtrl })"
          @keyup.enter="emit('patch', { default_control: draftDefCtrl })"
        />
      </div>
      <div class="field">
        <span class="field__label">{{ t('studioEditor.inspector.hoverControl') }}</span>
        <NInput
          v-model:value="draftHoverCtrl"
          size="small"
          @blur="emit('patch', { hover_control: draftHoverCtrl })"
          @keyup.enter="emit('patch', { hover_control: draftHoverCtrl })"
        />
      </div>
      <div class="field">
        <span class="field__label">{{ t('studioEditor.inspector.pressedControl') }}</span>
        <NInput
          v-model:value="draftPressCtrl"
          size="small"
          @blur="emit('patch', { pressed_control: draftPressCtrl })"
          @keyup.enter="emit('patch', { pressed_control: draftPressCtrl })"
        />
      </div>
    </template>

    <template v-if="node.type === 'input_panel'">
      <div class="field">
        <span class="field__label">{{ t('studioEditor.inspector.modal') }}</span>
        <NSwitch
          size="small"
          :value="Boolean(node.props['modal'])"
          @update:value="(v) => emit('patch', { modal: Boolean(v) })"
        />
      </div>
      <div class="field">
        <span class="field__label">{{ t('studioEditor.inspector.isSwallow') }}</span>
        <NSwitch
          size="small"
          :value="Boolean(node.props['is_swallow'])"
          @update:value="(v) => emit('patch', { is_swallow: Boolean(v) })"
        />
      </div>
      <div class="field">
        <span class="field__label">{{ t('studioEditor.inspector.preventTouch') }}</span>
        <NSwitch
          size="small"
          :value="Boolean(node.props['prevent_touch_input'])"
          @update:value="(v) => emit('patch', { prevent_touch_input: Boolean(v) })"
        />
      </div>
    </template>

    <template v-if="node.type === 'edit_box'">
      <div class="field">
        <span class="field__label">{{ t('studioEditor.inspector.maxLength') }}</span>
        <NInputNumber
          size="small"
          :min="1"
          :value="Number(node.props['max_length'] ?? 64) || 64"
          @update:value="(v) => v !== null && emit('patch', { max_length: v })"
        />
      </div>
      <div class="field">
        <span class="field__label">{{ t('studioEditor.inspector.enabledNewline') }}</span>
        <NSwitch
          size="small"
          :value="Boolean(node.props['enabled_newline'])"
          @update:value="(v) => emit('patch', { enabled_newline: Boolean(v) })"
        />
      </div>
      <div class="field">
        <span class="field__label">{{ t('studioEditor.inspector.textBoxName') }}</span>
        <NInput
          v-model:value="draftTextBox"
          size="small"
          @blur="emit('patch', { text_box_name: draftTextBox })"
          @keyup.enter="emit('patch', { text_box_name: draftTextBox })"
        />
      </div>
      <div class="field">
        <span class="field__label">{{ t('studioEditor.inspector.placeholderText') }}</span>
        <NInput
          v-model:value="draftPlaceholder"
          size="small"
          @blur="emit('patch', { place_holder_text: draftPlaceholder })"
          @keyup.enter="emit('patch', { place_holder_text: draftPlaceholder })"
        />
      </div>
    </template>

    <template v-if="node.type === 'slider'">
      <div class="field">
        <span class="field__label">{{ t('studioEditor.inspector.sliderDirection') }}</span>
        <NSelect
          size="small"
          :value="String(node.props['slider_direction'] ?? 'horizontal')"
          :options="ORIENTATION_OPTIONS"
          @update:value="(v) => emit('patch', { slider_direction: String(v) })"
        />
      </div>
      <div class="field">
        <span class="field__label">{{ t('studioEditor.inspector.sliderSteps') }}</span>
        <NInputNumber
          size="small"
          :min="1"
          :value="Number(node.props['slider_steps'] ?? 10) || 10"
          @update:value="(v) => v !== null && emit('patch', { slider_steps: v })"
        />
      </div>
    </template>

    <template v-if="node.type === 'toggle'">
      <div class="field">
        <span class="field__label">{{ t('studioEditor.inspector.toggleDefault') }}</span>
        <NSwitch
          size="small"
          :value="Boolean(node.props['toggle_default_state'])"
          @update:value="(v) => emit('patch', { toggle_default_state: Boolean(v) })"
        />
      </div>
      <div class="field">
        <span class="field__label">{{ t('studioEditor.inspector.toggleName') }}</span>
        <NInput
          v-model:value="draftToggleName"
          size="small"
          @blur="emit('patch', { toggle_name: draftToggleName })"
          @keyup.enter="emit('patch', { toggle_name: draftToggleName })"
        />
      </div>
      <div class="field">
        <span class="field__label">{{ t('studioEditor.inspector.radioGroup') }}</span>
        <NSwitch
          size="small"
          :value="Boolean(node.props['radio_toggle_group'])"
          @update:value="(v) => emit('patch', { radio_toggle_group: Boolean(v) })"
        />
      </div>
    </template>

    <template v-if="node.type === 'selection_wheel'">
      <div class="field">
        <span class="field__label">{{ t('studioEditor.inspector.sliceCount') }}</span>
        <NInputNumber
          size="small"
          :min="2"
          :max="16"
          :value="Number(node.props['slice_count'] ?? 8) || 8"
          @update:value="(v) => v !== null && emit('patch', { slice_count: v })"
        />
      </div>
      <div class="field">
        <span class="field__label">{{ t('studioEditor.inspector.initialSlice') }}</span>
        <NInputNumber
          size="small"
          :min="0"
          :value="Number(node.props['initial_button_slice'] ?? 0) || 0"
          @update:value="(v) => v !== null && emit('patch', { initial_button_slice: v })"
        />
      </div>
      <div class="field">
        <span class="field__label">{{ t('studioEditor.inspector.innerRadius') }}</span>
        <NInputNumber
          size="small"
          :min="0"
          :max="1"
          :step="0.05"
          :value="Number(node.props['inner_radius'] ?? 0.35) || 0.35"
          @update:value="(v) => v !== null && emit('patch', { inner_radius: v })"
        />
      </div>
      <div class="field">
        <span class="field__label">{{ t('studioEditor.inspector.outerRadius') }}</span>
        <NInputNumber
          size="small"
          :min="0.1"
          :max="1"
          :step="0.05"
          :value="Number(node.props['outer_radius'] ?? 1) || 1"
          @update:value="(v) => v !== null && emit('patch', { outer_radius: v })"
        />
      </div>
      <div class="field field--top">
        <span class="field__label">{{ t('studioEditor.inspector.stateControls') }}</span>
        <NInput
          v-model:value="draftStates"
          type="textarea"
          :autosize="{ minRows: 1, maxRows: 3 }"
          size="small"
          @blur="commitStates"
          @keydown.ctrl.enter="commitStates"
        />
      </div>
    </template>
  </div>
</template>
