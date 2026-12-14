/** 净室程序化兜底棋盘格纹理生成器：无外部资产与全局可变单例，专供材质工厂按实例持有与销毁。 */
import * as THREE from 'three'

const LIGHT_CELL_RGBA = [216, 221, 230, 255] as const
const DARK_CELL_RGBA = [194, 201, 214, 255] as const

/** 生成指定边长的 RGBA 棋盘格像素缓冲（所有像素 Alpha 恒为 255）。 */
export function createProceduralFallbackTextureData(size = 16): Uint8Array {
  const safeSize = Math.max(2, Math.trunc(size))
  const cellSize = Math.max(1, Math.floor(safeSize / 4))
  const rgba = new Uint8Array(safeSize * safeSize * 4)
  for (let y = 0; y < safeSize; y++) {
    const cy = Math.floor(y / cellSize)
    for (let x = 0; x < safeSize; x++) {
      const cx = Math.floor(x / cellSize)
      const px = (cx + cy) % 2 === 0 ? LIGHT_CELL_RGBA : DARK_CELL_RGBA
      const offset = (y * safeSize + x) * 4
      rgba[offset] = px[0]
      rgba[offset + 1] = px[1]
      rgba[offset + 2] = px[2]
      rgba[offset + 3] = px[3]
    }
  }
  return rgba
}

/** 创建独立拥有的最近邻采样 SRGB 棋盘格 DataTexture，由调用方负责释放。 */
export function createProceduralFallbackTexture(size = 16): THREE.DataTexture {
  const safeSize = Math.max(2, Math.trunc(size))
  const data = createProceduralFallbackTextureData(safeSize)
  const texture = new THREE.DataTexture(
    data,
    safeSize,
    safeSize,
    THREE.RGBAFormat,
    THREE.UnsignedByteType
  )
  texture.magFilter = THREE.NearestFilter
  texture.minFilter = THREE.NearestFilter
  texture.wrapS = THREE.RepeatWrapping
  texture.wrapT = THREE.RepeatWrapping
  texture.colorSpace = THREE.SRGBColorSpace
  texture.flipY = true
  texture.generateMipmaps = false
  texture.needsUpdate = true
  return texture
}
