/** studio-editor 资产子模块出口：工程文件扫描、路径安全守卫、统一资产包解析、字体与贴图读取、RGBA 转 PNG 编码。 */
export { createAssetPackResolver, type AssetPackResolver } from './assets.pack-resolver'
export {
  mapWithConcurrency,
  parseEntityAnimationShortNames,
  parseEntityLinkDescription
} from './assets.pack-links'
export {
  parseTextureDimensions,
  readImageDimensionsFromFile,
  textureMimeType,
  toOwnedBytes
} from './assets.image-meta'
export { readGlyphSheets, readProjectTextures, scanProjectFonts } from './assets.fonts'
export {
  hasSymlinkEscape,
  hasUnsafePathSyntax,
  isBlockedExternalFile,
  isRealPathInsideDir,
  isRelativeContained
} from './assets.paths'
export {
  encodeRgbaToPng,
  encodeRgbaToPngAsync,
  encodeSceneRgbaToPngAsync,
  resolveRgbaDimensions
} from './assets.png'
export {
  classifyPackAsset,
  createStarterProjectFile,
  createStarterUiFile,
  defaultResourcePackRoot,
  resolvePackRootForFile,
  scanProjectFiles,
  scanProjectUiAssets,
  type UiStarterTemplate
} from './assets.scan'
