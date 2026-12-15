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
    if (field.name in values.value) {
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
    <NFormItem
      v-for="field in node.fields"
      :key="field.name"
      :label="field.label"
      :required="field.required"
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
        class="decl-form__full"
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
    <div v-if="validationError" class="decl-form__error">{{ validationError }}</div>
    <NButton type="primary" attr-type="submit" :loading="busy">
      {{ node.submitLabel || t('plugins.declarative.submit') }}
    </NButton>
  </NForm>
</template>

<style scoped>
.decl-form__full {
  width: 100%;
}

.decl-form__error {
  margin-bottom: var(--nw-sp-2);
  color: var(--nw-error);
  font-size: var(--nw-fs-xs);
}
</style>
