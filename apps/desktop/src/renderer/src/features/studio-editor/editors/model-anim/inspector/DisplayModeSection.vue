<script setup lang="ts">
/** 9 槽位 Display Mode 控制区：槽位选择、人偶体型、槽位变换、GUI 自适应与多模型挂件。 */
import { computed, h, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { NButton, NSelect, NTab, NTabs, NTag, type SelectOption } from 'naive-ui'
import { Plus, Trash2 } from 'lucide-vue-next'
import type { SceneDocument, Vec3 } from '@workbench/mc-model-anim-engine'
import * as THREE from 'three'
import type { ProjectAssetEntry } from '../../../../../../../shared/dto/studio-editor'
import MarqueeText from '../../../../../components/base/MarqueeText.vue'
import { loadAttachmentFromFile, type AttachmentEntry } from '../composables/display-scene-builder'
import {
  computeGuiFitToFrame,
  createDefaultDisplayTransform,
  DISPLAY_SLOT_IDS,
  type MannequinVariant
} from '../display'
import type { DisplaySlotId, DisplaySlotTransform } from '../rendering/types'
import Vec3Row from './Vec3Row.vue'

const props = defineProps<{
  readonly projectId: string | null
  readonly doc: SceneDocument
  readonly activeDisplaySlot: DisplaySlotId
  readonly mannequinVariant: MannequinVariant
  readonly vanillaSkinLoaded: boolean
  readonly attachments: readonly AttachmentEntry[]
  readonly projectFiles: readonly ProjectAssetEntry[]
}>()

const emit = defineEmits<{
  'update:activeDisplaySlot': [slot: DisplaySlotId]
  'update:mannequinVariant': [variant: MannequinVariant]
  'update:displaySlotTransform': [slot: DisplaySlotId, tf: DisplaySlotTransform]
  'update:attachments': [attachments: readonly AttachmentEntry[]]
}>()

const { t } = useI18n()
const attachmentChoice = ref<string | null>(null)

const slotOptions = computed(() =>
  DISPLAY_SLOT_IDS.map((id) => ({
    label: t(`studioEditor.modelAnim.inspector.slots.${id}`),
    value: id
  }))
)

const currentSlotTransform = computed<DisplaySlotTransform>(
  () =>
    props.doc.displaySlots[props.activeDisplaySlot] ??
    createDefaultDisplayTransform(props.activeDisplaySlot)
)

const modelFiles = computed(() =>
  props.projectFiles
    .filter((f) => f.assetKind === 'model')
    .map((f) => ({ label: f.name, value: f.filePath }))
)

function renderMarqueeLabel(option: SelectOption) {
  const text = String(option.label ?? '')
  return h(MarqueeText, { text, title: text })
}

function patchSlot(patch: Partial<DisplaySlotTransform>): void {
  emit('update:displaySlotTransform', props.activeDisplaySlot, {
    ...currentSlotTransform.value,
    ...patch
  })
}

function applyGuiFit(): void {
  const box = new THREE.Box3()
  for (const node of Object.values(props.doc.nodes)) {
    if (node.kind === 'cube') {
      box.expandByPoint(new THREE.Vector3(node.from[0], node.from[1], node.from[2]))
      box.expandByPoint(new THREE.Vector3(node.to[0], node.to[1], node.to[2]))
    }
  }
  emit('update:displaySlotTransform', 'gui', computeGuiFitToFrame(box))
}

async function addSelectedAttachment(): Promise<void> {
  if (!attachmentChoice.value || !props.projectId) return
  const name = attachmentChoice.value.split(/[/\\]/).at(-1) ?? attachmentChoice.value
  const entry = await loadAttachmentFromFile(props.projectId, attachmentChoice.value, name)
  if (entry) emit('update:attachments', [...props.attachments, entry])
}
</script>

<template>
  <div class="ma-disp">
    <div class="field">
      <span class="field__label">{{ t('studioEditor.modelAnim.inspector.displaySlot') }}</span>
      <NSelect
        size="small"
        :value="activeDisplaySlot"
        :options="slotOptions"
        :consistent-menu-width="false"
        :render-label="renderMarqueeLabel"
        @update:value="(v) => emit('update:activeDisplaySlot', v as DisplaySlotId)"
      />
    </div>

    <div class="field">
      <span class="field__label">{{ t('studioEditor.modelAnim.inspector.mannequinVariant') }}</span>
      <NTabs
        type="segment"
        size="small"
        :value="mannequinVariant"
        @update:value="(v) => emit('update:mannequinVariant', v as MannequinVariant)"
      >
        <NTab name="steve">{{ t('studioEditor.modelAnim.inspector.mannequinSteve') }}</NTab>
        <NTab name="alex">{{ t('studioEditor.modelAnim.inspector.mannequinAlex') }}</NTab>
      </NTabs>
    </div>

    <NTag size="small" :bordered="false" :type="vanillaSkinLoaded ? 'success' : 'default'">
      {{
        vanillaSkinLoaded
          ? t('studioEditor.modelAnim.inspector.vanillaSkinLoaded')
          : t('studioEditor.modelAnim.inspector.vanillaSkinFallback')
      }}
    </NTag>

    <Vec3Row
      :label="t('studioEditor.modelAnim.inspector.translation')"
      :value="currentSlotTransform.translation"
      :step="0.5"
      @update:value="(v: Vec3) => patchSlot({ translation: v })"
    />
    <Vec3Row
      :label="t('studioEditor.modelAnim.inspector.rotation')"
      :value="currentSlotTransform.rotation"
      :step="5"
      @update:value="(v: Vec3) => patchSlot({ rotation: v })"
    />
    <Vec3Row
      :label="t('studioEditor.modelAnim.inspector.scale')"
      :value="currentSlotTransform.scale"
      :step="0.05"
      @update:value="(v: Vec3) => patchSlot({ scale: v })"
    />

    <template v-if="activeDisplaySlot === 'gui'">
      <div class="field">
        <span class="field__label">{{ t('studioEditor.modelAnim.inspector.guiLight') }}</span>
        <NTabs
          type="segment"
          size="small"
          :value="currentSlotTransform.guiLight === 'front' ? 'front' : 'side'"
          @update:value="(v) => patchSlot({ guiLight: v as 'front' | 'side' })"
        >
          <NTab name="front">{{ t('studioEditor.modelAnim.inspector.guiLightFront') }}</NTab>
          <NTab name="side">{{ t('studioEditor.modelAnim.inspector.guiLightSide') }}</NTab>
        </NTabs>
      </div>
      <div class="field">
        <span class="field__label" />
        <div>
          <NButton size="small" secondary @click="applyGuiFit">
            {{ t('studioEditor.modelAnim.inspector.fitToFrame') }}
          </NButton>
        </div>
      </div>
    </template>

    <div class="ma-disp__att">
      <div class="group__title">{{ t('studioEditor.modelAnim.inspector.attachments') }}</div>
      <div class="ma-disp__att-add">
        <NSelect
          v-model:value="attachmentChoice"
          size="small"
          clearable
          class="ma-disp__att-sel"
          :consistent-menu-width="false"
          :render-label="renderMarqueeLabel"
          :options="modelFiles"
          :placeholder="t('studioEditor.modelAnim.inspector.addAttachment')"
        />
        <NButton
          size="small"
          secondary
          class="ma-disp__icon-btn"
          :disabled="!attachmentChoice"
          :aria-label="t('studioEditor.modelAnim.inspector.addAttachment')"
          @click="addSelectedAttachment"
        >
          <template #icon><Plus :size="13" /></template>
        </NButton>
      </div>
      <div v-for="att in attachments" :key="att.id" class="ma-disp__att-row">
        <MarqueeText class="ma-disp__att-name" :text="att.name" />
        <NButton
          size="small"
          quaternary
          class="ma-disp__icon-btn ma-disp__del-btn"
          :aria-label="t('studioEditor.modelAnim.inspector.removeAttachment')"
          @click="
            emit(
              'update:attachments',
              attachments.filter((a) => a.id !== att.id)
            )
          "
        >
          <template #icon><Trash2 :size="12" /></template>
        </NButton>
      </div>
    </div>
  </div>
</template>

<style scoped>
.ma-disp {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.ma-disp__att {
  border-top: 1px solid var(--nw-border);
  padding-top: 10px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.ma-disp__att-add {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.ma-disp__att-sel {
  flex: 1;
  min-width: 0;
}
.ma-disp__att-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  min-width: 0;
  padding: 4px 6px;
  border-radius: var(--nw-radius-sm);
  background: var(--nw-bg-raised);
  border: 1px solid var(--nw-border);
}
.ma-disp__att-name {
  flex: 1;
  min-width: 0;
  font-size: var(--nw-fs-xs);
  font-family: var(--nw-mono);
  color: var(--nw-text);
}
.ma-disp__icon-btn {
  width: 28px;
  height: 28px;
  padding: 0;
  flex-shrink: 0;
}
.ma-disp__del-btn:hover {
  color: var(--nw-error);
}
</style>
