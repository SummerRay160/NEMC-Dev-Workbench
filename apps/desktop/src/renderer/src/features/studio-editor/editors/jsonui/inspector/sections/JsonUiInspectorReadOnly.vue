<script setup lang="ts">
/** 继承只读控件的属性检查器视图：提供双作用域「跳转到源控件」与「就地穿透编辑」下拉按钮及只读属性概览。 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { NButton, NDropdown, type DropdownOption } from 'naive-ui'
import { ChevronDown, ExternalLink, Pencil } from 'lucide-vue-next'
import type {
  JsonUiEditableNode,
  JsonUiSceneNode
} from '../../../../../../../../shared/dto/studio-editor'
import { resolveInheritedSourceScopes, type SourceTarget } from '../source-navigation'

const props = defineProps<{
  readonly sceneNode: JsonUiSceneNode
  readonly sceneNodes: readonly JsonUiSceneNode[]
  readonly editablePaths: ReadonlySet<string>
  readonly fallbackEditable: JsonUiEditableNode | null
}>()

const emit = defineEmits<{
  select: [path: string]
  jumpSource: [filePath: string, nodePath: string]
  unlockSource: [filePath: string, nodePath: string]
}>()

const { t } = useI18n()

const rectText = computed(() => {
  const r = props.sceneNode.rect
  return `${Math.round(r[0])}, ${Math.round(r[1])} · ${Math.round(r[2])}×${Math.round(r[3])}`
})

const sourceScopes = computed(() =>
  resolveInheritedSourceScopes(props.sceneNode, props.sceneNodes, props.editablePaths)
)

function buildScopeOption(
  key: 'parent' | 'current',
  target: SourceTarget | null,
  labelKey: string
): DropdownOption {
  if (!target) {
    return { key, label: t('studioEditor.inspector.sourceUnavailable'), disabled: true }
  }
  const suffix = target.writable ? '' : ` · ${t('studioEditor.inspector.sourceReadOnlyVanilla')}`
  return {
    key,
    label: `${t(labelKey, { target: `${target.ref} (${target.fileName})` })}${suffix}`,
    disabled: !target.writable
  }
}

const jumpOptions = computed<DropdownOption[]>(() => [
  buildScopeOption('parent', sourceScopes.value.parent, 'studioEditor.inspector.jumpParentSource'),
  buildScopeOption(
    'current',
    sourceScopes.value.current,
    'studioEditor.inspector.jumpCurrentSource'
  )
])

const inlineEditOptions = computed<DropdownOption[]>(() => [
  buildScopeOption('parent', sourceScopes.value.parent, 'studioEditor.inspector.inlineEditParent'),
  buildScopeOption(
    'current',
    sourceScopes.value.current,
    'studioEditor.inspector.inlineEditCurrent'
  )
])

function pickTarget(scope: string): SourceTarget | null {
  return scope === 'parent' ? sourceScopes.value.parent : sourceScopes.value.current
}

function onJumpSelect(key: string): void {
  const target = pickTarget(key)
  if (target?.writable) emit('jumpSource', target.filePath, target.nodePath)
}

function onInlineEditSelect(key: string): void {
  const target = pickTarget(key)
  if (target?.writable) emit('unlockSource', target.filePath, target.nodePath)
}
</script>

<template>
  <div class="ro">
    <div class="notice notice--readonly">
      <p class="notice__text">{{ t('studioEditor.inspector.inheritedNotice') }}</p>
      <div class="notice__actions">
        <NDropdown
          trigger="click"
          placement="bottom-start"
          :options="jumpOptions"
          @select="(k) => onJumpSelect(String(k))"
        >
          <NButton size="small" type="primary">
            <template #icon><ExternalLink :size="14" /></template>
            <span>{{ t('studioEditor.inspector.jumpSourceBtn') }}</span>
            <ChevronDown :size="14" class="notice__chev" />
          </NButton>
        </NDropdown>

        <NDropdown
          trigger="click"
          placement="bottom-start"
          :options="inlineEditOptions"
          @select="(k) => onInlineEditSelect(String(k))"
        >
          <NButton size="small">
            <template #icon><Pencil :size="14" /></template>
            <span>{{ t('studioEditor.inspector.inlineEditBtn') }}</span>
            <ChevronDown :size="14" class="notice__chev" />
          </NButton>
        </NDropdown>
      </div>
      <NButton
        v-if="fallbackEditable"
        size="small"
        type="warning"
        secondary
        @click="emit('select', fallbackEditable.path)"
      >
        {{ t('studioEditor.inspector.jumpToEditable', { name: fallbackEditable.name }) }}
      </NButton>
    </div>

    <div class="group">
      <div class="group__title">{{ t('studioEditor.inspector.identity') }}</div>
      <div class="field">
        <span class="field__label">{{ t('studioEditor.inspector.name') }}</span>
        <span class="field__val">{{ sceneNode.name }}</span>
      </div>
      <div v-if="sceneNode.inheritedFrom || sceneNode.sourceRef" class="field">
        <span class="field__label">{{ t('studioEditor.inspector.inheritedFrom') }}</span>
        <span class="field__val">{{ sceneNode.inheritedFrom || sceneNode.sourceRef }}</span>
      </div>
      <div v-if="sourceScopes.current" class="field">
        <span class="field__label">{{ t('studioEditor.inspector.sourceFile') }}</span>
        <span class="field__val">{{ sourceScopes.current.fileName }}</span>
      </div>
      <div class="field">
        <span class="field__label">{{ t('studioEditor.inspector.layer') }}</span>
        <span class="field__val">{{ sceneNode.layer }}</span>
      </div>
    </div>

    <div class="group">
      <div class="group__title">{{ t('studioEditor.inspector.layout') }}</div>
      <div class="field">
        <span class="field__label">{{ t('studioEditor.inspector.computedRect') }}</span>
        <span class="field__val">{{ rectText }}</span>
      </div>
      <div class="field">
        <span class="field__label">{{ t('studioEditor.inspector.anchorFrom') }}</span>
        <span class="field__val">{{ sceneNode.anchorFrom }}</span>
      </div>
      <div class="field">
        <span class="field__label">{{ t('studioEditor.inspector.anchorTo') }}</span>
        <span class="field__val">{{ sceneNode.anchorTo }}</span>
      </div>
      <div class="field">
        <span class="field__label">{{ t('studioEditor.inspector.offset') }}</span>
        <span class="field__val">
          {{ Math.round(sceneNode.offset[0]) }}, {{ Math.round(sceneNode.offset[1]) }}
        </span>
      </div>
      <div v-if="sceneNode.texture" class="field">
        <span class="field__label">{{ t('studioEditor.inspector.texture') }}</span>
        <span class="field__val">{{ sceneNode.texture }}</span>
      </div>
      <div v-if="sceneNode.text" class="field">
        <span class="field__label">{{ t('studioEditor.inspector.text') }}</span>
        <span class="field__val">{{ sceneNode.text }}</span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.ro {
  display: flex;
  flex-direction: column;
  gap: var(--nw-sp-4);
}
.notice {
  padding: 10px 12px;
  border-radius: var(--nw-radius-md);
  background: color-mix(in srgb, var(--nw-warning) 12%, var(--nw-bg-raised));
  border: 1px solid color-mix(in srgb, var(--nw-warning) 45%, var(--nw-border));
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.notice__text {
  margin: 0;
  font-size: var(--nw-fs-xs);
  color: var(--nw-warning);
  line-height: 1.5;
}
.notice__actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.notice__chev {
  margin-left: 4px;
}
.field__val {
  font-size: var(--nw-fs-sm);
  color: var(--nw-text);
  font-family: var(--nw-mono);
  word-break: break-all;
}
</style>
