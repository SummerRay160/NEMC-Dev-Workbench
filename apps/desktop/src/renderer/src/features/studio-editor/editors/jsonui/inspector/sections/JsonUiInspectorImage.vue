<script setup lang="ts">
/** 属性检查器纹理与切片区：覆盖 22 项 image 属性（含 UV、平铺缩放、新版四边九宫与旋转）。 */
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { NInput, NInputNumber, NSelect, NSwitch } from 'naive-ui'
import type { JsonUiEditableNode } from '../../../../../../../../shared/dto/studio-editor'
import JsonUiColorField from '../JsonUiColorField.vue'
import {
  CLIP_DIR_OPTIONS,
  formatNineSlice,
  hexToUnitRgb,
  numPairOfProp,
  parseNineSlice,
  parseTiledValue,
  TILED_OPTIONS,
  unitRgbToHex
} from '../inspector-fields'

const props = defineProps<{ readonly node: JsonUiEditableNode }>()
const emit = defineEmits<{ patch: [value: Record<string, unknown>] }>()

const { t } = useI18n()
const draftTex = ref('')
const draftSlice = ref('')

watch(
  () => [props.node.path, props.node.props['texture'], props.node.props['nineslice_size']],
  () => {
    draftTex.value = String(props.node.props['texture'] ?? '')
    draftSlice.value = formatNineSlice(props.node.props['nineslice_size'])
  },
  { immediate: true }
)

const fillVal = computed(() => Boolean(props.node.props['fill']))
const keepRatio = computed(() => props.node.props['keep_ratio'] !== false)
const bilinear = computed(() => Boolean(props.node.props['bilinear']))
const grayscale = computed(() => Boolean(props.node.props['grayscale']))
const tiledVal = computed(() => String(props.node.props['tiled'] ?? 'false'))
const tiledScale = computed(() => numPairOfProp(props.node.props, 'tiled_scale', [1, 1]))
const uvPair = computed(() => numPairOfProp(props.node.props, 'uv', [0, 0]))
const uvSizePair = computed(() => numPairOfProp(props.node.props, 'uv_size', [0, 0]))
const newSlice = computed(() => Boolean(props.node.props['is_new_nine_slice']))
const clipDir = computed(() => String(props.node.props['clip_direction'] ?? 'left'))
const clipRatio = computed(() => Number(props.node.props['clip_ratio'] ?? 0) || 0)
const pivotPair = computed(() => numPairOfProp(props.node.props, 'rotate_pivot', [0.5, 0.5]))
const rotateAngle = computed(() => Number(props.node.props['rotate_angle'] ?? 0) || 0)
const colorHex = computed(() => unitRgbToHex(props.node.props['color']))

function commitTex(): void {
  if (draftTex.value !== String(props.node.props['texture'] ?? '')) {
    emit('patch', { texture: draftTex.value })
  }
}

function commitSlice(): void {
  const parsed = parseNineSlice(draftSlice.value)
  if (parsed !== null) emit('patch', { nineslice_size: parsed })
}

function updateColor(hex: string): void {
  const rgb = hexToUnitRgb(hex)
  if (rgb) emit('patch', { color: [...rgb] })
}
</script>

