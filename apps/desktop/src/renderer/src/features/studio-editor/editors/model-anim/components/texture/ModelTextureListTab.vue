<script setup lang="ts">
/** 项目贴图检索与绑定页签：支持路径搜索、基座包开关、显式绑定目标选择与关联资产折叠。 */
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { NButton, NInput, NSelect, NSwitch, NTag, useMessage } from 'naive-ui'
import { ChevronRight, Image, Link2, Search } from 'lucide-vue-next'
import type { CubeFaceDir, CubeNode, SceneDocument } from '@workbench/mc-model-anim-engine'
import type {
  AssetTextureSearchItem,
  ModelContextRelatedAsset
} from '../../../../../../../../shared/dto/studio-editor'
import MarqueeText from '../../../../../../components/base/MarqueeText.vue'
import type { TextureBindTarget } from '../../composables'
import { useTextureUvPicker } from './texture-picker-state'

const props = withDefaults(
  defineProps<{
    readonly projectId: string | null
    readonly activeFilePath?: string | null
    readonly doc: SceneDocument | null
    readonly selectedCube: CubeNode | null
    readonly selectedFaceDir: string | null
    readonly relatedAssets: readonly ModelContextRelatedAsset[]
    readonly readonly?: boolean
  }>(),
  { activeFilePath: null, readonly: false }
)

const emit = defineEmits<{
  bindTexture: [item: AssetTextureSearchItem, target?: TextureBindTarget]
  boundActive: [texId: string]
  openFile: [filePath: string]
}>()

const { t } = useI18n()
const message = useMessage()
const bindTarget = ref<'face' | 'cube' | 'unassigned'>('unassigned')
const showRelated = ref(false)

watch(
  [() => props.selectedCube, () => props.selectedFaceDir],
  ([cube, face]) => {
    if (cube && face) bindTarget.value = 'face'
    else if (cube) bindTarget.value = 'cube'
    else bindTarget.value = 'unassigned'
  },
  { immediate: true }
)

const bindTargetOptions = computed(() => [
  {
    label: t('studioEditor.modelAnim.textures.targetFace'),
    value: 'face',
    disabled: !(props.selectedCube && props.selectedFaceDir)
  },
  {
    label: t('studioEditor.modelAnim.textures.targetCube'),
    value: 'cube',
    disabled: !props.selectedCube
  },
  {
    label: t('studioEditor.modelAnim.textures.targetUnassigned'),
    value: 'unassigned'
  }
])

const picker = useTextureUvPicker({
  projectId: () => props.projectId,
  activeFilePath: () => props.activeFilePath,
  doc: () => props.doc,
  relatedAssets: () => props.relatedAssets
})

function handleApply(item: AssetTextureSearchItem): void {
  if (props.readonly) return
  const cube = props.selectedCube
  const faceDir = props.selectedFaceDir as CubeFaceDir | null
  let target: TextureBindTarget = { mode: 'unassigned' }
  if (bindTarget.value === 'face' && cube && faceDir) {
    target = { mode: 'face', nodeId: cube.id, faceDir }
  } else if (bindTarget.value === 'cube' && cube) {
    target = { mode: 'cube', nodeId: cube.id }
  }
  emit('bindTexture', item, target)
  const matched = props.doc?.textures.find(
    (tex) =>
      tex.id === item.textureRef ||
      tex.path === item.textureRef ||
      tex.relativePath === item.filePath
  )
  emit('boundActive', matched?.id ?? item.textureRef)
  message.success(t('studioEditor.modelAnim.textures.boundToast', { ref: item.textureRef }))
}

function onListScroll(e: Event): void {
  const el = e.target as HTMLElement | null
  if (el && el.scrollTop + el.clientHeight >= el.scrollHeight - 120) {
    void picker.previews.fetchBatch(props.projectId, picker.rankedCandidates.value)
  }
}
</script>

