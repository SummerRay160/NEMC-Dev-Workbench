<script setup lang="ts">
/** 纹理检视侧栏：尺寸/格式元数据、Flipbook 帧序列、九宫格边距编辑、PBR 通道与项目引用列表。 */
import { ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { NButton, NInput, NInputNumber, NTag } from 'naive-ui'
import { Pause, Play } from 'lucide-vue-next'
import type { TextureInspectResult } from '../../../../../../../shared/dto/studio-editor'
import MarqueeText from '../../../../../components/base/MarqueeText.vue'
import type { DecodedRgbaBuffer, NineSliceConfig, PbrChannelInfo } from './texture-sidecar-helpers'

const props = defineProps<{
  readonly inspect: TextureInspectResult | null
  readonly buffer: DecodedRgbaBuffer | null
  readonly sidecarText: string
  readonly totalFrames: number
  readonly frameIndex: number
  readonly playingFrames: boolean
  readonly nineSlice: NineSliceConfig | null
  readonly pbrChannels: PbrChannelInfo | null
}>()

const emit = defineEmits<{
  toggleFramePlay: []
  applyNineSlice: [cfg: NineSliceConfig]
  commitSidecar: [text: string]
  openFile: [filePath: string]
}>()

const { t } = useI18n()
const nineEdit = ref<NineSliceConfig>({
  left: 4,
  top: 4,
  right: 4,
  bottom: 4,
  baseWidth: 16,
  baseHeight: 16
})

watch(
  () => props.nineSlice,
  (ns) => {
    if (ns) nineEdit.value = { ...ns }
  },
  { immediate: true }
)
</script>

<template>
  <aside class="tex-side">
    <div v-if="inspect" class="group">
      <div class="field">
        <span class="field__label">{{ t('studioEditor.modelAnim.texInspector.dimensions') }}</span>
        <div>
          <NTag size="small" :bordered="false">
            {{
              t('studioEditor.modelAnim.texInspector.pixelsCount', {
                w: buffer?.width ?? inspect.width ?? 0,
                h: buffer?.height ?? inspect.height ?? 0
              })
            }}
          </NTag>
        </div>
      </div>
      <div class="field">
        <span class="field__label">{{ t('studioEditor.modelAnim.texInspector.format') }}</span>
        <code class="tex-side__mono">{{ inspect.mimeType }}</code>
      </div>
      <MarqueeText v-if="inspect.textureRef" class="tex-side__ref" :text="inspect.textureRef" />
    </div>

    <div v-if="totalFrames > 1" class="group">
      <div class="group__title">
        {{ t('studioEditor.modelAnim.texInspector.flipbookTitle') }}
      </div>
      <div class="tex-side__row">
        <span class="tex-side__text">
          {{
            t('studioEditor.modelAnim.texInspector.frameIndex', {
              cur: frameIndex + 1,
              total: totalFrames
            })
          }}
        </span>
        <NButton size="small" secondary @click="emit('toggleFramePlay')">
          <template #icon>
            <Pause v-if="playingFrames" :size="12" />
            <Play v-else :size="12" />
          </template>
          {{
            playingFrames
              ? t('studioEditor.modelAnim.texInspector.framePause')
              : t('studioEditor.modelAnim.texInspector.framePlay')
          }}
        </NButton>
      </div>
    </div>

    <div class="group">
      <div class="group__title">
        {{ t('studioEditor.modelAnim.texInspector.nineSliceTitle') }}
      </div>
      <div class="tex-side__grid4">
        <label>
          <span>{{ t('studioEditor.modelAnim.texInspector.nineSliceLeft') }}</span>
          <NInputNumber v-model:value="nineEdit.left" size="small" :show-button="false" :min="0" />
        </label>
        <label>
          <span>{{ t('studioEditor.modelAnim.texInspector.nineSliceTop') }}</span>
          <NInputNumber v-model:value="nineEdit.top" size="small" :show-button="false" :min="0" />
        </label>
        <label>
          <span>{{ t('studioEditor.modelAnim.texInspector.nineSliceRight') }}</span>
          <NInputNumber v-model:value="nineEdit.right" size="small" :show-button="false" :min="0" />
        </label>
        <label>
          <span>{{ t('studioEditor.modelAnim.texInspector.nineSliceBottom') }}</span>
          <NInputNumber
            v-model:value="nineEdit.bottom"
            size="small"
            :show-button="false"
            :min="0"
          />
        </label>
      </div>
      <NButton size="small" secondary @click="emit('applyNineSlice', nineEdit)">
        {{ t('studioEditor.modelAnim.texInspector.applyNineSlice') }}
      </NButton>
    </div>

    <div v-if="pbrChannels" class="group">
      <div class="group__title">{{ t('studioEditor.modelAnim.texInspector.pbrTitle') }}</div>
      <MarqueeText v-if="pbrChannels.color" class="tex-side__mono" :text="pbrChannels.color" />
      <MarqueeText v-if="pbrChannels.normal" class="tex-side__mono" :text="pbrChannels.normal" />
      <MarqueeText v-if="pbrChannels.mer" class="tex-side__mono" :text="pbrChannels.mer" />
    </div>

    <div class="group" :class="{ 'group--last': !sidecarText }">
      <div class="group__title">
        {{
          t('studioEditor.modelAnim.texInspector.referencesTitle', {
            n: inspect?.references.length ?? 0
          })
        }}
      </div>
      <div v-if="inspect?.references.length" class="tex-side__refs">
        <button
          v-for="refItem in inspect.references"
          :key="`${refItem.filePath}:${refItem.matchField}`"
          type="button"
          class="tex-ref-btn"
          @click="emit('openFile', refItem.filePath)"
        >
          <MarqueeText class="tex-ref-btn__path" :text="refItem.relativePath" />
          <NTag size="small" :bordered="false" class="tex-ref-btn__tag">
            {{ refItem.sourceKind }}
          </NTag>
        </button>
      </div>
      <p v-else class="tex-side__empty">
        {{ t('studioEditor.modelAnim.texInspector.noReferences') }}
      </p>
    </div>

    <div v-if="sidecarText" class="group group--last">
      <div class="group__title">{{ t('studioEditor.modelAnim.texInspector.sidecarRaw') }}</div>
      <NInput
        type="textarea"
        size="small"
        :rows="5"
        :value="sidecarText"
        @update:value="(v) => emit('commitSidecar', v)"
      />
    </div>
  </aside>
</template>

<style scoped>
.tex-side {
  width: 344px;
  flex-shrink: 0;
  border-left: 1px solid var(--nw-border);
  background: var(--nw-bg-panel);
  padding: var(--nw-sp-4);
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: var(--nw-sp-4);
}
.group {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding-bottom: var(--nw-sp-4);
  border-bottom: 1px solid var(--nw-border);
  flex-shrink: 0;
}
.group--last {
  border-bottom: none;
  padding-bottom: 0;
}
.group__title {
  font-size: var(--nw-fs-xs);
  font-weight: 600;
  color: var(--nw-text-3);
  white-space: nowrap;
}
.field {
  display: grid;
  grid-template-columns: 96px minmax(0, 1fr);
  align-items: center;
  gap: 8px;
}
.field__label {
  font-size: var(--nw-fs-sm);
  color: var(--nw-text-2);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.tex-side__row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.tex-side__text {
  font-size: var(--nw-fs-sm);
  color: var(--nw-text);
}
.tex-side__mono {
  font-family: var(--nw-mono);
  font-size: var(--nw-fs-xs);
  color: var(--nw-text);
  min-width: 0;
}
.tex-side__ref {
  font-family: var(--nw-mono);
  font-size: var(--nw-fs-xs);
  color: var(--nw-cyan);
  min-width: 0;
}
.tex-side__grid4 {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 4px;
}
.tex-side__grid4 label {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: var(--nw-fs-xs);
  color: var(--nw-text-2);
}
.tex-side__refs {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.tex-ref-btn {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  width: 100%;
  min-width: 0;
  padding: 6px 8px;
  border: 1px solid var(--nw-border);
  border-radius: var(--nw-radius-sm);
  background: var(--nw-bg-raised);
  color: var(--nw-text);
  font-size: var(--nw-fs-xs);
  cursor: pointer;
  text-align: left;
  transition: border-color var(--nw-dur-fast) var(--nw-ease);
}
.tex-ref-btn__path {
  flex: 1;
  min-width: 0;
  font-family: var(--nw-mono);
}
.tex-ref-btn__tag {
  flex-shrink: 0;
}
.tex-ref-btn:hover {
  border-color: var(--nw-primary);
}
.tex-side__empty {
  margin: 4px 0;
  font-size: var(--nw-fs-sm);
  color: var(--nw-text-3);
}
</style>
