<script setup lang="ts">
/** 属性检查器通用基类区：覆盖控件标识、状态、层级、锚点、尺寸上下限与裁剪偏移。 */
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { NInput, NInputNumber, NSelect, NSwitch } from 'naive-ui'
import type { JsonUiEditableNode } from '../../../../../../../../shared/dto/studio-editor'
import {
  ANCHOR_OPTIONS,
  DRAGGABLE_OPTIONS,
  numPairOfProp,
  pairOfProp,
  parseDim
} from '../inspector-fields'

const props = defineProps<{ readonly node: JsonUiEditableNode }>()
const emit = defineEmits<{
  patch: [value: Record<string, unknown>]
  rename: [nextName: string]
}>()

const { t } = useI18n()
const draftName = ref('')
const draftW = ref('')
const draftH = ref('')
const draftMinW = ref('')
const draftMinH = ref('')
const draftMaxW = ref('')
const draftMaxH = ref('')

watch(
  () => [
    props.node.path,
    props.node.name,
    props.node.props['size'],
    props.node.props['min_size'],
    props.node.props['max_size']
  ],
  () => {
    draftName.value = props.node.name
    const [w, h] = pairOfProp(props.node.props, 'size', ['100%', '100%'])
    const [mw, mh] = pairOfProp(props.node.props, 'min_size', ['', ''])
    const [xw, xh] = pairOfProp(props.node.props, 'max_size', ['', ''])
    draftW.value = String(w)
    draftH.value = String(h)
    draftMinW.value = String(mw)
    draftMinH.value = String(mh)
    draftMaxW.value = String(xw)
    draftMaxH.value = String(xh)
  },
  { immediate: true }
)

const visibleVal = computed(() => props.node.props['visible'] !== false)
const enabledVal = computed(() => props.node.props['enabled'] !== false)
const propagateAlpha = computed(() => Boolean(props.node.props['propagate_alpha']))
const clipsVal = computed(() => Boolean(props.node.props['clips_children']))
const layerVal = computed(() => Number(props.node.props['layer'] ?? 0) || 0)
const priorityVal = computed(() => Number(props.node.props['priority'] ?? 0) || 0)
const alphaVal = computed(() => {
  const n = Number(props.node.props['alpha'] ?? 1)
  return Number.isFinite(n) ? n : 1
})
const draggableVal = computed(() => String(props.node.props['draggable'] ?? 'not_draggable'))
const anchorFrom = computed(() => String(props.node.props['anchor_from'] ?? 'center'))
const anchorTo = computed(() => String(props.node.props['anchor_to'] ?? 'center'))
const offsetPair = computed(() => numPairOfProp(props.node.props, 'offset', [0, 0]))
const clipOffsetPair = computed(() => numPairOfProp(props.node.props, 'clip_offset', [0, 0]))

function commitName(): void {
  const next = draftName.value.trim()
  if (next && next !== props.node.name) emit('rename', next)
}

function commitDimPair(key: 'size' | 'min_size' | 'max_size', a: string, b: string): void {
  if (!a.trim() && !b.trim()) return
  emit('patch', { [key]: [parseDim(a || '0'), parseDim(b || '0')] })
}
</script>

