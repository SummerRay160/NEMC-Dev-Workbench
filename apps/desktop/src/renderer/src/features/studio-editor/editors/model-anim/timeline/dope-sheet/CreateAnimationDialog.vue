<script setup lang="ts">
/** 新建项目动画文件弹窗：选择目标资源包、输入文件名与初始片段名并实时预览 animations/*.animation.json 路径。 */
import { computed, h, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { NButton, NInput, NSelect, type SelectOption } from 'naive-ui'
import type { ProjectAssetEntry } from '../../../../../../../../shared/dto/studio-editor'
import AppDialog from '../../../../../../components/base/AppDialog.vue'
import MarqueeText from '../../../../../../components/base/MarqueeText.vue'

const props = withDefaults(
  defineProps<{
    readonly show: boolean
    readonly projectFiles: readonly ProjectAssetEntry[]
    readonly activeFilePath?: string | null
    readonly busy?: boolean
  }>(),
  { activeFilePath: null, busy: false }
)

const emit = defineEmits<{
  close: []
  create: [
    payload: {
      readonly packRoot: string
      readonly fileName: string
      readonly clipName?: string
    }
  ]
}>()

const { t } = useI18n()
const selectedPackRoot = ref<string | null>(null)
const fileName = ref('')
const clipName = ref('')

const packChoices = computed(() => {
  const map = new Map<
    string,
    { readonly packRoot: string; readonly label: string; readonly rank: number }
  >()
  for (const f of props.projectFiles) {
    if (!f.packRoot || map.has(f.packRoot)) continue
    const rank = f.packKind === 'resource' ? 0 : f.packKind === 'project' ? 1 : 2
    map.set(f.packRoot, { packRoot: f.packRoot, label: f.packName || f.packRoot, rank })
  }
  return [...map.values()].sort((a, b) => a.rank - b.rank)
})

const packOptions = computed<SelectOption[]>(() =>
  packChoices.value.map((p) => ({ label: p.label, value: p.packRoot }))
)

const normalizedFileName = computed(() => {
  const raw = fileName.value.trim().replaceAll('\\', '/').split('/').at(-1) ?? ''
  if (!raw) return 'untitled.animation.json'
  const stem = raw.replace(/\.(animation\.)?json$/i, '') || 'untitled'
  return `${stem}.animation.json`
})

const selectedPackLabel = computed(
  () => packChoices.value.find((p) => p.packRoot === selectedPackRoot.value)?.label ?? ''
)

const previewRelPath = computed(() =>
  selectedPackLabel.value
    ? `${selectedPackLabel.value}/animations/${normalizedFileName.value}`
    : `animations/${normalizedFileName.value}`
)

const canSubmit = computed(() =>
  Boolean(selectedPackRoot.value && fileName.value.trim().length > 0 && !props.busy)
)

watch(
  () => props.show,
  (visible) => {
    if (!visible) return
    fileName.value = ''
    clipName.value = ''
    const activePack = props.projectFiles.find((f) => f.filePath === props.activeFilePath)?.packRoot
    selectedPackRoot.value = activePack ?? packChoices.value[0]?.packRoot ?? null
  },
  { immediate: true }
)

function renderMarqueeLabel(option: SelectOption) {
  const text = String(option.label ?? '')
  return h(MarqueeText, { text, title: text })
}

function handleSubmit(): void {
  if (!canSubmit.value || !selectedPackRoot.value) return
  const clip = clipName.value.trim()
  emit('create', {
    packRoot: selectedPackRoot.value,
    fileName: normalizedFileName.value,
    ...(clip ? { clipName: clip } : {})
  })
}
</script>

<template>
  <AppDialog
    :show="show"
    size="sm"
    :title="t('studioEditor.modelAnim.mountedAnim.dialogTitle')"
    :mask-closable="false"
    :closable="!busy"
    @close="emit('close')"
  >
    <div class="cad-form">
      <div class="cad-field">
        <span class="cad-field__label">{{
          t('studioEditor.modelAnim.mountedAnim.packLabel')
        }}</span>
        <NSelect
          v-if="packOptions.length > 1"
          v-model:value="selectedPackRoot"
          size="small"
          :options="packOptions"
          :consistent-menu-width="false"
          :render-label="renderMarqueeLabel"
        />
        <code v-else class="cad-pack-box">{{ selectedPackLabel }}</code>
      </div>

      <div class="cad-field">
        <span class="cad-field__label">{{
          t('studioEditor.modelAnim.mountedAnim.fileNameLabel')
        }}</span>
        <NInput
          v-model:value="fileName"
          size="small"
          :placeholder="t('studioEditor.modelAnim.mountedAnim.fileNamePlaceholder')"
          @keyup.enter="handleSubmit"
        />
      </div>

      <div class="cad-field">
        <span class="cad-field__label">{{
          t('studioEditor.modelAnim.mountedAnim.clipNameLabel')
        }}</span>
        <NInput
          v-model:value="clipName"
          size="small"
          :placeholder="t('studioEditor.modelAnim.mountedAnim.clipNamePlaceholder')"
          @keyup.enter="handleSubmit"
        />
      </div>

      <code class="cad-preview">
        {{ t('studioEditor.modelAnim.mountedAnim.previewPath', { path: previewRelPath }) }}
      </code>
    </div>

    <template #action>
      <div class="cad-actions">
        <NButton size="small" :disabled="busy" @click="emit('close')">
          {{ t('studioEditor.modelAnim.controller.cancelEdit') }}
        </NButton>
        <NButton
          size="small"
          type="primary"
          :loading="busy"
          :disabled="!canSubmit"
          @click="handleSubmit"
        >
          {{ t('studioEditor.modelAnim.mountedAnim.createSubmit') }}
        </NButton>
      </div>
    </template>
  </AppDialog>
</template>

<style scoped>
.cad-form {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.cad-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.cad-field__label {
  font-size: var(--nw-fs-xs);
  color: var(--nw-text-2);
}
.cad-pack-box,
.cad-preview {
  display: block;
  padding: 6px 8px;
  border-radius: var(--nw-radius-sm);
  background: var(--nw-bg-raised);
  border: 1px solid var(--nw-border);
  font-family: var(--nw-mono);
  font-size: var(--nw-fs-xs);
  color: var(--nw-text-2);
  word-break: break-all;
  overflow-wrap: anywhere;
}
.cad-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}
</style>
