<script setup lang="ts">
/** 骨骼/定位点附着模型编辑区：支持项目/外部只读挂件增删、目标骨骼切换与偏移/旋转/缩放微调。 */
import { computed, h, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { NButton, NSelect, NTag, NTooltip, type SelectOption } from 'naive-ui'
import { AlertTriangle, Eye, EyeOff, FolderOpen, Plus, Trash2 } from 'lucide-vue-next'
import type { Vec3 } from '@workbench/mc-model-anim-engine'
import type { ProjectAssetEntry } from '../../../../../../../shared/dto/studio-editor'
import MarqueeText from '../../../../../components/base/MarqueeText.vue'
import type { AttachmentEntry } from '../composables/display-scene-builder'
import Vec3Row from '../inspector/Vec3Row.vue'
import type { Vec3Tuple } from '../rendering/types'

const props = withDefaults(
  defineProps<{
    readonly attachments: readonly AttachmentEntry[]
    readonly availableBones: readonly string[]
    readonly projectFiles: readonly ProjectAssetEntry[]
    readonly loading?: boolean
  }>(),
  { loading: false }
)

const emit = defineEmits<{
  addProject: [filePath: string]
  addExternal: []
  updateAttachment: [
    id: string,
    patch: Partial<
      Pick<AttachmentEntry, 'targetBone' | 'offset' | 'rotationDeg' | 'scale' | 'visible'>
    >
  ]
  toggleVisible: [id: string]
  removeAttachment: [id: string]
}>()

const { t } = useI18n()
const pickedPath = ref<string | null>(null)

const modelOptions = computed<SelectOption[]>(() =>
  props.projectFiles
    .filter((f) => f.assetKind === 'model' || f.assetKind === 'bbmodel')
    .map((f) => ({ label: f.relativePath, value: f.filePath }))
)

const lowerBones = computed(() => new Set(props.availableBones.map((b) => b.toLowerCase())))

function bonePresetSuffix(boneName: string): string {
  const lower = boneName.toLowerCase()
  if (lower === 'rightitem') return t('studioEditor.modelAnim.attachments.bonePresetRight')
  if (lower === 'leftitem') return t('studioEditor.modelAnim.attachments.bonePresetLeft')
  if (lower === 'head') return t('studioEditor.modelAnim.attachments.bonePresetHead')
  return boneName
}

function boneOptionsFor(currentBone: string): SelectOption[] {
  const seen = new Set<string>()
  const opts: SelectOption[] = []
  for (const bone of props.availableBones) {
    seen.add(bone)
    opts.push({ label: bonePresetSuffix(bone), value: bone })
  }
  if (currentBone && !seen.has(currentBone)) {
    opts.unshift({ label: currentBone, value: currentBone })
  }
  return opts
}

function isBoneMissing(boneName: string): boolean {
  if (!boneName || props.availableBones.length === 0) return false
  return !lowerBones.value.has(boneName.toLowerCase())
}

function renderMarqueeLabel(option: SelectOption) {
  const text = String(option.label ?? '')
  return h(MarqueeText, { text, title: text })
}

function handleAddProject(): void {
  if (!pickedPath.value) return
  emit('addProject', pickedPath.value)
  pickedPath.value = null
}

function toTuple(v: Vec3): Vec3Tuple {
  return [v[0], v[1], v[2]]
}
</script>

<template>
  <div class="rig-att">
    <div class="rig-att__add">
      <NSelect
        v-model:value="pickedPath"
        size="small"
        clearable
        filterable
        class="rig-att__sel"
        :consistent-menu-width="false"
        :render-label="renderMarqueeLabel"
        :options="modelOptions"
        :placeholder="t('studioEditor.modelAnim.attachments.selectPlaceholder')"
      />
      <NTooltip>
        <template #trigger>
          <NButton
            size="small"
            secondary
            class="rig-att__icon-btn"
            :disabled="!pickedPath || loading"
            :aria-label="t('studioEditor.modelAnim.attachments.addProject')"
            @click="handleAddProject"
          >
            <template #icon><Plus :size="13" /></template>
          </NButton>
        </template>
        {{ t('studioEditor.modelAnim.attachments.addProject') }}
      </NTooltip>
    </div>

    <NButton
      size="small"
      secondary
      class="rig-att__ext-btn"
      :loading="loading"
      @click="emit('addExternal')"
    >
      <template #icon><FolderOpen :size="13" /></template>
      {{ t('studioEditor.modelAnim.attachments.addExternal') }}
    </NButton>

    <div v-if="attachments.length > 0" class="rig-att__list">
      <div v-for="att in attachments" :key="att.id" class="rig-att__card">
        <div class="rig-att__card-head">
          <MarqueeText class="rig-att__name" :text="att.name" />
          <NTag
            v-if="att.sourceKind === 'external'"
            size="tiny"
            :bordered="false"
            type="info"
            class="rig-att__tag"
          >
            {{ t('studioEditor.modelAnim.attachments.readonlyExternalBadge') }}
          </NTag>
          <NButton
            size="tiny"
            quaternary
            class="rig-att__mini"
            :aria-label="t('studioEditor.modelAnim.attachments.toggleVisible')"
            @click="emit('toggleVisible', att.id)"
          >
            <template #icon>
              <Eye v-if="att.visible" :size="13" />
              <EyeOff v-else :size="13" />
            </template>
          </NButton>
          <NButton
            size="tiny"
            quaternary
            class="rig-att__mini rig-att__del"
            :aria-label="t('studioEditor.modelAnim.attachments.remove')"
            @click="emit('removeAttachment', att.id)"
          >
            <template #icon><Trash2 :size="13" /></template>
          </NButton>
        </div>

        <div class="field">
          <span class="field__label">{{ t('studioEditor.modelAnim.attachments.targetBone') }}</span>
          <NSelect
            size="small"
            filterable
            :value="att.targetBone"
            :options="boneOptionsFor(att.targetBone)"
            :consistent-menu-width="false"
            :render-label="renderMarqueeLabel"
            @update:value="(v) => emit('updateAttachment', att.id, { targetBone: String(v) })"
          />
        </div>

        <div v-if="isBoneMissing(att.targetBone)" class="rig-att__warn">
          <AlertTriangle :size="12" class="rig-att__warn-ico" />
          <MarqueeText
            class="rig-att__warn-txt"
            :text="
              t('studioEditor.modelAnim.attachments.boneMissingHint', { bone: att.targetBone })
            "
          />
        </div>

        <Vec3Row
          :label="t('studioEditor.modelAnim.attachments.offset')"
          :value="att.offset"
          :step="0.5"
          @update:value="(v) => emit('updateAttachment', att.id, { offset: toTuple(v) })"
        />
        <Vec3Row
          :label="t('studioEditor.modelAnim.attachments.rotation')"
          :value="att.rotationDeg"
          :step="5"
          @update:value="(v) => emit('updateAttachment', att.id, { rotationDeg: toTuple(v) })"
        />
        <Vec3Row
          :label="t('studioEditor.modelAnim.attachments.scale')"
          :value="att.scale"
          :step="0.05"
          @update:value="(v) => emit('updateAttachment', att.id, { scale: toTuple(v) })"
        />
      </div>
    </div>

    <p v-else class="rig-att__empty">{{ t('studioEditor.modelAnim.attachments.empty') }}</p>
  </div>
</template>

<style scoped>
.rig-att {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.rig-att__add {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.rig-att__sel {
  flex: 1;
  min-width: 0;
}
.rig-att__icon-btn {
  width: 28px;
  height: 28px;
  padding: 0;
  flex-shrink: 0;
}
.rig-att__ext-btn {
  width: 100%;
}
.rig-att__list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.rig-att__card {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px;
  border-radius: var(--nw-radius-sm);
  background: var(--nw-bg-raised);
  border: 1px solid var(--nw-border);
}
.rig-att__card-head {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.rig-att__name {
  flex: 1;
  min-width: 0;
  font-family: var(--nw-mono);
  font-size: var(--nw-fs-xs);
  color: var(--nw-text);
}
.rig-att__tag,
.rig-att__mini {
  flex-shrink: 0;
}
.rig-att__del:hover {
  color: var(--nw-error);
}
.rig-att__warn {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px 6px;
  border-radius: var(--nw-radius-sm);
  background: var(--nw-warning-soft);
  border: 1px solid var(--nw-warning);
  color: var(--nw-text);
  font-size: var(--nw-fs-xs);
  min-width: 0;
}
.rig-att__warn-ico {
  color: var(--nw-warning);
  flex-shrink: 0;
}
.rig-att__warn-txt {
  flex: 1;
  min-width: 0;
}
.rig-att__empty {
  margin: 4px 0 0;
  font-size: var(--nw-fs-xs);
  color: var(--nw-text-3);
  line-height: 1.45;
}
</style>
