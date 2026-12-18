<script setup lang="ts">
/**
 * 页面容器：主区独立滚动；aside 插槽为右侧检查器 (列宽同步过渡，主区平滑让位)；wide 时不限最大宽度。
 * fill 时内容区占满可视高度、主区不滚动，由页面自己决定哪一块滚动 (例如编辑页只滚动表单)。
 */
defineProps<{ fill?: boolean; wide?: boolean }>()
</script>

<template>
  <div
    class="page-layout"
    :class="{ 'has-aside': Boolean($slots.aside), 'is-fill': fill, 'is-wide': wide }"
  >
    <section class="page-layout__main">
      <div class="page-layout__inner"><slot /></div>
    </section>
    <div class="page-layout__aside-track" :aria-hidden="!$slots.aside">
      <Transition name="nw-aside-fade">
        <aside v-if="$slots.aside" class="page-layout__aside"><slot name="aside" /></aside>
      </Transition>
    </div>
  </div>
</template>

<style scoped>
.page-layout {
  flex: 1;
  min-height: 0;
  display: flex;
}

.page-layout__main {
  flex: 1 1 0;
  min-width: 0;
  min-height: 0;
  overflow-y: auto;
  padding: var(--nw-sp-5) var(--nw-sp-6) 96px;
}

.page-layout__inner {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--nw-sp-4);
  max-width: 1360px;
  margin: 0 auto;
}

.page-layout.is-fill .page-layout__main {
  overflow: hidden;
  padding-bottom: var(--nw-sp-5);
}

.page-layout.is-wide .page-layout__inner {
  max-width: none;
}

.page-layout.is-fill .page-layout__inner {
  height: 100%;
  grid-template-rows: minmax(0, 1fr);
}

/* 页面根节点多为单列网格：它的子项允许收缩到容器宽度，宽表格在自身内部滚动，不撑宽整页 */
.page-layout__inner > :deep(* > *) {
  min-width: 0;
}

/* 仅对右侧检查器轨道过渡 width，窗口缩放时主区 1:1 响应零延迟 */
.page-layout__aside-track {
  flex: none;
  width: 0;
  min-height: 0;
  overflow: hidden;
  transition: width var(--nw-dur-sider) var(--nw-ease-sider);
}

.page-layout.has-aside .page-layout__aside-track {
  width: var(--nw-inspector-w);
}

.page-layout__aside {
  width: var(--nw-inspector-w);
  height: 100%;
  min-height: 0;
  overflow-y: auto;
  background: var(--nw-bg-base);
  border-left: 1px solid var(--nw-border);
}

.nw-aside-fade-enter-active,
.nw-aside-fade-leave-active {
  transition: opacity var(--nw-dur-sider) var(--nw-ease-sider);
}

.nw-aside-fade-enter-from,
.nw-aside-fade-leave-to {
  opacity: 0;
}
</style>
