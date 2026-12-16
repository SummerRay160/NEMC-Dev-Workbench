<script setup lang="ts">
/** 状态机上下文装配栏：支持实体上下文一键装配、独立动作多文件挂载与短名到片段映射。 */
import { computed, h, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { NButton, NPopover, NSelect, NTag, type SelectOption } from 'naive-ui'
import { Boxes, FilePlus2, Link2, Trash2, Wand2 } from 'lucide-vue-next'
import type { AnimationClip } from '@workbench/mc-model-anim-engine'
import type { ProjectAssetEntry } from '../../../../../../../shared/dto/studio-editor'
import MarqueeText from '../../../../../components/base/MarqueeText.vue'
import type { MountedControllerAnimFile } from '../composables/rig/preview-rig-controller'

const props = withDefaults(
  defineProps<{
    readonly projectFiles: readonly ProjectAssetEntry[]
    readonly entityFilePath?: string | null
    readonly mountedAnimFiles?: readonly MountedControllerAnimFile[]
    readonly clips?: readonly AnimationClip[]
    readonly shortNames?: readonly string[]
    readonly shortNameBindings?: Readonly<Record<string, string>>
  }>(),
  {
    entityFilePath: null,
    mountedAnimFiles: () => [],
    clips: () => [],
    shortNames: () => [],
    shortNameBindings: () => ({})
  }
)

const emit = defineEmits<{
  selectEntityContext: [filePath: string | null]
  mountAnimFile: [filePath: string]
  unmountAnimFile: [filePath: string]
  setBinding: [shortName: string, clipName: string]
  autoMatch: []
}>()

const { t } = useI18n()
const L = (k: string): string => t(`studioEditor.modelAnim.controller.${k}`)
const pendingAnimPath = ref<string | null>(null)

const entityOptions = computed<SelectOption[]>(() =>
  props.projectFiles
    .filter((f) => f.assetKind === 'entity' || f.assetKind === 'attachable')
    .map((f) => ({ label: f.relativePath, value: f.filePath }))
)

const animFileOptions = computed<SelectOption[]>(() => {
  const mountedSet = new Set(props.mountedAnimFiles.map((f) => f.filePath))
  return props.projectFiles
    .filter((f) => f.assetKind === 'animation' && !mountedSet.has(f.filePath))
    .map((f) => ({ label: f.relativePath, value: f.filePath }))
})

const clipOptions = computed<SelectOption[]>(() =>
  props.clips.map((c) => ({ label: c.name, value: c.name }))
)

const mappedCount = computed(
  () => props.shortNames.filter((sn) => Boolean(props.shortNameBindings[sn])).length
)
const unmappedCount = computed(() => Math.max(0, props.shortNames.length - mappedCount.value))

function renderMarqueeLabel(option: SelectOption) {
  const text = String(option.label ?? '')
  return h(MarqueeText, { text, title: text })
}

function handlePickAnim(val: string | null): void {
  if (!val) return
  emit('mountAnimFile', val)
  pendingAnimPath.value = null
}
</script>

<template>
  <div class="ccb-bar">
    <span class="ccb-lbl" :title="L('contextTitle')">
      <Boxes :size="13" />
      <span class="ccb-lbl__txt">{{ L('contextTitle') }}</span>
    </span>

    <NSelect
      size="small"
      clearable
      filterable
      class="ccb-ent"
      :value="entityFilePath"
      :options="entityOptions"
      :consistent-menu-width="false"
      :render-label="renderMarqueeLabel"
      :placeholder="L('entityContextPlaceholder')"
      @update:value="(v) => emit('selectEntityContext', v ? String(v) : null)"
    />

    <NPopover trigger="click" placement="bottom-start" :width="360">
      <template #trigger>
        <NButton size="small" secondary class="ccb-trig">
          <template #icon><FilePlus2 :size="13" /></template>
          <span>{{ L('mountAnimLabel') }}</span>
          <NTag size="small" :bordered="false" class="ccb-badge">{{
            mountedAnimFiles.length
          }}</NTag>
        </NButton>
      </template>
      <div class="ccb-pop">
        <div class="ccb-pop__head">{{ L('mountAnimLabel') }}</div>
        <NSelect
          :value="pendingAnimPath"
          size="small"
          clearable
          filterable
          :options="animFileOptions"
          :consistent-menu-width="false"
          :render-label="renderMarqueeLabel"
          :placeholder="L('mountAnimPlaceholder')"
          @update:value="handlePickAnim"
        />
        <div v-if="mountedAnimFiles.length > 0" class="ccb-pop__list">
          <div v-for="f in mountedAnimFiles" :key="f.filePath" class="ccb-pop__row">
            <MarqueeText class="ccb-pop__path" :text="f.relativePath" />
            <NTag size="small" :bordered="false">{{ f.clips.length }}</NTag>
            <NButton
              size="small"
              quaternary
              class="ccb-pop__del"
              :aria-label="L('removeAnimBtn')"
              @click="emit('unmountAnimFile', f.filePath)"
            >
              <template #icon><Trash2 :size="12" /></template>
            </NButton>
          </div>
        </div>
        <p v-else class="ccb-pop__empty">{{ L('mountedAnimsEmpty') }}</p>
      </div>
    </NPopover>

    <NPopover trigger="click" placement="bottom-start" :width="360">
      <template #trigger>
        <NButton size="small" secondary class="ccb-trig">
          <template #icon><Link2 :size="13" /></template>
          <span>{{ L('shortNameMapTitle') }}</span>
          <NTag
            size="small"
            :bordered="false"
            :type="shortNames.length === 0 ? 'default' : unmappedCount > 0 ? 'warning' : 'success'"
            class="ccb-badge"
          >
            {{ `${mappedCount}/${shortNames.length}` }}
          </NTag>
        </NButton>
      </template>
      <div class="ccb-pop">
        <div class="ccb-pop__head-row">
          <span class="ccb-pop__head">{{ L('shortNameMapTitle') }}</span>
          <NButton
            size="small"
            secondary
            :disabled="shortNames.length === 0 || clips.length === 0"
            @click="emit('autoMatch')"
          >
            <template #icon><Wand2 :size="12" /></template>
            {{ L('autoMatchBtn') }}
          </NButton>
        </div>
        <div v-if="shortNames.length > 0" class="ccb-pop__list">
          <div v-for="sn in shortNames" :key="sn" class="ccb-map-row">
            <div class="ccb-map-row__key">
              <MarqueeText class="ccb-pop__path" :text="sn" />
              <NTag v-if="!shortNameBindings[sn]" size="small" :bordered="false" type="warning">
                {{ L('unmappedBadge') }}
              </NTag>
            </div>
            <NSelect
              size="small"
              clearable
              filterable
              class="ccb-map-row__sel"
              :value="shortNameBindings[sn] ?? null"
              :options="clipOptions"
              :consistent-menu-width="false"
              :render-label="renderMarqueeLabel"
              :placeholder="L('selectClipPlaceholder')"
              @update:value="(v) => emit('setBinding', sn, String(v ?? ''))"
            />
          </div>
        </div>
        <p v-else class="ccb-pop__empty">{{ L('noShortNames') }}</p>
      </div>
    </NPopover>
  </div>
</template>

<style scoped>
.ccb-bar {
  min-height: var(--nw-h-sm);
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px 6px;
  padding: 2px 6px;
  background: var(--nw-bg-raised);
  border: 1px solid var(--nw-border);
  border-radius: var(--nw-radius-sm);
  flex-shrink: 0;
}
.ccb-lbl {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: var(--nw-text-2);
  font-weight: 600;
  flex-shrink: 0;
}
.ccb-ent {
  flex: 1 1 112px;
  min-width: 88px;
  max-width: 156px;
}
@container timeline (max-width: 920px) {
  .ccb-lbl__txt {
    display: none;
  }
}
.ccb-trig {
  height: var(--nw-h-sm);
  flex-shrink: 0;
}
.ccb-badge {
  margin-left: 4px;
}
.ccb-pop {
  display: flex;
  flex-direction: column;
  gap: 8px;
  font-size: var(--nw-fs-xs);
}
.ccb-pop__head-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.ccb-pop__head {
  font-weight: 600;
  color: var(--nw-text);
}
.ccb-pop__list {
  max-height: 200px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.ccb-pop__row {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px 6px;
  border-radius: var(--nw-radius-sm);
  background: var(--nw-bg-raised);
  border: 1px solid var(--nw-border);
  min-width: 0;
}
.ccb-pop__path {
  flex: 1;
  min-width: 0;
  font-family: var(--nw-mono);
  color: var(--nw-text);
}
.ccb-pop__del:hover {
  color: var(--nw-error);
}
.ccb-map-row {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.ccb-map-row__key {
  flex: 1 1 120px;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 4px;
}
.ccb-map-row__sel {
  flex: 1 1 160px;
  min-width: 0;
}
.ccb-pop__empty {
  margin: 4px 0;
  color: var(--nw-text-3);
}
</style>
