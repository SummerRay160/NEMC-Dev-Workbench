<script setup lang="ts">
/** 文档目录：按标题筛选，分组可折叠；当前页所在的分组自动展开。 */
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { NTree, type TreeOption } from 'naive-ui'
import type { DocTreeNode } from '../../../../../shared/dto/devdocs'
import SearchInput from '../../../components/base/SearchInput.vue'
import { trailOf } from '../markdown/tree'

const props = defineProps<{ tree: readonly DocTreeNode[]; current: string | null }>()
const emit = defineEmits<{ open: [path: string] }>()
const { t } = useI18n()
const pattern = ref('')
const expanded = ref<string[]>([])

/** 分组没有页面路径，用在树中的位置作键。 */
function toOptions(nodes: readonly DocTreeNode[], prefix: string): TreeOption[] {
  return nodes.map((node, i) => {
    const key = node.path ?? `${prefix}${i}`
    const children = node.children.length ? toOptions(node.children, `${key}/`) : undefined
    return { key, label: node.title, children, isLeaf: !children }
  })
}

const options = computed(() => toOptions(props.tree, 'group:'))

function keysOf(nodes: readonly TreeOption[], path: string | null): string[] {
  for (const node of nodes) {
    if (node.key === path) return []
    const inner = keysOf(node.children ?? [], path)
    if (inner.length || (node.children ?? []).some((c) => c.key === path)) {
      return [String(node.key), ...inner]
    }
  }
  return []
}

/** 筛选时展开所有含命中项的分组。 */
function matchedGroups(nodes: readonly TreeOption[], text: string): string[] {
  return nodes.flatMap((node) => {
    const inner = matchedGroups(node.children ?? [], text)
    const hit = (node.children ?? []).some((c) => String(c.label).toLowerCase().includes(text))
    return hit || inner.length ? [String(node.key), ...inner] : []
  })
}

// 换了部分（目录整体换掉）时重新计算展开项，同一部分内换页只追加当前页的分组
watch(
  () => [options.value, props.current] as const,
  ([list, path], previous) => {
    const sameTree = previous?.[0] === list
    if (!trailOf(props.tree, path).length) {
      if (!sameTree) expanded.value = []
      return
    }
    const base = sameTree ? expanded.value : []
    expanded.value = [...new Set([...base, ...keysOf(list, path)])]
  },
  { immediate: true }
)

const shownExpanded = computed(() => {
  const text = pattern.value.trim().toLowerCase()
  return text ? matchedGroups(options.value, text) : expanded.value
})

function select(keys: (string | number)[], selected: (TreeOption | null)[]): void {
  const option = selected[0]
  const key = keys[0]
  if (typeof key === 'string' && option && !key.startsWith('group:')) emit('open', key)
}
</script>

<template>
  <div class="tree">
    <SearchInput v-model:value="pattern" size="small" :placeholder="t('devdocs.filter')" />
    <!-- 不用虚拟列表：标题过长时整棵树可以横向滚动（只在超出时出现滚动条）；
         折叠的分组不渲染子节点，篇数多时也不会卡。展开动画保持关闭，避免展开大分组时卡住 -->
    <div v-if="options.length" class="tree__scroll">
      <NTree
        class="tree__list"
        block-line
        expand-on-click
        :animated="false"
        :data="options"
        :pattern="pattern"
        :show-irrelevant-nodes="false"
        :selected-keys="current ? [current] : []"
        :expanded-keys="shownExpanded"
        @update:expanded-keys="(keys: string[]) => !pattern.trim() && (expanded = keys)"
        @update:selected-keys="select"
      />
    </div>
  </div>
</template>

<style scoped>
.tree {
  display: flex;
  flex-direction: column;
  gap: var(--nw-sp-2);
  min-width: 0;
  min-height: 0;
}

.tree__scroll {
  flex: 1;
  min-height: 0;
  overflow: auto;
}

/* 树按最长的标题定宽，超出侧栏时由外层横向滚动 */
.tree__list {
  width: max-content;
  min-width: 100%;
}

.tree__list :deep(.n-tree-node-content__text) {
  white-space: nowrap;
}
</style>
