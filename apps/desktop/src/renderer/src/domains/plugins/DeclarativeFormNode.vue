<script setup lang="ts">
/** Declarative UI 表单节点：校验必填字段并在提交时通过宿主 RPC 触发动作。 */
import { ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import {
  NButton,
  NForm,
  NFormItem,
  NInput,
  NInputNumber,
  NSelect,
  NSwitch,
  type SelectOption
} from 'naive-ui'
import type {
  DeclarativeFormField,
  DeclarativeFormNode,
  DeclarativeFormOption
} from '@workbench/plugin-contract'

const props = defineProps<{
  node: DeclarativeFormNode
  busy?: boolean
}>()

const emit = defineEmits<{
  action: [action: string, payload: Record<string, unknown>]
}>()

const { t } = useI18n()
const values = ref<Record<string, string | number | boolean | null>>({})
const validationError = ref<string | null>(null)

function seedValues(fields: readonly DeclarativeFormField[]): void {
  const next: Record<string, string | number | boolean | null> = {}
  for (const field of fields) {
    if (Object.hasOwn(values.value, field.name)) {
      next[field.name] = values.value[field.name] ?? null
    } else if (field.defaultValue !== undefined) {
      next[field.name] = field.defaultValue
    } else if (field.kind === 'switch') {
      next[field.name] = false
    } else {
      next[field.name] = null
    }
  }
  values.value = next
}

watch(
  () => props.node.fields,
  (fields) => seedValues(fields),
  { immediate: true }
)

function setValue(name: string, val: string | number | boolean | null): void {
  values.value = { ...values.value, [name]: val }
  validationError.value = null
}

function selectOptions(options?: readonly DeclarativeFormOption[]): SelectOption[] {
  return (options ?? []).map((opt) => ({ label: opt.label, value: opt.value }))
}

function submit(): void {
  for (const field of props.node.fields) {
    if (!field.required) continue
    const val = values.value[field.name]
    const empty = val === null || val === undefined || (typeof val === 'string' && !val.trim())
    if (empty) {
      validationError.value = t('plugins.declarative.fieldRequired', { label: field.label })
      return
    }
  }
  validationError.value = null
  emit('action', props.node.action, { ...values.value })
}
</script>

<template>
  <NForm class="decl-form" label-placement="top" @submit.prevent="submit">
    <div class="decl-form__grid">
      <NFormItem
        v-for="field in node.fields"
        :key="field.name"
        :label="field.label"
        :required="field.required"
        class="decl-form__item"
        :class="`is-${field.kind}`"
      >
        <NInput
          v-if="field.kind === 'text'"
          :value="typeof values[field.name] === 'string' ? (values[field.name] as string) : ''"
          :placeholder="field.placeholder"
          @update:value="(v) => setValue(field.name, v)"
        />
        <NInputNumber
          v-else-if="field.kind === 'number'"
          :value="typeof values[field.name] === 'number' ? (values[field.name] as number) : null"
          :min="field.min"
          :max="field.max"
          :placeholder="field.placeholder"
          class="decl-form__num"
          @update:value="(v) => setValue(field.name, v)"
        />
        <NSelect
          v-else-if="field.kind === 'select'"
          :value="
            typeof values[field.name] === 'string' || typeof values[field.name] === 'number'
              ? (values[field.name] as string | number)
              : null
          "
          :options="selectOptions(field.options)"
          :placeholder="field.placeholder"
          @update:value="(v) => setValue(field.name, v)"
        />
        <NSwitch
          v-else-if="field.kind === 'switch'"
          :value="Boolean(values[field.name])"
          @update:value="(v) => setValue(field.name, v)"
        />
      </NFormItem>
    </div>
    <div v-if="validationError" class="decl-form__error">{{ validationError }}</div>
    <div class="decl-form__actions">
      <NButton type="primary" attr-type="submit" :loading="busy">
        {{ node.submitLabel || t('plugins.declarative.submit') }}
      </NButton>
    </div>
  </NForm>
</template>

<style scoped>
.decl-form__grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--nw-sp-1) var(--nw-sp-4);
}

.decl-form__item {
  min-width: 0;
}

.decl-form__item.is-switch {
  grid-column: 1 / -1;
}

.decl-form__num {
  width: 100%;
  max-width: 220px;
}

.decl-form__error {
  margin-bottom: var(--nw-sp-2);
  color: var(--nw-error);
  font-size: var(--nw-fs-xs);
}

.decl-form__actions {
  display: flex;
  align-items: center;
  gap: var(--nw-sp-2);
  padding-top: var(--nw-sp-1);
}

@media (max-width: 720px) {
  .decl-form__grid {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
