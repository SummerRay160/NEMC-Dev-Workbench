<script setup lang="ts">
/** 贴图与 UV 双页签面板：2D UV 双向点选联动与项目贴图搜索页签切换。 */
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { NTab, NTabs, NTag } from 'naive-ui'
import { Image } from 'lucide-vue-next'
import type {
  CubeFaceDir,
  CubeNode,
  ModelFormatProfile,
  SceneDocument
} from '@workbench/mc-model-anim-engine'
import type {
  AssetTextureSearchItem,
  ModelContextRelatedAsset
} from '../../../../../../../../shared/dto/studio-editor'
import MarqueeText from '../../../../../../components/base/MarqueeText.vue'
import type { DecodedTextureInfo, TextureBindTarget } from '../../composables'
import ModelTextureListTab from './ModelTextureListTab.vue'
import { bindUvCanvasRedraw, hitTestUvCanvasFace, resolveBoundTextureChips } from './uv-canvas-draw'

const props = withDefaults(
  defineProps<{
    readonly projectId: string | null
    readonly activeFilePath?: string | null
    readonly doc: SceneDocument | null
    readonly profile?: ModelFormatProfile | null
    readonly selectedNodeId: string | null
    readonly selectedFaceDir: string | null
    readonly textureMetaMap: ReadonlyMap<string, DecodedTextureInfo>
    readonly textureVersion: number
    readonly relatedAssets: readonly ModelContextRelatedAsset[]
    readonly readonly?: boolean
  }>(),
  { activeFilePath: null, profile: null, readonly: false }
)

const emit = defineEmits<{
  bindTexture: [item: AssetTextureSearchItem, target?: TextureBindTarget]
  selectFace: [faceDir: CubeFaceDir | null]
  openFile: [filePath: string]
}>()

const { t } = useI18n()
const activeTab = ref<'uv' | 'textures'>('uv')
const activeTexId = ref<string | null>(null)
const uvCanvasRef = ref<HTMLCanvasElement | null>(null)

const selectedCube = computed<CubeNode | null>(() => {
  const n = props.doc && props.selectedNodeId ? props.doc.nodes[props.selectedNodeId] : null
  return n?.kind === 'cube' ? n : null
})

const boundTextures = computed(() => {
  void props.textureVersion
  return resolveBoundTextureChips(props.doc, props.textureMetaMap)
})

const effectiveTexId = computed(() => activeTexId.value ?? props.doc?.textures[0]?.id ?? null)

const activePreviewUrl = computed(() => {
  void props.textureVersion
  const tid = effectiveTexId.value
  return tid ? (props.textureMetaMap.get(tid)?.previewUrl ?? null) : null
})

const redrawUv = bindUvCanvasRedraw({
  uvCanvasRef,
  activePreviewUrl: () => activePreviewUrl.value,
  activeTexId: () => effectiveTexId.value,
  doc: () => props.doc,
  profile: () => props.profile,
  selectedCube: () => selectedCube.value,
  selectedFaceDir: () => props.selectedFaceDir,
  textureVersion: () => props.textureVersion
})

function handleBoundActive(refOrId: string): void {
  const matched = props.doc?.textures.find(
    (tex) => tex.id === refOrId || tex.path === refOrId || tex.relativePath === refOrId
  )
  activeTexId.value = matched?.id ?? refOrId
}
function onUvCanvasPointerDown(e: PointerEvent): void {
  const canvas = uvCanvasRef.value
  if (!canvas || !props.doc || !selectedCube.value) return
  const rect = canvas.getBoundingClientRect()
  if (rect.width <= 0 || rect.height <= 0) return
  const uNorm = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width))
  const vNorm = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height))
  const hitFace = hitTestUvCanvasFace({
    doc: props.doc,
    cube: selectedCube.value,
    profile: props.profile,
    activeTexId: effectiveTexId.value,
    uNorm,
    vNorm
  })
  emit('selectFace', hitFace)
}

onMounted(redrawUv)
</script>