<template>
  <div class="tex-list-tab">
    <div class="tex-list-tab__filters">
      <NInput
        v-model:value="picker.query.value"
        size="small"
        clearable
        :placeholder="t('studioEditor.modelAnim.textures.searchPlaceholder')"
        @keyup.enter="picker.runSearch"
      >
        <template #prefix><Search :size="13" /></template>
      </NInput>
      <div class="tex-list-tab__filter-row">
        <label class="tex-row tex-list-tab__toggle">
          <span>{{ t('studioEditor.modelAnim.textures.includeBasePacks') }}</span>
          <NSwitch v-model:value="picker.includeBasePacks.value" size="small" />
        </label>
        <NSelect
          v-model:value="bindTarget"
          size="small"
          class="tex-list-tab__target"
          :disabled="readonly"
          :options="bindTargetOptions"
          :consistent-menu-width="false"
        />
      </div>
    </div>

    <div class="tex-list-tab__scroll" @scroll.passive="onListScroll">
      <template v-for="group in picker.candidateGroups.value" :key="group.key">
        <div v-if="group.items.length > 0" class="tex-list-tab__head">
          {{ t(group.titleKey, { n: group.items.length }) }}
        </div>
        <div
          v-for="cand in group.items"
          :key="`${cand.item.packRoot}:${cand.item.textureRef}`"
          class="tex-card"
        >
          <div class="tex-checker tex-thumb">
            <img
              v-if="picker.previews.previewOf(cand.item)"
              :src="picker.previews.previewOf(cand.item)"
              :alt="cand.item.textureRef"
              class="tex-pixel-img"
            />
            <Image v-else :size="14" class="tex-muted" />
          </div>
          <div class="tex-card__meta">
            <div class="tex-row">
              <MarqueeText class="tex-grow tex-mono" :text="cand.item.textureRef" />
              <NTag
                v-if="cand.tier !== 'other'"
                size="small"
                :bordered="false"
                :type="cand.tier === 'related' ? 'info' : 'success'"
              >
                {{
                  cand.tier === 'related'
                    ? t('studioEditor.modelAnim.textures.relatedBadge')
                    : t('studioEditor.modelAnim.textures.recommendedBadge')
                }}
              </NTag>
            </div>
            <MarqueeText class="tex-muted" :text="cand.item.relativePath" />
            <div class="tex-row tex-wrap">
              <span class="tex-mono tex-muted">
                {{ `${cand.item.width ?? 0}×${cand.item.height ?? 0}` }}
              </span>
              <NTag size="small" :bordered="false">{{ cand.item.packName }}</NTag>
            </div>
          </div>
          <NButton
            size="small"
            secondary
            class="tex-card__apply"
            :disabled="readonly"
            @click="handleApply(cand.item)"
          >
            <template #icon><Link2 :size="12" /></template>
            {{ t('studioEditor.modelAnim.textures.applyBtn') }}
          </NButton>
        </div>
      </template>
      <p v-if="picker.rankedCandidates.value.length === 0" class="tex-list-tab__empty">
        {{ t('studioEditor.modelAnim.textures.noTextures') }}
      </p>
    </div>

    <div v-if="relatedAssets.length > 0" class="tex-list-tab__related">
      <button type="button" class="tex-list-tab__rel-toggle" @click="showRelated = !showRelated">
        <ChevronRight :size="12" class="tex-list-tab__chev" :class="{ 'is-open': showRelated }" />
        <span>{{ t('studioEditor.modelAnim.textures.relatedAssets') }}</span>
      </button>
      <Transition name="nw-grid-collapse">
        <div v-if="showRelated" class="nw-grid-collapse">
          <div class="nw-grid-collapse__inner tex-list-tab__rel-list">
            <div v-for="rel in relatedAssets" :key="rel.filePath" class="tex-list-tab__rel-row">
              <MarqueeText class="tex-grow tex-mono" :text="rel.name" />
              <NButton size="small" quaternary @click="emit('openFile', rel.filePath)">
                {{ t('studioEditor.modelAnim.textures.openRelated') }}
              </NButton>
            </div>
          </div>
        </div>
      </Transition>
    </div>
  </div>
</template>

<style scoped>
.tex-row {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.tex-grow {
  flex: 1;
  min-width: 0;
}
.tex-wrap {
  flex-wrap: wrap;
}
.tex-muted {
  color: var(--nw-text-3);
}
.tex-mono {
  font-family: var(--nw-mono);
}
.tex-list-tab {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  padding: 10px 12px;
  gap: 8px;
  overflow: hidden;
}
.tex-list-tab__filters {
  display: flex;
  flex-direction: column;
  gap: 6px;
  flex-shrink: 0;
}
.tex-list-tab__filter-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}
.tex-list-tab__toggle {
  color: var(--nw-text-2);
  flex-shrink: 0;
}
.tex-list-tab__target {
  width: 112px;
  flex-shrink: 0;
}
.tex-list-tab__scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.tex-list-tab__head {
  font-weight: 600;
  color: var(--nw-text-3);
  font-size: var(--nw-fs-xs);
  padding: 2px 0;
}
.tex-card {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px;
  border-radius: var(--nw-radius-sm);
  background: var(--nw-bg-raised);
  border: 1px solid var(--nw-border);
}
.tex-card__meta {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.tex-card__apply {
  flex-shrink: 0;
}
.tex-checker {
  flex-shrink: 0;
  overflow: hidden;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: conic-gradient(
    var(--nw-bg-base) 90deg,
    var(--nw-bg-raised) 90deg 180deg,
    var(--nw-bg-base) 180deg 270deg,
    var(--nw-bg-raised) 270deg
  );
  background-size: 8px 8px;
}
.tex-thumb {
  width: 40px;
  height: 40px;
  border: 1px solid var(--nw-border);
  border-radius: var(--nw-radius-sm);
}
.tex-pixel-img {
  width: 100%;
  height: 100%;
  object-fit: contain;
  image-rendering: pixelated;
}
.tex-list-tab__related {
  border-top: 1px solid var(--nw-border);
  padding-top: 6px;
  flex-shrink: 0;
}
.tex-list-tab__rel-toggle {
  width: 100%;
  height: var(--nw-h-sm);
  padding: 0 4px;
  border: none;
  background: transparent;
  color: var(--nw-text-2);
  font-size: var(--nw-fs-xs);
  font-weight: 600;
  display: flex;
  align-items: center;
  gap: 4px;
  cursor: pointer;
}
.tex-list-tab__chev {
  transition: transform var(--nw-dur-fast) var(--nw-ease-out);
}
.tex-list-tab__chev.is-open {
  transform: rotate(90deg);
}
.tex-list-tab__rel-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding-top: 4px;
}
.tex-list-tab__rel-row {
  display: flex;
  align-items: center;
  gap: 6px;
}
.tex-list-tab__empty {
  margin: 16px 8px;
  text-align: center;
  font-size: var(--nw-fs-sm);
  color: var(--nw-text-3);
}
</style>
