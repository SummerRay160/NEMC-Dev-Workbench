<script setup lang="ts">
/** 插件图标：优先渲染光栅图标，缺失或加载失败时回退为渐变底与白色首字母。 */
import { computed, ref, watch } from 'vue'
import type { PluginIconSpec } from '@workbench/plugin-contract'
import { COVER_GRADIENTS } from '../../theme/tokens'

const props = withDefaults(
  defineProps<{
    pluginId: string
    name: string
    icon?: PluginIconSpec | null
    iconUrl?: string | null
    gradientPreset?: number
    size?: number
    radius?: number
    pixelated?: boolean
  }>(),
  {
    icon: null,
    iconUrl: null,
    gradientPreset: undefined,
    size: 40,
    radius: undefined,
    pixelated: false
  }
)

const broken = ref(false)

const effectiveUrl = computed(() => {
  if (props.iconUrl) return props.iconUrl
  if (props.icon?.kind === 'file') return props.icon.url
  return ''
})

watch(effectiveUrl, () => {
  broken.value = false
})

function hashPluginId(id: string): number {
  let hash = 7
  for (let i = 0; i < id.length; i += 1) {
    hash = (hash * 31 + id.charCodeAt(i)) >>> 0
  }
  return hash
}

const presetIndex = computed(() => {
  const raw =
    props.gradientPreset ??
    (props.icon?.kind === 'fallback' ? props.icon.gradientPreset : hashPluginId(props.pluginId))
  return Math.abs(raw) % COVER_GRADIENTS.length
})

const initial = computed(() => {
  const explicit = props.icon?.kind === 'fallback' ? props.icon.label.trim() : ''
  if (explicit) {
    return Array.from(explicit).slice(0, 3).join('').toUpperCase()
  }
  const source = props.name.trim() || props.pluginId.trim()
  return Array.from(source)[0]?.toUpperCase() ?? '?'
})

const usePixelated = computed(
  () => props.pixelated || (props.icon?.kind === 'file' && Boolean(props.icon.pixelated))
)

const style = computed(() => {
  const [from, to] = COVER_GRADIENTS[presetIndex.value] ?? ['', '']
  const charCount = Array.from(initial.value).length
  const scale = charCount >= 3 ? 0.3 : charCount === 2 ? 0.36 : 0.44
  return {
    width: `${props.size}px`,
    height: `${props.size}px`,
    fontSize: `${Math.max(10, Math.round(props.size * scale))}px`,
    borderRadius: props.radius !== undefined ? `${props.radius}px` : '22%',
    '--cover-from': from,
    '--cover-to': to
  }
})
</script>

<template>
  <span
    class="plugin-icon"
    :class="{ 'is-image': Boolean(effectiveUrl && !broken), 'is-pixelated': usePixelated }"
    :style="style"
  >
    <img
      v-if="effectiveUrl && !broken"
      :src="effectiveUrl"
      alt=""
      class="plugin-icon__img"
      decoding="async"
      @error="broken = true"
    />
    <span v-else class="plugin-icon__initial" aria-hidden="true">{{ initial }}</span>
  </span>
</template>

<style scoped>
.plugin-icon {
  position: relative;
  display: inline-grid;
  place-items: center;
  flex: none;
  overflow: hidden;
  background: linear-gradient(135deg, var(--cover-from), var(--cover-to));
  color: var(--nw-on-color);
  font-weight: 700;
  text-shadow: 0 1px 2px var(--nw-shadow);
  user-select: none;
}

.plugin-icon.is-image {
  background: var(--nw-bg-strong);
}

.plugin-icon__initial {
  line-height: 1;
  letter-spacing: -0.02em;
}

.plugin-icon__img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.plugin-icon.is-pixelated .plugin-icon__img {
  image-rendering: pixelated;
}
</style>
