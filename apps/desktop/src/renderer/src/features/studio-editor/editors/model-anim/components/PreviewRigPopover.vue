<script setup lang="ts">
/** 预览模型载体切换浮层：展示载体来源、内置人偶兜底、外部只读导入、骨骼匹配诊断与排序候选列表。 */
import { computed, h, nextTick, ref, type Component } from 'vue'
import { useI18n } from 'vue-i18n'
import { NButton, NInput, NPopover, NTag } from 'naive-ui'
import * as Lucide from 'lucide-vue-next'
import MarqueeText from '../../../../../components/base/MarqueeText.vue'
import { collapseTransition } from '../../../../../lib/collapse-transition'
import type { UsePreviewRigReturn } from '../composables/use-preview-rig'
import {
  buildPreviewRigCandidateItems,
  buildPreviewRigDiagView,
  resolvePreviewRigSourceMeta
} from './preview-rig-view'

const props = withDefaults(
  defineProps<{
    readonly show?: boolean
    readonly previewRig: UsePreviewRigReturn
    readonly hasActiveClip: boolean
  }>(),
  { show: undefined }
)
const emit = defineEmits<{ 'update:show': [value: boolean] }>()

const { t } = useI18n()
const L = (k: string, p?: Record<string, unknown>): string =>
  t(`studioEditor.modelAnim.previewRig.${k}`, p ?? {})

const localShow = ref(false)
const searchQuery = ref('')
const diagExpanded = ref(false)
const searchInputRef = ref<InstanceType<typeof NInput> | null>(null)
const tinyTag = { size: 'tiny', bordered: false } as const
const smallTag = { size: 'small', bordered: false } as const
const smBtn = { size: 'small', secondary: true } as const
const miniBtn = { size: 'tiny', quaternary: true } as const
const popBind = { trigger: 'click', placement: 'bottom-start', width: 360 } as const
const icoFn =
  (Icon: Component, size = 13) =>
  () =>
    h(Icon, { size })

const effectiveShow = computed(() => (props.show !== undefined ? props.show : localShow.value))
const rigSource = computed(() => props.previewRig.rigSource.value)
const sourceMeta = computed(() => resolvePreviewRigSourceMeta(props.previewRig, L))

const builtinBtns = computed(() =>
  (['steve', 'alex'] as const).map((v) => ({
    v,
    label: L(v === 'alex' ? 'builtinAlex' : 'builtinSteve'),
    type: (rigSource.value.kind === 'builtin' && rigSource.value.variant === v
      ? 'primary'
      : 'default') as 'primary' | 'default'
  }))
)

const diagView = computed(() => buildPreviewRigDiagView(props.previewRig, props.hasActiveClip, L))

const candidateItems = computed(() =>
  buildPreviewRigCandidateItems(
    {
      candidates: props.previewRig.rankedCandidates.value,
      activePath: rigSource.value.kind === 'project' ? rigSource.value.filePath : '',
      query: searchQuery.value
    },
    L
  )
)

function handleShowUpdate(val: boolean): void {
  localShow.value = val
  emit('update:show', val)
  if (val) void props.previewRig.refreshCandidates()
}

function handleSelectProject(filePath: string): void {
  void props.previewRig.selectProjectRig(filePath)
  handleShowUpdate(false)
}

defineExpose({ focusSearch: () => void nextTick(() => searchInputRef.value?.focus()) })
</script>

