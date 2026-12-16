<script setup lang="ts">
/** 媒体流预览：支持受限作用域下的流式视频与图片预览，并带自适应纵横比与失败回退。 */
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Film, ImageOff } from 'lucide-vue-next'

const props = withDefaults(
  defineProps<{
    mediaType: 'video' | 'image'
    artifactUrl: string
    title?: string
    aspectRatio?: string
  }>(),
  {
    title: '',
    aspectRatio: undefined
  }
)

const { t } = useI18n()
const broken = ref(false)

const validUrl = computed(() =>
  props.artifactUrl.startsWith('nw-media://') ? props.artifactUrl : ''
)

watch(validUrl, () => {
  broken.value = false
})

const stageStyle = computed(() => ({
  aspectRatio: props.aspectRatio ?? (props.mediaType === 'video' ? '16 / 9' : 'auto')
}))
</script>

<template>
  <div class="media-preview">
    <div v-if="title" class="media-preview__title">{{ title }}</div>
    <div class="media-preview__stage" :style="stageStyle">
      <div v-if="!validUrl || broken" class="media-preview__fallback">
        <Film v-if="mediaType === 'video'" :size="24" />
        <ImageOff v-else :size="24" />
        <span>{{
          !validUrl ? t('plugins.mediaPreview.empty') : t('plugins.mediaPreview.failed')
        }}</span>
      </div>
      <video
        v-else-if="mediaType === 'video'"
        class="media-preview__media"
        :src="validUrl"
        controls
        preload="metadata"
        @error="broken = true"
      />
      <img
        v-else
        class="media-preview__media"
        :src="validUrl"
        :alt="title"
        decoding="async"
        @error="broken = true"
      />
    </div>
  </div>
</template>

<style scoped>
.media-preview {
  display: grid;
  gap: var(--nw-sp-2);
}

.media-preview__title {
  font-size: var(--nw-fs-sm);
  font-weight: 600;
  color: var(--nw-text-2);
}

.media-preview__stage {
  position: relative;
  display: grid;
  place-items: center;
  width: 100%;
  max-height: 360px;
  overflow: hidden;
  border: 1px solid var(--nw-border);
  border-radius: var(--nw-radius-md);
  background: var(--nw-bg-base);
}

.media-preview__media {
  width: 100%;
  height: 100%;
  max-height: 360px;
  object-fit: contain;
}

.media-preview__fallback {
  display: grid;
  justify-items: center;
  gap: var(--nw-sp-2);
  padding: var(--nw-sp-6) var(--nw-sp-4);
  color: var(--nw-text-3);
  font-size: var(--nw-fs-xs);
}
</style>
