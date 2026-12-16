/** 测试存档：记录、启动与停止、动态重载、快照与复制、删除。 */
export { exitReason } from './saves.exit'
export { removeSave, removeSaveFiles } from './saves.files'
export { savesRoutes } from './saves.ipc'
export { readRuntimePlugins, restoreOptionsTxt } from './saves.plugins'
export { createSavesService } from './saves.service'
