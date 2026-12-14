<script setup lang="ts">
/** 项目资源抽屉左侧筛选栏：支持按资源对象分类或按目录层级树筛选文件。 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { Folder } from 'lucide-vue-next'
import { NEllipsis } from 'naive-ui'
import type { ProjectAssetEntry } from '../../../../../shared/dto/studio-editor'
import {
  buildDirectoryTree,
  resolveDrawerBucket,
  type AssetBrowseMode,
  type AssetFilterCat
} from './asset-drawer-tree'

const props = defineProps<{
  readonly mode: AssetBrowseMode
  readonly category: AssetFilterCat
  readonly selectedDir: string
  readonly projectFiles: readonly ProjectAssetEntry[]
}>()

const emit = defineEmits<{
  'update:category': [value: AssetFilterCat]
  'update:selectedDir': [value: string]
}>()

const { t } = useI18n()

const categories = computed(() => [
  { id: 'all' as const, label: t('studioEditor.drawer.allFiles') },
  { id: 'ui' as const, label: t('studioEditor.drawer.categoryUi') },
  { id: 'model_anim' as const, label: t('studioEditor.drawer.categoryModelAnim') },
  { id: 'texture' as const, label: t('studioEditor.drawer.categoryTexture') },
  { id: 'font' as const, label: t('studioEditor.drawer.categoryFont') },
  { id: 'script' as const, label: t('studioEditor.drawer.categoryScript') },
  { id: 'json' as const, label: t('studioEditor.drawer.categoryJson') },
  { id: 'other' as const, label: t('studioEditor.drawer.categoryOther') }
])

const countByCat = computed(() => {
  const map: Record<AssetFilterCat, number> = {
    all: props.projectFiles.length,
    ui: 0,
    model_anim: 0,
    texture: 0,
    font: 0,
    script: 0,
    json: 0,
    other: 0
  }
  for (const f of props.projectFiles) map[resolveDrawerBucket(f)] += 1
  return map
})

const dirNodes = computed(() => buildDirectoryTree(props.projectFiles))
</script>

<template>
  <Transition name="nw-fade" mode="out-in">
    <div v-if="mode === 'type'" key="type" class="cats">
      <button
        v-for="cat in categories"
        :key="cat.id"
        type="button"
        class="cat-btn"
        :class="{ 'cat-btn--active': category === cat.id }"
        @click="emit('update:category', cat.id)"
      >
        <NEllipsis class="cat-btn__name">{{ cat.label }}</NEllipsis>
        <span class="cat-btn__count">{{ countByCat[cat.id] }}</span>
      </button>
    </div>

    <div v-else key="dir" class="cats cats--wide">
      <button
        type="button"
        class="cat-btn"
        :class="{ 'cat-btn--active': selectedDir === '' }"
        @click="emit('update:selectedDir', '')"
      >
        <NEllipsis class="cat-btn__name">{{ t('studioEditor.drawer.allDirs') }}</NEllipsis>
        <span class="cat-btn__count">{{ projectFiles.length }}</span>
      </button>
      <button
        v-for="dir in dirNodes"
        :key="dir.path"
        type="button"
        class="cat-btn"
        :class="{ 'cat-btn--active': selectedDir === dir.path }"
        :style="{ paddingLeft: `${8 + dir.depth * 10}px` }"
        @click="emit('update:selectedDir', dir.path)"
      >
        <span class="cat-btn__dir">
          <Folder :size="12" class="cat-btn__ico" />
          <NEllipsis class="cat-btn__name">{{ dir.name }}</NEllipsis>
        </span>
        <span class="cat-btn__count">{{ dir.count }}</span>
      </button>
    </div>
  </Transition>
</template>

<style scoped>
.cats {
  width: 164px;
  padding: 8px;
  border-right: 1px solid var(--nw-border);
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 3px;
  flex-shrink: 0;
}
.cats--wide {
  width: 212px;
}
.cat-btn {
  height: 30px;
  padding: 0 10px;
  border: none;
  border-radius: var(--nw-radius-sm);
  background: transparent;
  color: var(--nw-text-2);
  font-size: var(--nw-fs-sm);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  cursor: pointer;
  transition:
    background-color var(--nw-dur-fast) var(--nw-ease),
    color var(--nw-dur-fast) var(--nw-ease),
    transform var(--nw-dur-fast) var(--nw-ease);
}
.cat-btn:active {
  transform: scale(0.985);
}
.cat-btn__ico {
  flex-shrink: 0;
}
.cat-btn:hover {
  background: var(--nw-bg-raised);
  color: var(--nw-text);
}
.cat-btn--active {
  background: color-mix(in srgb, var(--nw-primary) 16%, transparent);
  color: var(--nw-primary);
  font-weight: 600;
}
.cat-btn__dir {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
}
.cat-btn__name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.cat-btn__count {
  font-family: var(--nw-mono);
  font-size: var(--nw-fs-xs);
  color: var(--nw-text-3);
}
</style>
