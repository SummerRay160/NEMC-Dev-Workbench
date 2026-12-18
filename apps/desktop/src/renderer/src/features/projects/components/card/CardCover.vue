<script setup lang="ts">
/**
 * 卡片背景与封面：背景图铺满，否则展示扁平 Mesh 预设 + 渐隐微网格，并居中浮现项目预设/自定义图标。
 * 下缘渐隐到卡片底色，左下角为磨砂类型微标，右上角保留状态/操作槽位。
 */
import { computed, ref, watch, type Component } from 'vue'
import { useI18n } from 'vue-i18n'
import { Box, Map as MapIcon, Palette, Users } from 'lucide-vue-next'
import type { ProjectType } from '../../../../../../shared/dto/projects'
import ProjectCover from '../../../../components/domain/ProjectCover.vue'
import { COVER_GRADIENTS, COVER_MESH_PRESETS } from '../../../../theme/tokens'
import { iconTone } from '../../icon-tone'
import { typeKey } from '../../labels'

const props = withDefaults(
  defineProps<{
    iconUrl: string
    name: string
    type: ProjectType | null
    preset?: number
    /** 背景图；为空时用 Mesh 预设封面。 */
    backgroundUrl?: string
  }>(),
  { preset: 0, backgroundUrl: '' }
)
const { t } = useI18n()
const tone = ref<string | null>(null)

watch(
  () => props.iconUrl,
  async (url) => (tone.value = await iconTone(url)),
  { immediate: true }
)

const presetIndex = computed(() => Math.abs(props.preset) % COVER_MESH_PRESETS.length)
const style = computed(() => ({
  '--tone': tone.value ?? COVER_GRADIENTS[presetIndex.value % COVER_GRADIENTS.length]?.[0],
  '--mesh': COVER_MESH_PRESETS[presetIndex.value]
}))

const TYPE_ICONS: Readonly<Record<ProjectType, Component>> = {
  addon: Box,
  map: MapIcon,
  lobby: Users,
  texture: Palette
}
const typeIcon = computed(() => (props.type ? TYPE_ICONS[props.type] : Box))
const typeLabel = computed(() => t(typeKey(props.type)))
</script>

<template>
  <div class="art" :style="style">
    <img v-if="backgroundUrl" class="art__bg" :src="backgroundUrl" alt="" decoding="async" />
    <template v-else-if="iconUrl">
      <span class="art__glow" aria-hidden="true" />
      <span
        class="art__blur"
        :style="{ backgroundImage: `url(&quot;${iconUrl}&quot;)` }"
        aria-hidden="true"
      />
      <span class="art__grid" aria-hidden="true" />
    </template>
    <template v-else>
      <span class="art__mesh" aria-hidden="true" />
      <span class="art__grid" aria-hidden="true" />
    </template>
    <span class="art__fade" aria-hidden="true" />
    <ProjectCover
      class="art__icon"
      :icon-url="iconUrl"
      :name="name"
      :type="type"
      :preset="preset"
      :size="56"
    />
    <span class="art__type">
      <component :is="typeIcon" :size="12" />
      <span>{{ typeLabel }}</span>
    </span>
    <span class="art__flag"><slot name="flag" /></span>
  </div>
</template>

<style scoped>
.art {
  position: relative;
  display: grid;
  place-items: center;
  aspect-ratio: 16 / 8;
  overflow: hidden;
  background: var(--nw-bg-strong);
  isolation: isolate;
  contain: layout paint style;
}

.art__mesh {
  position: absolute;
  inset: 0;
  z-index: 0;
  background: var(--mesh);
}

/* 自定义图标使用“封面效果”时，按图标提取的主色生成径向光晕 */
.art__glow {
  position: absolute;
  inset: 0;
  z-index: 0;
  background:
    radial-gradient(
      120% 90% at 50% 38%,
      color-mix(in srgb, var(--tone) 55%, transparent) 0%,
      color-mix(in srgb, var(--tone) 18%, transparent) 55%,
      transparent 100%
    ),
    var(--nw-bg-strong);
}

/* 固定尺寸微网格蒙版，卡片缩放时不反复重建离屏 Mask 纹理 */
.art__grid {
  position: absolute;
  top: 0;
  left: 0;
  width: 360px;
  height: 180px;
  z-index: 1;
  background-image:
    linear-gradient(to right, rgba(255, 255, 255, 0.085) 1px, transparent 1px),
    linear-gradient(to bottom, rgba(255, 255, 255, 0.085) 1px, transparent 1px);
  background-size: 20px 20px;
  -webkit-mask-image: radial-gradient(
    ellipse 88% 92% at 0% 0%,
    rgba(0, 0, 0, 0.94) 0%,
    rgba(0, 0, 0, 0.42) 52%,
    transparent 88%
  );
  mask-image: radial-gradient(
    ellipse 88% 92% at 0% 0%,
    rgba(0, 0, 0, 0.94) 0%,
    rgba(0, 0, 0, 0.42) 52%,
    transparent 88%
  );
  pointer-events: none;
}

/* 自定义图标的模糊氛围纹理，与主色光晕叠合呈现“封面效果” */
.art__blur {
  position: absolute;
  inset: -16%;
  z-index: 1;
  background-position: center;
  background-size: cover;
  opacity: 0.32;
  filter: blur(12px) saturate(1.25);
}

/* 背景图铺满，稍压暗让图标与角标清晰可辨 */
.art__bg {
  position: absolute;
  inset: 0;
  z-index: 1;
  width: 100%;
  height: 100%;
  object-fit: cover;
  filter: brightness(0.84);
}

/* 下缘无缝融底到卡片表面 */
.art__fade {
  position: absolute;
  inset: auto 0 0;
  z-index: 2;
  height: 42%;
  background: linear-gradient(to bottom, transparent, var(--art-fade, var(--nw-bg-raised)));
  pointer-events: none;
}

.art__icon {
  position: relative;
  z-index: 3;
  border: 1px solid rgba(255, 255, 255, 0.18);
  border-radius: 13px;
  box-shadow:
    0 8px 20px color-mix(in srgb, var(--tone) 32%, rgba(0, 0, 0, 0.44)),
    0 1px 2px rgba(0, 0, 0, 0.34);
  transition: transform var(--nw-dur) var(--nw-ease);
}

.art__type {
  position: absolute;
  left: 9px;
  bottom: 8px;
  z-index: 3;
  height: 21px;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 0 7px 0 6px;
  border: 1px solid rgba(255, 255, 255, 0.16);
  border-radius: 5px;
  background: rgba(12, 15, 20, 0.74);
  color: rgba(244, 247, 251, 0.92);
  font-size: 11px;
  font-weight: 500;
  line-height: 1;
}

.art__flag {
  position: absolute;
  top: 8px;
  right: 8px;
  z-index: 3;
  display: flex;
  gap: 4px;
}
</style>
