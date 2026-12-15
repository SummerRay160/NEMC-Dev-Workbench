/** 市场与安装源子域出口：静态 GitHub 市场目录、直连 Release、本地侧载与图标缓存校验。 */
export {
  buildMarketSourceUrls,
  createMarketCacheStore,
  loadMarketCatalog,
  resolveMarketCatalogIcons,
  verifyEntrySignature,
  type MarketCacheFile
} from './catalog'
export {
  downloadAndVerifyPackage,
  parseGithubRepoRef,
  resolveGithubReleasePackage
} from './github-direct'
export { extractPluginArchiveToStage, inspectDevPluginDir, readManifestFromDir } from './sideload'
export {
  fallbackIconSpec,
  resolveAndCacheRemoteIcon,
  resolveLocalPackageIcon,
  resolveLocalViewIcon,
  validateIconMagicBytes
} from './icons'
