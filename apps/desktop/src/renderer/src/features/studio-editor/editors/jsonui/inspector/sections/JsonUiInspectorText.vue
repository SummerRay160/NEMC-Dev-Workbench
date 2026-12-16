<script setup lang="ts">
/** 属性检查器文本与字体区：覆盖全部 13 项 label 属性（含禁用色、连字符与敏感词过滤）。 */
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { NInput, NInputNumber, NSelect, NSwitch } from 'naive-ui'
import type { JsonUiEditableNode } from '../../../../../../../../shared/dto/studio-editor'
import JsonUiColorField from '../JsonUiColorField.vue'
import {
  ALIGN_OPTIONS,
  FONT_SIZE_OPTIONS,
  FONT_TYPE_OPTIONS,
  hexToUnitRgb,
  unitRgbToHex
} from '../inspector-fields'

const props = defineProps<{ readonly node: JsonUiEditableNode }>()
const emit = defineEmits<{ patch: [value: Record<string, unknown>] }>()

const { t } = useI18n()
const draftText = ref('')

watch(
  () => [props.node.path, props.node.props['text']],
  () => {
    draftText.value = String(props.node.props['text'] ?? '')
  },
  { immediate: true }
)

const fontType = computed(() => String(props.node.props['font_type'] ?? 'default'))
const fontSize = computed(() => String(props.node.props['font_size'] ?? 'normal'))
const fontScale = computed(() => Number(props.node.props['font_scale_factor'] ?? 1) || 1)
const align = computed(() => String(props.node.props['text_alignment'] ?? 'left'))
const linePadding = computed(() => Number(props.node.props['line_padding'] ?? 0) || 0)
const shadow = computed(() => Boolean(props.node.props['shadow']))
const localize = computed(() => props.node.props['localize'] !== false)
const hideHyphen = computed(() => Boolean(props.node.props['hide_hyphen']))
const profanity = computed(() => Boolean(props.node.props['enable_profanity_filter']))
const colorHex = computed(() => unitRgbToHex(props.node.props['color']))
const lockedColorHex = computed(() => unitRgbToHex(props.node.props['locked_color'], '#A0A0A0'))
const lockedAlpha = computed(() => {
  const n = Number(props.node.props['locked_alpha'] ?? 1)
  return Number.isFinite(n) ? n : 1
})

function commitText(): void {
  if (draftText.value !== String(props.node.props['text'] ?? '')) {
    emit('patch', { text: draftText.value })
  }
}

function updateRgb(key: 'color' | 'locked_color', hex: string): void {
  const rgb = hexToUnitRgb(hex)
  if (rgb) emit('patch', { [key]: [...rgb] })
}
</script>

<template>
  <div class="group">
    <div class="group__title">{{ t('studioEditor.inspector.content') }}</div>

    <div class="field field--top">
      <span class="field__label">{{ t('studioEditor.inspector.text') }}</span>
      <NInput
        v-model:value="draftText"
        type="textarea"
        :autosize="{ minRows: 1, maxRows: 4 }"
        size="small"
        @blur="commitText"
        @keydown.ctrl.enter="commitText"
      />
    </div>

    <div class="field">
      <span class="field__label">{{ t('studioEditor.inspector.fontType') }}</span>
      <NSelect
        size="small"
        filterable
        tag
        :value="fontType"
        :options="FONT_TYPE_OPTIONS"
        @update:value="(v) => emit('patch', { font_type: String(v) })"
      />
    </div>

    <div class="field">
      <span class="field__label">{{ t('studioEditor.inspector.fontSize') }}</span>
      <NSelect
        size="small"
        :value="fontSize"
        :options="FONT_SIZE_OPTIONS"
        @update:value="(v) => emit('patch', { font_size: String(v) })"
      />
    </div>

    <div class="field">
      <span class="field__label">{{ t('studioEditor.inspector.fontScale') }}</span>
      <NInputNumber
        size="small"
        :step="0.1"
        :min="0.1"
        :max="4"
        :value="fontScale"
        @update:value="(v) => v !== null && emit('patch', { font_scale_factor: v })"
      />
    </div>

    <div class="field">
      <span class="field__label">{{ t('studioEditor.inspector.textAlign') }}</span>
      <NSelect
        size="small"
        :value="align"
        :options="ALIGN_OPTIONS"
        @update:value="(v) => emit('patch', { text_alignment: String(v) })"
      />
    </div>

    <div class="field">
      <span class="field__label">{{ t('studioEditor.inspector.linePadding') }}</span>
      <NInputNumber
        size="small"
        :value="linePadding"
        @update:value="(v) => v !== null && emit('patch', { line_padding: v })"
      />
    </div>

    <div class="field">
      <span class="field__label">{{ t('studioEditor.inspector.color') }}</span>
      <JsonUiColorField :value="colorHex" @commit="(v) => updateRgb('color', v)" />
    </div>

    <div class="field">
      <span class="field__label">{{ t('studioEditor.inspector.lockedColor') }}</span>
      <JsonUiColorField :value="lockedColorHex" @commit="(v) => updateRgb('locked_color', v)" />
    </div>

    <div class="field">
      <span class="field__label">{{ t('studioEditor.inspector.lockedAlpha') }}</span>
      <NInputNumber
        size="small"
        :min="0"
        :max="1"
        :step="0.05"
        :value="lockedAlpha"
        @update:value="(v) => v !== null && emit('patch', { locked_alpha: v })"
      />
    </div>

    <div class="field">
      <span class="field__label">{{ t('studioEditor.inspector.shadow') }}</span>
      <NSwitch
        size="small"
        :value="shadow"
        @update:value="(v) => emit('patch', { shadow: Boolean(v) })"
      />
    </div>

    <div class="field">
      <span class="field__label">{{ t('studioEditor.inspector.localize') }}</span>
      <NSwitch
        size="small"
        :value="localize"
        @update:value="(v) => emit('patch', { localize: Boolean(v) })"
      />
    </div>

    <div class="field">
      <span class="field__label">{{ t('studioEditor.inspector.hideHyphen') }}</span>
      <NSwitch
        size="small"
        :value="hideHyphen"
        @update:value="(v) => emit('patch', { hide_hyphen: Boolean(v) })"
      />
    </div>

    <div class="field">
      <span class="field__label">{{ t('studioEditor.inspector.profanityFilter') }}</span>
      <NSwitch
        size="small"
        :value="profanity"
        @update:value="(v) => emit('patch', { enable_profanity_filter: Boolean(v) })"
      />
    </div>
  </div>
</template>
