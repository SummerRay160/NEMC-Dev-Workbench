/** Box UV 六面展开、mirrorUv 镜像、符号感知 1/64 防溢色内缩与 Per-Face UV 旋转数学。 */
import type { CubeFaceDir, UvRotationAngle, Vec2, Vec3, Vec4 } from '../ir'

export interface BoxUvOptions {
  readonly textureWidth: number
  readonly textureHeight: number
  readonly mirrorUv: boolean
  readonly boxUvFloatSize: boolean
  readonly inset?: number
}

const DEFAULT_UV_INSET = 1 / 64
const BOX_UV_FLOOR_EPSILON = 1e-7

function floorBoxAxis(v: number): number {
  return Math.floor(v + BOX_UV_FLOOR_EPSILON)
}

function rawBoxFaceRects(
  size: Vec3,
  uvOffset: Vec2,
  floatSize: boolean
): Record<CubeFaceDir, Vec4> {
  const w = floatSize ? size[0] : floorBoxAxis(size[0])
  const h = floatSize ? size[1] : floorBoxAxis(size[1])
  const d = floatSize ? size[2] : floorBoxAxis(size[2])
  const [u0, v0] = uvOffset
  return {
    east: [u0, v0 + d, u0 + d, v0 + d + h],
    west: [u0 + d + w, v0 + d, u0 + 2 * d + w, v0 + d + h],
    up: [u0 + d + w, v0 + d, u0 + d, v0],
    down: [u0 + d + 2 * w, v0, u0 + d + w, v0 + d],
    south: [u0 + 2 * d + w, v0 + d, u0 + 2 * d + 2 * w, v0 + d + h],
    north: [u0 + d, v0 + d, u0 + d + w, v0 + d + h]
  }
}

/** 计算 Box UV 像素空间六面矩形 [u1, v1, u2, v2]（包含 mirrorUv 东西互换与水平翻转）。 */
export function computeBoxFacePixelRects(
  size: Vec3,
  uvOffset: Vec2,
  options: { readonly mirrorUv: boolean; readonly boxUvFloatSize: boolean }
): Record<CubeFaceDir, Vec4> {
  const rects = rawBoxFaceRects(size, uvOffset, options.boxUvFloatSize)
  if (!options.mirrorUv) return rects
  const flipU = (r: Vec4): Vec4 => [r[2], r[1], r[0], r[3]]
  return {
    east: flipU(rects.west),
    west: flipU(rects.east),
    up: flipU(rects.up),
    down: flipU(rects.down),
    south: flipU(rects.south),
    north: flipU(rects.north)
  }
}

/** 对矩形 UV 施加符号感知防溢色内缩并归一化至 [0,1]（V 朝下转 WebGL V 朝上时按需反转）。 */
export function insetAndNormalizeRect(rect: Vec4, texSize: Vec2, inset = DEFAULT_UV_INSET): Vec4 {
  const [u1, v1, u2, v2] = rect
  const texW = Math.max(1, texSize[0])
  const texH = Math.max(1, texSize[1])
  const du = u1 === u2 ? 0 : Math.sign(u2 - u1) * inset
  const dv = v1 === v2 ? 0 : Math.sign(v2 - v1) * inset
  return [(u1 + du) / texW, (v1 + dv) / texH, (u2 - du) / texW, (v2 - dv) / texH]
}

/** 计算 Box UV 六面归一化防溢色矩形 [u1n, v1n, u2n, v2n]。 */
export function computeBoxFaceUvs(
  size: Vec3,
  uvOffset: Vec2,
  options: BoxUvOptions
): Record<CubeFaceDir, Vec4> {
  const rects = computeBoxFacePixelRects(size, uvOffset, options)
  const inset = options.inset ?? DEFAULT_UV_INSET
  const texSize: Vec2 = [options.textureWidth, options.textureHeight]
  return {
    east: insetAndNormalizeRect(rects.east, texSize, inset),
    west: insetAndNormalizeRect(rects.west, texSize, inset),
    up: insetAndNormalizeRect(rects.up, texSize, inset),
    down: insetAndNormalizeRect(rects.down, texSize, inset),
    south: insetAndNormalizeRect(rects.south, texSize, inset),
    north: insetAndNormalizeRect(rects.north, texSize, inset)
  }
}

/** 将矩形 UV 按 0/90/180/270 度顺时针旋转，返回左上、右上、左下、右下四角归一化纹理坐标（WebGL V 朝上）。 */
export function rotateFaceUvCorners(
  uv: Vec4,
  rotation: UvRotationAngle,
  texSize: Vec2
): readonly [Vec2, Vec2, Vec2, Vec2] {
  const texW = Math.max(1, texSize[0])
  const texH = Math.max(1, texSize[1])
  const u1 = uv[0] / texW
  const v1 = 1 - uv[1] / texH
  const u2 = uv[2] / texW
  const v2 = 1 - uv[3] / texH
  let corners: readonly [Vec2, Vec2, Vec2, Vec2] = [
    [u1, v1],
    [u2, v1],
    [u1, v2],
    [u2, v2]
  ]
  const steps = (((rotation / 90) % 4) + 4) % 4
  for (let s = 0; s < steps; s++) {
    corners = [corners[2], corners[0], corners[3], corners[1]]
  }
  return corners
}