<template>
  <div class="group">
    <div class="group__title">{{ t('studioEditor.inspector.image') }}</div>

    <div class="field">
      <span class="field__label">{{ t('studioEditor.inspector.texture') }}</span>
      <NInput v-model:value="draftTex" size="small" @blur="commitTex" @keyup.enter="commitTex" />
    </div>

    <div class="field">
      <span class="field__label">{{ t('studioEditor.inspector.fill') }}</span>
      <NSwitch
        size="small"
        :value="fillVal"
        @update:value="(v) => emit('patch', { fill: Boolean(v) })"
      />
    </div>

    <div class="field">
      <span class="field__label">{{ t('studioEditor.inspector.keepRatio') }}</span>
      <NSwitch
        size="small"
        :value="keepRatio"
        @update:value="(v) => emit('patch', { keep_ratio: Boolean(v) })"
      />
    </div>

    <div class="field">
      <span class="field__label">{{ t('studioEditor.inspector.tiled') }}</span>
      <NSelect
        size="small"
        :value="tiledVal"
        :options="TILED_OPTIONS"
        @update:value="(v) => emit('patch', { tiled: parseTiledValue(String(v)) })"
      />
    </div>

    <div class="field">
      <span class="field__label">{{ t('studioEditor.inspector.tiledScale') }}</span>
      <div class="field__pair">
        <NInputNumber
          size="small"
          :step="0.1"
          :value="tiledScale[0]"
          @update:value="(v) => v !== null && emit('patch', { tiled_scale: [v, tiledScale[1]] })"
        />
        <NInputNumber
          size="small"
          :step="0.1"
          :value="tiledScale[1]"
          @update:value="(v) => v !== null && emit('patch', { tiled_scale: [tiledScale[0], v] })"
        />
      </div>
    </div>

    <div class="field">
      <span class="field__label">{{ t('studioEditor.inspector.uv') }}</span>
      <div class="field__pair">
        <NInputNumber
          size="small"
          :value="uvPair[0]"
          @update:value="(v) => v !== null && emit('patch', { uv: [v, uvPair[1]] })"
        />
        <NInputNumber
          size="small"
          :value="uvPair[1]"
          @update:value="(v) => v !== null && emit('patch', { uv: [uvPair[0], v] })"
        />
      </div>
    </div>

    <div class="field">
      <span class="field__label">{{ t('studioEditor.inspector.uvSize') }}</span>
      <div class="field__pair">
        <NInputNumber
          size="small"
          :min="0"
          :value="uvSizePair[0]"
          @update:value="(v) => v !== null && emit('patch', { uv_size: [v, uvSizePair[1]] })"
        />
        <NInputNumber
          size="small"
          :min="0"
          :value="uvSizePair[1]"
          @update:value="(v) => v !== null && emit('patch', { uv_size: [uvSizePair[0], v] })"
        />
      </div>
    </div>

    <div class="field">
      <span class="field__label">{{ t('studioEditor.inspector.nineslice') }}</span>
      <NInput
        v-model:value="draftSlice"
        size="small"
        @blur="commitSlice"
        @keyup.enter="commitSlice"
      />
    </div>

    <div class="field">
      <span class="field__label">{{ t('studioEditor.inspector.newNineSlice') }}</span>
      <NSwitch
        size="small"
        :value="newSlice"
        @update:value="(v) => emit('patch', { is_new_nine_slice: Boolean(v) })"
      />
    </div>

    <template v-if="newSlice">
      <div class="field">
        <span class="field__label">{{ t('studioEditor.inspector.nineSliceLR') }}</span>
        <div class="field__pair">
          <NInputNumber
            size="small"
            :min="0"
            :value="Number(node.props['nine_slice_left'] ?? 0) || 0"
            @update:value="(v) => v !== null && emit('patch', { nine_slice_left: v })"
          />
          <NInputNumber
            size="small"
            :min="0"
            :value="Number(node.props['nine_slice_right'] ?? 0) || 0"
            @update:value="(v) => v !== null && emit('patch', { nine_slice_right: v })"
          />
        </div>
      </div>
      <div class="field">
        <span class="field__label">{{ t('studioEditor.inspector.nineSliceTB') }}</span>
        <div class="field__pair">
          <NInputNumber
            size="small"
            :min="0"
            :value="Number(node.props['nine_slice_top'] ?? 0) || 0"
            @update:value="(v) => v !== null && emit('patch', { nine_slice_top: v })"
          />
          <NInputNumber
            size="small"
            :min="0"
            :value="Number(node.props['nine_slice_buttom'] ?? 0) || 0"
            @update:value="(v) => v !== null && emit('patch', { nine_slice_buttom: v })"
          />
        </div>
      </div>
    </template>

    <div class="field">
      <span class="field__label">{{ t('studioEditor.inspector.clipDirection') }}</span>
      <NSelect
        size="small"
        :value="clipDir"
        :options="CLIP_DIR_OPTIONS"
        @update:value="(v) => emit('patch', { clip_direction: String(v) })"
      />
    </div>

    <div class="field">
      <span class="field__label">{{ t('studioEditor.inspector.clipRatio') }}</span>
      <NInputNumber
        size="small"
        :min="0"
        :max="1"
        :step="0.05"
        :value="clipRatio"
        @update:value="(v) => v !== null && emit('patch', { clip_ratio: v })"
      />
    </div>

    <div class="field">
      <span class="field__label">{{ t('studioEditor.inspector.rotatePivot') }}</span>
      <div class="field__pair">
        <NInputNumber
          size="small"
          :step="0.1"
          :value="pivotPair[0]"
          @update:value="(v) => v !== null && emit('patch', { rotate_pivot: [v, pivotPair[1]] })"
        />
        <NInputNumber
          size="small"
          :step="0.1"
          :value="pivotPair[1]"
          @update:value="(v) => v !== null && emit('patch', { rotate_pivot: [pivotPair[0], v] })"
        />
      </div>
    </div>

    <div class="field">
      <span class="field__label">{{ t('studioEditor.inspector.rotateAngle') }}</span>
      <NInputNumber
        size="small"
        :step="5"
        :value="rotateAngle"
        @update:value="(v) => v !== null && emit('patch', { rotate_angle: v })"
      />
    </div>

    <div class="field">
      <span class="field__label">{{ t('studioEditor.inspector.color') }}</span>
      <JsonUiColorField :value="colorHex" @commit="updateColor" />
    </div>

    <div class="field">
      <span class="field__label">{{ t('studioEditor.inspector.bilinear') }}</span>
      <NSwitch
        size="small"
        :value="bilinear"
        @update:value="(v) => emit('patch', { bilinear: Boolean(v) })"
      />
    </div>

    <div class="field">
      <span class="field__label">{{ t('studioEditor.inspector.grayscale') }}</span>
      <NSwitch
        size="small"
        :value="grayscale"
        @update:value="(v) => emit('patch', { grayscale: Boolean(v) })"
      />
    </div>
  </div>
</template>
