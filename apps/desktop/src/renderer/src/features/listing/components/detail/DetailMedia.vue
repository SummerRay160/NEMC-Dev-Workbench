<script setup lang="ts">
/** 详情页下半部分：详情介绍 (富文本只读)、更新纪要、图片集、轮播推广图与视频。 */
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { NButton, NCard } from 'naive-ui'
import type { ListingDetailView } from '../../../../../../shared/dto/listing'
import RichView from '../../../../components/domain/rich/RichView.vue'

const props = defineProps<{ detail: ListingDetailView }>()
const { t } = useI18n()
const paperMode = ref(false)

const hasInfo = computed(() =>
  Boolean(props.detail.info.trim() || /<img\b/i.test(props.detail.infoHtml))
)
</script>

<template>
  <NCard :title="t('listing.detail.info')" size="small">
    <template v-if="hasInfo" #header-extra>
      <NButton quaternary size="tiny" @click="paperMode = !paperMode">
        {{ paperMode ? t('rich.themeTone') : t('rich.paperTone') }}
      </NButton>
    </template>
    <RichView
      v-if="hasInfo"
      :html="detail.infoHtml"
      :tone="paperMode ? 'paper' : 'app'"
      :surface="paperMode"
    />
    <p v-else class="text text--muted">-</p>
  </NCard>
  <NCard :title="t('listing.detail.summary')" size="small">
    <p v-if="detail.updateSummary" class="text">{{ detail.updateSummary }}</p>
    <p v-else class="text text--muted">{{ t('listing.detail.noSummary') }}</p>
  </NCard>
  <NCard
    v-if="detail.images.length"
    :title="t('listing.detail.images', { name: detail.name })"
    size="small"
  >
    <div class="gallery">
      <figure
        v-for="(image, i) in detail.images"
        :key="`${image.title}-${i}`"
        class="gallery__item nw-rise"
        :style="{ '--i': i }"
      >
        <img :src="image.url" alt="" loading="lazy" decoding="async" />
        <figcaption>{{ image.title }}</figcaption>
      </figure>
    </div>
  </NCard>
  <NCard v-if="detail.bannerUrl" :title="t('listing.detail.banner')" size="small">
    <img :src="detail.bannerUrl" alt="" class="banner" loading="lazy" decoding="async" />
  </NCard>
  <NCard
    v-if="detail.videos.length"
    :title="t('listing.detail.video', { name: detail.name })"
    size="small"
  >
    <div class="gallery">
      <video
        v-for="video in detail.videos"
        :key="video.url"
        :src="video.url"
        :poster="video.coverUrl || undefined"
        controls
        preload="none"
        class="video"
      />
    </div>
  </NCard>
</template>

<style scoped>
.text {
  margin: 0;
  white-space: pre-wrap;
  line-height: 1.7;
}

.text--muted {
  color: var(--nw-text-3);
}

.gallery {
  display: flex;
  flex-wrap: wrap;
  gap: var(--nw-sp-3);
}

.gallery__item {
  display: grid;
  gap: var(--nw-sp-1);
  margin: 0;
}

.gallery__item img {
  height: 140px;
  max-width: 260px;
  object-fit: contain;
  border-radius: var(--nw-radius-sm);
  background: var(--nw-bg-raised);
}

.gallery__item figcaption {
  font-size: var(--nw-fs-xs);
  color: var(--nw-text-3);
}

.banner {
  max-width: min(100%, 470px);
  border-radius: var(--nw-radius-sm);
}

.video {
  width: 320px;
  aspect-ratio: 16 / 9;
  border-radius: var(--nw-radius-sm);
  background: var(--nw-bg-raised);
}
</style>
