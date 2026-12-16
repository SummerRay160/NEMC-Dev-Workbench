/** 插件渲染进程共享业务域：导出统一视图宿主、声明式与沙箱宿主、面板状态加载器与 IPC 适配器。 */
export { pluginsApi } from './plugins-api'
export { default as DeclarativePluginView } from './DeclarativePluginView.vue'
export { default as PluginSandboxFrame } from './PluginSandboxFrame.vue'
export { default as PluginViewHost } from './PluginViewHost.vue'
export { usePluginViewPanel } from './use-plugin-view-panel'
