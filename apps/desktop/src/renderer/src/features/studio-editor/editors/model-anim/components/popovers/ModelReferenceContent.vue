<script setup lang="ts">
/** 视口参考图与参考视频叠放配置内容区：支持本地选择媒体并调节透明度、缩放、偏移与时间轴同步。 */
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { NButton, NInputNumber, NSlider, NSwitch } from 'naive-ui'
import { Film, ImagePlus, Pause, Play, Trash2 } from 'lucide-vue-next'
import MarqueeText from '../../../../../../components/base/MarqueeText.vue'
import type { ReferenceImageConfig, ReferenceVideoConfig } from '../../rendering/types'

const props = defineProps<{
  readonly images: readonly ReferenceImageConfig[]
  readonly video: ReferenceVideoConfig | null
}>()

const emit = defineEmits<{
  'update:images': [value: readonly ReferenceImageConfig[]]
  'update:video': [value: ReferenceVideoConfig | null]
}>()

const { t } = useI18n()
const imgInputRef = ref<HTMLInputElement | null>(null)
const vidInputRef = ref<HTMLInputElement | null>(null)

function onPickImage(e: Event): void {
  const file = (e.target as HTMLInputElement).files?.[0]
  if (!file) return
  const item: ReferenceImageConfig = {
    id: `refimg_${Date.now()}`,
    name: file.name,
    src: URL.createObjectURL(file),
    viewportId: 'all',
    opacity: 0.45,
    scale: 1,
    offsetX: 0,
    offsetY: 0,
    locked: false,
    visible: true
  }
  emit('update:images', [...props.images, item])
}

function onPickVideo(e: Event): void {
  const file = (e.target as HTMLInputElement).files?.[0]
  if (!file) return
  if (props.video?.src.startsWith('blob:')) URL.revokeObjectURL(props.video.src)
  emit('update:video', {
    id: `refvid_${Date.now()}`,
    name: file.name,
    src: URL.createObjectURL(file),
    opacity: 0.45,
    scale: 1,
    offsetX: 0,
    offsetY: 0,
    visible: true,
    playing: false,
    syncWithTimeline: true,
    playbackRate: 1
  })
}

function updateFirstImage(patch: Partial<ReferenceImageConfig>): void {
  const first = props.images[0]
  if (!first) return
  emit('update:images', [{ ...first, ...patch }, ...props.images.slice(1)])
}

function clearImages(): void {
  for (const img of props.images) {
    if (img.src.startsWith('blob:')) URL.revokeObjectURL(img.src)
  }
  emit('update:images', [])
}

function clearVideo(): void {
  if (props.video?.src.startsWith('blob:')) URL.revokeObjectURL(props.video.src)
  emit('update:video', null)
}

function updateVideo(patch: Partial<ReferenceVideoConfig>): void {
  if (!props.video) return
  emit('update:video', { ...props.video, ...patch })
}
</script>

