<script setup lang="ts">
/** 属性检查器容器控件区：覆盖 stack_panel、grid 与 scroll_view 的布局参数。 */
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { NInput, NInputNumber, NSelect, NSwitch } from 'naive-ui'
import type { JsonUiEditableNode } from '../../../../../../../../shared/dto/studio-editor'
import { numPairOfProp, ORIENTATION_OPTIONS, RESCALING_OPTIONS } from '../inspector-fields'

const props = defineProps<{ readonly node: JsonUiEditableNode }>()
const emit = defineEmits<{ patch: [value: Record<string, unknown>] }>()

const { t } = useI18n()
const draftTemplate = ref('')
const draftCollection = ref('')

watch(
  () => [
    props.node.path,
    props.node.props['grid_item_template'],
    props.node.props['collection_name']
  ],
  () => {
    draftTemplate.value = String(props.node.props['grid_item_template'] ?? '')
    draftCollection.value = String(props.node.props['collection_name'] ?? '')
  },
  { immediate: true }
)

const isContainer = computed(() => ['stack_panel', 'grid', 'scroll_view'].includes(props.node.type))
const gridDims = computed(() => numPairOfProp(props.node.props, 'grid_dimensions', [1, 1]))
</script>

<template>
  <div v-if="isContainer" class="group">
    <div class="group__title">{{ t('studioEditor.inspector.container') }}</div>

    <template v-if="node.type === 'stack_panel'">
      <div class="field">
        <span class="field__label">{{ t('studioEditor.inspector.orientation') }}</span>
        <NSelect
          size="small"
          :value="String(node.props['orientation'] ?? 'vertical')"
          :options="ORIENTATION_OPTIONS"
          @update:value="(v) => emit('patch', { orientation: String(v) })"
        />
      </div>
      <div class="field">
        <span class="field__label">{{ t('studioEditor.inspector.usePriority') }}</span>
        <NSwitch
          size="small"
          :value="Boolean(node.props['use_priority'])"
          @update:value="(v) => emit('patch', { use_priority: Boolean(v) })"
        />
      </div>
    </template>

    <template v-if="node.type === 'grid'">
      <div class="field">
        <span class="field__label">{{ t('studioEditor.inspector.dims') }}</span>
        <div class="field__pair">
          <NInputNumber
            size="small"
            :min="1"
            :value="gridDims[0]"
            @update:value="
              (v) => v !== null && emit('patch', { grid_dimensions: [v, gridDims[1]] })
            "
          />
          <NInputNumber
            size="small"
            :min="1"
            :value="gridDims[1]"
            @update:value="
              (v) => v !== null && emit('patch', { grid_dimensions: [gridDims[0], v] })
            "
          />
        </div>
      </div>
      <div class="field">
        <span class="field__label">{{ t('studioEditor.inspector.template') }}</span>
        <NInput
          v-model:value="draftTemplate"
          size="small"
          @blur="emit('patch', { grid_item_template: draftTemplate })"
          @keyup.enter="emit('patch', { grid_item_template: draftTemplate })"
        />
      </div>
      <div class="field">
        <span class="field__label">{{ t('studioEditor.inspector.collection') }}</span>
        <NInput
          v-model:value="draftCollection"
          size="small"
          @blur="emit('patch', { collection_name: draftCollection })"
          @keyup.enter="emit('patch', { collection_name: draftCollection })"
        />
      </div>
      <div class="field">
        <span class="field__label">{{ t('studioEditor.inspector.gridRescaling') }}</span>
        <NSelect
          size="small"
          :value="String(node.props['grid_rescaling_type'] ?? 'none')"
          :options="RESCALING_OPTIONS"
          @update:value="(v) => emit('patch', { grid_rescaling_type: String(v) })"
        />
      </div>
      <div class="field">
        <span class="field__label">{{ t('studioEditor.inspector.maxGridItems') }}</span>
        <NInputNumber
          size="small"
          :min="0"
          :value="Number(node.props['maximum_grid_items'] ?? 0) || 0"
          @update:value="(v) => v !== null && emit('patch', { maximum_grid_items: v })"
        />
      </div>
    </template>

    <template v-if="node.type === 'scroll_view'">
      <div class="field">
        <span class="field__label">{{ t('studioEditor.inspector.scrollSpeed') }}</span>
        <NInputNumber
          size="small"
          :min="1"
          :value="Number(node.props['scroll_speed'] ?? 15) || 15"
          @update:value="(v) => v !== null && emit('patch', { scroll_speed: v })"
        />
      </div>
      <div class="field">
        <span class="field__label">{{ t('studioEditor.inspector.scrollbarTouch') }}</span>
        <NSwitch
          size="small"
          :value="Boolean(node.props['scrollbar_touch_button'])"
          @update:value="(v) => emit('patch', { scrollbar_touch_button: Boolean(v) })"
        />
      </div>
      <div class="field">
        <span class="field__label">{{ t('studioEditor.inspector.alwaysScroll') }}</span>
        <NSwitch
          size="small"
          :value="Boolean(node.props['always_handle_scrolling'])"
          @update:value="(v) => emit('patch', { always_handle_scrolling: Boolean(v) })"
        />
      </div>
    </template>
  </div>
</template>