<template>
  <div class="tex-uv">
    <NTabs v-model:value="activeTab" type="line" size="small" class="tex-uv__tabs">
      <NTab name="uv">{{ t('studioEditor.modelAnim.textures.tabUv') }}</NTab>
      <NTab name="textures">{{ t('studioEditor.modelAnim.textures.tabList') }}</NTab>
    </NTabs>

    <div v-if="activeTab === 'uv'" class="tex-uv__pane">
      <div class="tex-row">
        <MarqueeText
          class="tex-grow tex-uv__ctx"
          :text="
            selectedCube
              ? selectedFaceDir
                ? `${selectedCube.name} / ${selectedFaceDir}`
                : selectedCube.name
              : t('studioEditor.modelAnim.textures.uvCubeHint')
          "
        />
        <NTag v-if="selectedCube" size="small" :bordered="false">
          {{
            selectedCube.boxUv
              ? t('studioEditor.modelAnim.textures.uvModeBox')
              : t('studioEditor.modelAnim.textures.uvModeFace')
          }}
        </NTag>
      </div>

      <div class="tex-uv__canvas-wrap">
        <canvas
          ref="uvCanvasRef"
          width="248"
          height="248"
          class="tex-uv__canvas"
          @pointerdown="onUvCanvasPointerDown"
        />
      </div>

      <div v-if="boundTextures.length > 0" class="tex-uv__bound-list">
        <button
          v-for="item in boundTextures"
          :key="item.tex.id"
          type="button"
          class="tex-bound-row"
          :class="{ 'is-active': effectiveTexId === item.tex.id }"
          @click="activeTexId = item.tex.id"
        >
          <span class="tex-checker tex-bound-row__thumb">
            <img
              v-if="item.meta?.previewUrl"
              :src="item.meta.previewUrl"
              :alt="item.tex.name"
              class="tex-pixel-img"
            />
            <Image v-else :size="12" />
          </span>
          <MarqueeText class="tex-grow tex-mono" :text="item.tex.name" />
          <NTag
            size="small"
            :bordered="false"
            :title="
              t('studioEditor.modelAnim.textures.uvSizeTooltip', {
                w: item.tex.width,
                h: item.tex.height,
                uw: item.tex.uvWidth,
                uh: item.tex.uvHeight
              })
            "
          >
            {{ `${item.tex.uvWidth}×${item.tex.uvHeight}` }}
          </NTag>
        </button>
      </div>
    </div>

    <ModelTextureListTab
      v-else
      :project-id="projectId"
      :active-file-path="activeFilePath"
      :doc="doc"
      :selected-cube="selectedCube"
      :selected-face-dir="selectedFaceDir"
      :related-assets="relatedAssets"
      :readonly="readonly"
      @bind-texture="(item, target) => emit('bindTexture', item, target)"
      @bound-active="handleBoundActive"
      @open-file="(fp) => emit('openFile', fp)"
    />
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
.tex-mono {
  font-family: var(--nw-mono);
}
.tex-uv {
  flex: 1;
  width: 100%;
  background: var(--nw-bg-panel);
  min-height: 0;
  display: flex;
  flex-direction: column;
  font-size: var(--nw-fs-xs);
  color: var(--nw-text);
}
.tex-uv__tabs {
  padding: 0 10px;
  flex-shrink: 0;
}
.tex-uv__pane {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  padding: 10px 12px;
  gap: 8px;
  overflow-y: auto;
}
.tex-uv__ctx {
  color: var(--nw-text-2);
  font-family: var(--nw-mono);
}
.tex-uv__canvas-wrap {
  display: flex;
  justify-content: center;
  background: var(--nw-bg-base);
  border: 1px solid var(--nw-border);
  border-radius: var(--nw-radius-sm);
  padding: 6px;
  flex-shrink: 0;
}
.tex-uv__canvas {
  width: 100%;
  max-width: 248px;
  height: auto;
  aspect-ratio: 1 / 1;
  display: block;
  image-rendering: pixelated;
  cursor: crosshair;
}
.tex-uv__bound-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.tex-bound-row {
  min-height: 36px;
  padding: 4px 8px;
  border: 1px solid var(--nw-border);
  border-radius: var(--nw-radius-sm);
  background: var(--nw-bg-raised);
  color: var(--nw-text-2);
  font-size: var(--nw-fs-xs);
  display: flex;
  align-items: center;
  gap: 8px;
  cursor: pointer;
  text-align: left;
}
.tex-bound-row:hover {
  border-color: var(--nw-border-strong);
  color: var(--nw-text);
}
.tex-bound-row.is-active {
  border-color: var(--nw-primary);
  color: var(--nw-text);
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
.tex-bound-row__thumb {
  width: 24px;
  height: 24px;
  border-radius: 2px;
}
.tex-pixel-img {
  width: 100%;
  height: 100%;
  object-fit: contain;
  image-rendering: pixelated;
}
</style>