<template>
  <div class="ref-pop">
    <div class="ref-pop__actions">
      <NButton size="small" secondary @click="imgInputRef?.click()">
        <template #icon><ImagePlus :size="13" /></template>
        {{ t('studioEditor.modelAnim.viewport.refImageAdd') }}
      </NButton>
      <NButton size="small" secondary @click="vidInputRef?.click()">
        <template #icon><Film :size="13" /></template>
        {{ t('studioEditor.modelAnim.viewport.refVideoAdd') }}
      </NButton>
    </div>
    <input ref="imgInputRef" type="file" accept="image/*" hidden @change="onPickImage" />
    <input ref="vidInputRef" type="file" accept="video/*" hidden @change="onPickVideo" />

    <div v-if="images[0]" class="ref-pop__section">
      <div class="ref-pop__head">
        <MarqueeText class="ref-pop__name" :text="images[0].name" />
        <NButton
          size="small"
          quaternary
          class="ref-pop__del"
          :aria-label="t('studioEditor.modelAnim.viewport.refRemoveImage')"
          @click="clearImages"
        >
          <template #icon><Trash2 :size="12" /></template>
        </NButton>
      </div>
      <label class="ref-pop__row">
        <span>{{ t('studioEditor.modelAnim.viewport.refOpacity') }}</span>
        <NSlider
          :value="images[0].opacity"
          :min="0.05"
          :max="1"
          :step="0.05"
          @update:value="(v) => updateFirstImage({ opacity: Number(v) })"
        />
      </label>
      <div class="ref-pop__nums">
        <label class="ref-pop__cell">
          <span>{{ t('studioEditor.modelAnim.viewport.refScale') }}</span>
          <NInputNumber
            size="small"
            :value="images[0].scale"
            :min="0.1"
            :max="5"
            :step="0.1"
            @update:value="(v) => updateFirstImage({ scale: Number(v ?? 1) })"
          />
        </label>
        <label class="ref-pop__cell">
          <span>{{ t('studioEditor.modelAnim.viewport.refOffsetX') }}</span>
          <NInputNumber
            size="small"
            :value="images[0].offsetX"
            :step="8"
            @update:value="(v) => updateFirstImage({ offsetX: Number(v ?? 0) })"
          />
        </label>
      </div>
      <div class="ref-pop__switches">
        <label class="ref-pop__sw">
          <span>{{ t('studioEditor.modelAnim.viewport.refVisible') }}</span>
          <NSwitch
            size="small"
            :value="images[0].visible"
            @update:value="(v) => updateFirstImage({ visible: v })"
          />
        </label>
        <label class="ref-pop__sw">
          <span>{{ t('studioEditor.modelAnim.viewport.refLocked') }}</span>
          <NSwitch
            size="small"
            :value="images[0].locked"
            @update:value="(v) => updateFirstImage({ locked: v })"
          />
        </label>
      </div>
    </div>

    <div v-if="video" class="ref-pop__section">
      <div class="ref-pop__head">
        <MarqueeText class="ref-pop__name" :text="video.name" />
        <NButton
          size="small"
          quaternary
          :aria-label="
            video.playing
              ? t('studioEditor.modelAnim.viewport.refVideoPause')
              : t('studioEditor.modelAnim.viewport.refVideoPlay')
          "
          @click="updateVideo({ playing: !video.playing })"
        >
          <template #icon>
            <Pause v-if="video.playing" :size="12" />
            <Play v-else :size="12" />
          </template>
        </NButton>
        <NButton
          size="small"
          quaternary
          class="ref-pop__del"
          :aria-label="t('studioEditor.modelAnim.viewport.refRemoveVideo')"
          @click="clearVideo"
        >
          <template #icon><Trash2 :size="12" /></template>
        </NButton>
      </div>
      <label class="ref-pop__row">
        <span>{{ t('studioEditor.modelAnim.viewport.refOpacity') }}</span>
        <NSlider
          :value="video.opacity"
          :min="0.05"
          :max="1"
          :step="0.05"
          @update:value="(v) => updateVideo({ opacity: Number(v) })"
        />
      </label>
      <div class="ref-pop__switches">
        <label class="ref-pop__sw">
          <span>{{ t('studioEditor.modelAnim.viewport.refVideoSync') }}</span>
          <NSwitch
            size="small"
            :value="video.syncWithTimeline"
            @update:value="(v) => updateVideo({ syncWithTimeline: v })"
          />
        </label>
        <label class="ref-pop__sw">
          <span>{{ t('studioEditor.modelAnim.viewport.refVisible') }}</span>
          <NSwitch
            size="small"
            :value="video.visible"
            @update:value="(v) => updateVideo({ visible: v })"
          />
        </label>
      </div>
    </div>
  </div>
</template>

<style scoped>
.ref-pop {
  display: flex;
  flex-direction: column;
  gap: 8px;
  font-size: var(--nw-fs-xs);
}
.ref-pop__actions {
  display: flex;
  gap: 6px;
}
.ref-pop__section {
  border-top: 1px solid var(--nw-border);
  padding-top: 8px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.ref-pop__head {
  display: flex;
  align-items: center;
  gap: 4px;
}
.ref-pop__name {
  flex: 1;
  min-width: 0;
  font-weight: 600;
  color: var(--nw-text);
}
.ref-pop__del:hover {
  color: var(--nw-error);
}
.ref-pop__row,
.ref-pop__cell,
.ref-pop__sw {
  display: flex;
  flex-direction: column;
  gap: 4px;
  color: var(--nw-text-2);
}
.ref-pop__nums,
.ref-pop__switches {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
}
.ref-pop__sw {
  flex-direction: row;
  align-items: center;
  justify-content: space-between;
}
</style>
