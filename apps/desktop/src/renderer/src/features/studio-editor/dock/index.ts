/** 编辑器停靠布局模块出口：导出面板容器、拖拽分割条与按域隔离的停靠布局组合式函数。 */
export { default as DockPanel } from './DockPanel.vue'
export { default as DockSplitter } from './DockSplitter.vue'
export {
  useDockLayout,
  useModelAnimDockLayout,
  type DockPanelId,
  type DockSlot,
  type ModelAnimDockPanelId
} from './use-dock-layout'