<template>
  <div class="group">
    <div class="group__title">{{ t('studioEditor.inspector.identity') }}</div>
    <div class="field">
      <span class="field__label">{{ t('studioEditor.inspector.name') }}</span>
      <NInput v-model:value="draftName" size="small" @blur="commitName" @keyup.enter="commitName" />
    </div>
    <div class="field">
      <span class="field__label">{{ t('studioEditor.inspector.visible') }}</span>
      <NSwitch
        size="small"
        :value="visibleVal"
        @update:value="(v) => emit('patch', { visible: Boolean(v) })"
      />
    </div>
    <div class="field">
      <span class="field__label">{{ t('studioEditor.inspector.enabled') }}</span>
      <NSwitch
        size="small"
        :value="enabledVal"
        @update:value="(v) => emit('patch', { enabled: Boolean(v) })"
      />
    </div>
    <div class="field">
      <span class="field__label">{{ t('studioEditor.inspector.layer') }}</span>
      <NInputNumber
        size="small"
        :value="layerVal"
        @update:value="(v) => v !== null && emit('patch', { layer: v })"
      />
    </div>
    <div class="field">
      <span class="field__label">{{ t('studioEditor.inspector.priority') }}</span>
      <NInputNumber
        size="small"
        :value="priorityVal"
        @update:value="(v) => v !== null && emit('patch', { priority: v })"
      />
    </div>
    <div class="field">
      <span class="field__label">{{ t('studioEditor.inspector.alpha') }}</span>
      <NInputNumber
        size="small"
        :min="0"
        :max="1"
        :step="0.05"
        :value="alphaVal"
        @update:value="(v) => v !== null && emit('patch', { alpha: v })"
      />
    </div>
    <div class="field">
      <span class="field__label">{{ t('studioEditor.inspector.propagateAlpha') }}</span>
      <NSwitch
        size="small"
        :value="propagateAlpha"
        @update:value="(v) => emit('patch', { propagate_alpha: Boolean(v) })"
      />
    </div>
    <div class="field">
      <span class="field__label">{{ t('studioEditor.inspector.draggable') }}</span>
      <NSelect
        size="small"
        :value="draggableVal"
        :options="DRAGGABLE_OPTIONS"
        @update:value="(v) => emit('patch', { draggable: String(v) })"
      />
    </div>
  </div>

  <div class="group">
    <div class="group__title">{{ t('studioEditor.inspector.layout') }}</div>
    <div class="field">
      <span class="field__label">{{ t('studioEditor.inspector.anchorFrom') }}</span>
      <NSelect
        size="small"
        :value="anchorFrom"
        :options="ANCHOR_OPTIONS"
        @update:value="(v) => emit('patch', { anchor_from: String(v) })"
      />
    </div>
    <div class="field">
      <span class="field__label">{{ t('studioEditor.inspector.anchorTo') }}</span>
      <NSelect
        size="small"
        :value="anchorTo"
        :options="ANCHOR_OPTIONS"
        @update:value="(v) => emit('patch', { anchor_to: String(v) })"
      />
    </div>
    <div class="field">
      <span class="field__label">{{ t('studioEditor.inspector.offset') }}</span>
      <div class="field__pair">
        <NInputNumber
          size="small"
          :value="offsetPair[0]"
          @update:value="(v) => v !== null && emit('patch', { offset: [v, offsetPair[1]] })"
        />
        <NInputNumber
          size="small"
          :value="offsetPair[1]"
          @update:value="(v) => v !== null && emit('patch', { offset: [offsetPair[0], v] })"
        />
      </div>
    </div>
    <div class="field">
      <span class="field__label">{{ t('studioEditor.inspector.size') }}</span>
      <div class="field__pair">
        <NInput
          v-model:value="draftW"
          size="small"
          @blur="commitDimPair('size', draftW, draftH)"
          @keyup.enter="commitDimPair('size', draftW, draftH)"
        />
        <NInput
          v-model:value="draftH"
          size="small"
          @blur="commitDimPair('size', draftW, draftH)"
          @keyup.enter="commitDimPair('size', draftW, draftH)"
        />
      </div>
    </div>
    <div class="field">
      <span class="field__label">{{ t('studioEditor.inspector.minSize') }}</span>
      <div class="field__pair">
        <NInput
          v-model:value="draftMinW"
          size="small"
          @blur="commitDimPair('min_size', draftMinW, draftMinH)"
          @keyup.enter="commitDimPair('min_size', draftMinW, draftMinH)"
        />
        <NInput
          v-model:value="draftMinH"
          size="small"
          @blur="commitDimPair('min_size', draftMinW, draftMinH)"
          @keyup.enter="commitDimPair('min_size', draftMinW, draftMinH)"
        />
      </div>
    </div>
    <div class="field">
      <span class="field__label">{{ t('studioEditor.inspector.maxSize') }}</span>
      <div class="field__pair">
        <NInput
          v-model:value="draftMaxW"
          size="small"
          @blur="commitDimPair('max_size', draftMaxW, draftMaxH)"
          @keyup.enter="commitDimPair('max_size', draftMaxW, draftMaxH)"
        />
        <NInput
          v-model:value="draftMaxH"
          size="small"
          @blur="commitDimPair('max_size', draftMaxW, draftMaxH)"
          @keyup.enter="commitDimPair('max_size', draftMaxW, draftMaxH)"
        />
      </div>
    </div>
    <div class="field">
      <span class="field__label">{{ t('studioEditor.inspector.clipsChildren') }}</span>
      <NSwitch
        size="small"
        :value="clipsVal"
        @update:value="(v) => emit('patch', { clips_children: Boolean(v) })"
      />
    </div>
    <div class="field">
      <span class="field__label">{{ t('studioEditor.inspector.clipOffset') }}</span>
      <div class="field__pair">
        <NInputNumber
          size="small"
          :value="clipOffsetPair[0]"
          @update:value="
            (v) => v !== null && emit('patch', { clip_offset: [v, clipOffsetPair[1]] })
          "
        />
        <NInputNumber
          size="small"
          :value="clipOffsetPair[1]"
          @update:value="
            (v) => v !== null && emit('patch', { clip_offset: [clipOffsetPair[0], v] })
          "
        />
      </div>
    </div>
  </div>
</template>
