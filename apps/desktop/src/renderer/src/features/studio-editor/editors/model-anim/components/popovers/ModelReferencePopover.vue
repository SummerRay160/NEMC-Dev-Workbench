<script setup lang="ts">
/** 视口参考叠加浮层包装：支持独立弹窗或嵌入视口选项面板。 */
import { useI18n } from 'vue-i18n'
import { NButton, NPopover } from 'naive-ui'
import { ImagePlus } from 'lucide-vue-next'
import type { ReferenceImageConfig, ReferenceVideoConfig } from '../../rendering/types'
import ModelReferenceContent from './ModelReferenceContent.vue'

defineProps<{
  readonly images: readonly ReferenceImageConfig[]
  readonly video: ReferenceVideoConfig | null
  readonly embedded?: boolean
}>()

const emit = defineEmits<{
  'update:images': [value: readonly ReferenceImageConfig[]]
  'update:video': [value: ReferenceVideoConfig | null]
}>()

const { t } = useI18n()
</script>

<template>
  <ModelReferenceContent
    v-if="embedded"
    :images="images"
    :video="video"
    @update:images="(v) => emit('update:images', v)"
    @update:video="(v) => emit('update:video', v)"
  />
  <NPopover v-else trigger="click" placement="bottom-end" :width="280">
    <template #trigger>
      <NButton
        size="small"
        :type="images.length > 0 || video ? 'primary' : 'default'"
        :secondary="images.length > 0 || Boolean(video)"
        :quaternary="images.length === 0 && !video"
      >
        <template #icon><ImagePlus :size="13" /></template>
        {{ t('studioEditor.modelAnim.toolbar.refOverlay') }}
      </NButton>
    </template>
    <ModelReferenceContent
      :images="images"
      :video="video"
      @update:images="(v) => emit('update:images', v)"
      @update:video="(v) => emit('update:video', v)"
    />
  </NPopover>
</template>
