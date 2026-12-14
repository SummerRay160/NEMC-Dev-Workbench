/** studio-editor 资产子模块出口：工程文件扫描、统一资产包解析、字体与贴图叠层读取、RGBA 转 PNG 编码。 */
export { createAssetPackResolver, type AssetPackResolver } from './asset-pack-resolver'
export {
  mapWithConcurrency,
  parseEntityAnimationShortNames,
  parseEntityLinkDescription
} from './asset-pack-links'
export {
  parseTextureDimensions,
  readImageDimensionsFromFile,
  textureMimeType,
  toOwnedBytes
} from './assets.image-meta'
export { readGlyphSheets, readProjectTextures, scanProjectFonts } from './assets.fonts'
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
  hasSymlinkEscape,
  isBlockedExternalFile,
  isRealPathInsideDir,
  resolvePackRootForFile,
  scanProjectFiles,
  scanProjectUiAssets,
  type UiStarterTemplate
} from './assets.scan'