<template>
  <NPopover v-bind="popBind" :show="effectiveShow" @update:show="handleShowUpdate">
    <template #trigger>
      <NButton
        v-bind="smBtn"
        class="pr-trig"
        :loading="previewRig.loadingRig.value"
        :title="L('buttonTip')"
      >
        <component :is="sourceMeta.icon" :size="13" class="pr-ico" />
        <MarqueeText class="pr-grow" :text="sourceMeta.label" />
        <NTag
          v-if="diagView.badge"
          v-bind="tinyTag"
          :type="diagView.kind === 'active' ? diagView.tagType : 'default'"
          class="pr-ico"
        >
          {{ diagView.badge }}
        </NTag>
        <Lucide.ChevronDown :size="12" class="pr-ico" style="opacity: 0.75" />
      </NButton>
    </template>

    <div class="pr-pop">
      <div class="pr-sec">
        <div class="pr-row">
          <NTag v-bind="smallTag" :type="rigSource.kind === 'external' ? 'info' : 'default'">{{
            sourceMeta.badge
          }}</NTag>
          <MarqueeText class="pr-grow pr-mono" :text="sourceMeta.label" />
          <NButton
            v-if="rigSource.kind !== 'none'"
            v-bind="miniBtn"
            :render-icon="icoFn(Lucide.X, 12)"
            :aria-label="L('clearRig')"
            @click="previewRig.clearPreviewRig()"
          />
        </div>
        <span v-if="diagView.kind === 'muted'" class="pr-muted">{{ diagView.text }}</span>
        <template v-else>
          <div class="pr-row" style="flex-wrap: wrap">
            <NTag v-bind="smallTag" :type="diagView.tagType">{{ diagView.summary }}</NTag>
            <span v-if="diagView.rows.length === 0" style="color: var(--nw-success)">{{
              L('diagAllMatched')
            }}</span>
            <NButton
              v-else
              v-bind="miniBtn"
              style="margin-left: auto"
              @click="diagExpanded = !diagExpanded"
            >
              <Lucide.ChevronRight
                :size="12"
                class="pr-ico pr-chev"
                :class="{ 'is-open': diagExpanded }"
              />
              <span>{{ L('diagDetailsBtn', { n: diagView.rows.length }) }}</span>
            </NButton>
          </div>
          <Transition name="nw-collapse" v-bind="collapseTransition">
            <div v-if="diagExpanded && diagView.rows.length > 0" class="pr-diag__collapse">
              <div class="pr-diag__list">
                <div v-for="tr in diagView.rows" :key="tr.bone" class="pr-row">
                  <MarqueeText class="pr-grow pr-mono" :text="tr.bone" />
                  <NTag v-bind="tinyTag" :type="tr.type">{{ tr.text }}</NTag>
                </div>
              </div>
            </div>
          </Transition>
        </template>
      </div>

      <div class="pr-sec">
        <div class="pr-row">
          <span class="pr-muted" style="font-weight: 600; margin-right: auto">{{
            L('builtinSection')
          }}</span>
          <NTag
            v-if="rigSource.kind === 'builtin'"
            v-bind="tinyTag"
            :type="rigSource.usedVanillaGeo ? 'success' : 'default'"
          >
            {{ L(rigSource.usedVanillaGeo ? 'vanillaReady' : 'proceduralFallback') }}
          </NTag>
        </div>
        <div class="pr-row">
          <NButton
            v-for="b in builtinBtns"
            :key="b.v"
            v-bind="smBtn"
            class="pr-grow"
            :type="b.type"
            :loading="previewRig.loadingRig.value"
            :render-icon="icoFn(Lucide.User)"
            @click="void previewRig.selectBuiltinPlayer(b.v)"
          >
            {{ b.label }}
          </NButton>
        </div>
        <NButton
          v-bind="smBtn"
          :loading="previewRig.loadingRig.value"
          :render-icon="icoFn(Lucide.FolderOpen)"
          @click="void previewRig.pickExternalPreviewModel()"
        >
          {{ L('externalImport') }}
        </NButton>
      </div>

      <div class="pr-sec">
        <div class="pr-row">
          <span class="pr-muted" style="font-weight: 600; margin-right: auto">{{
            L('projectSection', { n: candidateItems.length })
          }}</span>
          <NButton
            v-bind="miniBtn"
            :loading="previewRig.loadingCandidates.value"
            :render-icon="icoFn(Lucide.RefreshCw, 12)"
            :aria-label="L('buttonLabel')"
            @click="void previewRig.refreshCandidates()"
          />
        </div>
        <NInput
          ref="searchInputRef"
          v-model:value="searchQuery"
          size="small"
          clearable
          :placeholder="L('searchPlaceholder')"
        >
          <template #prefix><Lucide.Search :size="13" /></template>
        </NInput>
        <div v-if="candidateItems.length > 0" class="pr-cands">
          <button
            v-for="item in candidateItems"
            :key="item.filePath"
            type="button"
            class="pr-cand"
            :class="{ 'is-active': item.active }"
            @click="handleSelectProject(item.filePath)"
          >
            <div class="pr-row">
              <MarqueeText class="pr-grow pr-cand__name" :text="item.name" />
              <NTag v-for="(tg, idx) in item.tags" :key="idx" v-bind="tinyTag" :type="tg.type">{{
                tg.text
              }}</NTag>
            </div>
            <div class="pr-row">
              <MarqueeText class="pr-grow pr-mono pr-muted" :text="item.relativePath" />
              <NTag v-bind="tinyTag">{{ item.kindLabel }}</NTag>
            </div>
          </button>
        </div>
        <p v-else class="pr-muted pr-empty">{{ L('emptyCandidates') }}</p>
      </div>
    </div>
  </NPopover>
</template>

<style scoped>
.pr-trig {
  height: var(--nw-h-sm);
  min-width: 0;
  max-width: 168px;
  overflow: hidden;
  flex-shrink: 0;
  font-size: var(--nw-fs-xs);
}
.pr-trig :deep(.n-button__content) {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
  max-width: 100%;
}
.pr-ico {
  flex-shrink: 0;
}
.pr-chev {
  transition: transform var(--nw-dur-fast) var(--nw-ease-out);
}
.pr-chev.is-open {
  transform: rotate(90deg);
}
@media (max-width: 1120px) {
  .pr-trig {
    max-width: 128px;
  }
}
.pr-pop,
.pr-sec,
.pr-diag__list,
.pr-cands,
.pr-cand {
  display: flex;
  flex-direction: column;
}
.pr-pop {
  max-height: min(480px, 70vh);
  overflow-y: auto;
  gap: 10px;
  font-size: var(--nw-fs-xs);
}
.pr-sec {
  gap: 6px;
}
.pr-sec + .pr-sec {
  padding-top: 8px;
  border-top: 1px solid var(--nw-border);
}
.pr-row {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.pr-grow {
  flex: 1;
  min-width: 0;
}
.pr-mono {
  font-family: var(--nw-mono);
  color: var(--nw-text);
}
.pr-muted {
  color: var(--nw-text-3);
}
.pr-diag__list,
.pr-cands {
  overflow-y: auto;
  gap: 4px;
}
.pr-diag__list {
  max-height: 168px;
  padding: 6px;
  border-radius: var(--nw-radius-sm);
  background: var(--nw-bg-base);
  border: 1px solid var(--nw-border);
}
.pr-cands {
  max-height: 220px;
}
.pr-cand {
  gap: 2px;
  padding: 6px 8px;
  border-radius: var(--nw-radius-sm);
  background: var(--nw-bg-raised);
  border: 1px solid var(--nw-border);
  text-align: left;
  cursor: pointer;
  color: var(--nw-text-2);
}
.pr-cand__name {
  font-weight: 500;
  color: var(--nw-text);
}
.pr-empty {
  margin: 8px 0;
  text-align: center;
}
.pr-cand:hover {
  color: var(--nw-text);
  border-color: var(--nw-border-strong);
}
.pr-cand.is-active {
  border-color: var(--nw-primary);
  background: var(--nw-primary-soft);
  color: var(--nw-text);
}
</style>
