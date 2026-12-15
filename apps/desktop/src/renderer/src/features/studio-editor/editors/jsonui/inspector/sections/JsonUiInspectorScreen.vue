<script setup lang="ts">
/** 属性编辑器画布专有区：按 ScreenDataMeta 仅呈现画布名、基类画布继承开关与 4 项画布布尔属性。 */
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { NInput, NSwitch, NTooltip } from 'naive-ui'
import type { JsonUiEditableNode } from '../../../../../../../../shared/dto/studio-editor'

const props = defineProps<{ readonly node: JsonUiEditableNode }>()
const emit = defineEmits<{
  patch: [value: Record<string, unknown>]
  rename: [nextName: string]
  setBaseScreen: [inherit: boolean]
}>()

const { t } = useI18n()
const draftName = ref('')
const draftContent = ref('')

watch(
  () => [props.node.path, props.node.name, props.node.props['$screen_content']],
  () => {
    draftName.value = props.node.name
    draftContent.value = String(props.node.props['$screen_content'] ?? '')
  },
  { immediate: true }
)

const inheritsBaseScreen = computed(() => {
  if (props.node.inheritsBaseScreen) return true
  const ext = props.node.extendsRef.trim().toLowerCase()
  return ext === 'base_screen' || ext.endsWith('.base_screen')
})

const indirectBaseRef = computed(() => {
  const ext = props.node.extendsRef.trim()
  if (!ext || !inheritsBaseScreen.value) return ''
  const lower = ext.toLowerCase()
  return lower === 'base_screen' || lower.endsWith('.base_screen') ? '' : ext
})

const flags = [
  { key: 'always_accepts_input', label: 'studioEditor.inspector.alwaysAcceptsInput', def: false },
  { key: 'render_game_behind', label: 'studioEditor.inspector.renderGameBehind', def: true },
  { key: 'force_render_below', label: 'studioEditor.inspector.forceRenderBelow', def: false },
  {
    key: 'render_only_when_topmost',
    label: 'studioEditor.inspector.renderOnlyWhenTopmost',
    def: true
  }
] as const

function flagVal(key: string, def: boolean): boolean {
  const raw = props.node.props[key]
  return typeof raw === 'boolean' ? raw : def
}

function commitName(): void {
  const next = draftName.value.trim()
  if (next && next !== props.node.name) emit('rename', next)
}

function commitContent(): void {
  const next = draftContent.value.trim()
  if (next !== String(props.node.props['$screen_content'] ?? '')) {
    emit('patch', { $screen_content: next })
  }
}
</script>

<template>
  <div class="group">
    <div class="group__title">{{ t('studioEditor.inspector.screen') }}</div>

    <div class="field">
      <span class="field__label">{{ t('studioEditor.inspector.name') }}</span>
      <NInput v-model:value="draftName" size="small" @blur="commitName" @keyup.enter="commitName" />
    </div>

    <div class="field">
      <NTooltip>
        <template #trigger>
          <span class="field__label">{{ t('studioEditor.inspector.inheritBaseScreen') }}</span>
        </template>
        {{ t('studioEditor.inspector.inheritBaseScreenTip') }}
      </NTooltip>
      <div class="base-toggle">
        <NSwitch
          size="small"
          :value="inheritsBaseScreen"
          @update:value="(v) => emit('setBaseScreen', Boolean(v))"
        />
        <NTooltip v-if="indirectBaseRef" placement="top">
          <template #trigger>
            <span class="base-toggle__via">
              {{ t('studioEditor.inspector.inheritBaseScreenVia', { ref: indirectBaseRef }) }}
            </span>
          </template>
          {{ indirectBaseRef }}
        </NTooltip>
      </div>
    </div>

    <div v-if="inheritsBaseScreen" class="field">
      <span class="field__label">{{ t('studioEditor.inspector.screenContent') }}</span>
      <NInput
        v-model:value="draftContent"
        size="small"
        @blur="commitContent"
        @keyup.enter="commitContent"
      />
    </div>

    <div v-for="item in flags" :key="item.key" class="field">
      <span class="field__label">{{ t(item.label) }}</span>
      <NSwitch
        size="small"
        :value="flagVal(item.key, item.def)"
        @update:value="(v) => emit('patch', { [item.key]: Boolean(v) })"
      />
    </div>
  </div>
</template>

<style scoped>
.base-toggle {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.base-toggle__via {
  font-family: var(--nw-mono);
  font-size: var(--nw-fs-xs);
  color: var(--nw-text-3);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
