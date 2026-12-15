/** 插件存储子域出口：路径解析、状态持久化、不可变版本目录、共享工具防覆写与私有 KV 存储。 */
export {
  isSafeRelSegment,
  isWithinPath,
  pluginDataDir,
  pluginPackageDir,
  PLUGINS_DIR,
  pluginVersionDir,
  resolvePluginStoragePaths,
  resolveSafeInside,
  type PluginStoragePaths
} from './paths'
export {
  createPluginsStateStore,
  type PersistedPluginRecord,
  type PluginsStateFile
} from './state.store'
export {
  backupPluginVersionDir,
  commitVersionDir,
  pruneOldVersions,
  resolvePluginRootDir,
  safeDeleteOrDefer,
  sweepPluginTmp
} from './versions'
export {
  commitSharedToolArchive,
  findInstalledSharedTool,
  listSharedToolsView,
  sha256File
} from './shared-tools'
export { createPluginKvStore, type PluginKvStore } from './kv-store'
