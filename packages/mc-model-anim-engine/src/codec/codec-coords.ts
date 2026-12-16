/** 编解码器共用的坐标换算、UP/DOWN UV 反转、枚举守卫与 JSON 收窄辅助函数。 */
import { readNumber, type JsonObject, asObject } from '@workbench/shared/jsonc'
import {
  CUBE_FACE_DIRS,
  DISPLAY_SLOT_IDS,
  type BoneChannel,
  type CubeFaceDir,
  type DisplaySlotId,
  type DisplayTransform,
  type InterpolationMode,
  type KeyframeDataPoint,
  type Vec2,
  type Vec3,
  type Vec4
} from '../ir'

export function cleanZero(n: number): number {
  return Object.is(n, -0) || Math.abs(n) === 0 ? 0 : n
}

export function deepClonePoint(dp: KeyframeDataPoint): KeyframeDataPoint {
  return dp.post ? { pre: [...dp.pre], post: [...dp.post] } : { pre: [...dp.pre] }
}

export function readVec2(val: unknown, fallback: Vec2 = [0, 0]): Vec2 {
  if (!Array.isArray(val) || val.length < 2) return fallback
  const x = readNumber(val[0]) ?? fallback[0]
  const y = readNumber(val[1]) ?? fallback[1]
  return [x, y]
}

export function readVec3(val: unknown, fallback: Vec3 = [0, 0, 0]): Vec3 {
  if (!Array.isArray(val) || val.length < 3) return fallback
  const x = readNumber(val[0]) ?? fallback[0]
  const y = readNumber(val[1]) ?? fallback[1]
  const z = readNumber(val[2]) ?? fallback[2]
  return [x, y, z]
}

export function readVec4(val: unknown, fallback: Vec4 = [0, 0, 0, 0]): Vec4 {
  if (!Array.isArray(val) || val.length < 4) return fallback
  return [
    readNumber(val[0]) ?? fallback[0],
    readNumber(val[1]) ?? fallback[1],
    readNumber(val[2]) ?? fallback[2],
    readNumber(val[3]) ?? fallback[3]
  ]
}

/** Bedrock 左手系枢轴与内部右手系互转（X 取反）。 */
export function invertBedrockPivot(p: Vec3): Vec3 {
  return [cleanZero(-p[0]), cleanZero(p[1]), cleanZero(p[2])]
}

/** Bedrock 与内部右手系旋转角互转（X、Y 取反，Z 不变）。 */
export function invertBedrockRotation(r: Vec3): Vec3 {
  return [cleanZero(-r[0]), cleanZero(-r[1]), cleanZero(r[2])]
}

/** Bedrock origin + size 转内部右手系 from/to。 */
export function bedrockOriginSizeToFromTo(
  origin: Vec3,
  size: Vec3
): { readonly from: Vec3; readonly to: Vec3 } {
  const fromX = cleanZero(-(origin[0] + size[0]))
  const toX = cleanZero(-origin[0])
  return {
    from: [fromX, cleanZero(origin[1]), cleanZero(origin[2])],
    to: [toX, cleanZero(origin[1] + size[1]), cleanZero(origin[2] + size[2])]
  }
}

/** 内部右手系 from/to 转 Bedrock origin + size。 */
export function fromToToBedrockOriginSize(
  from: Vec3,
  to: Vec3
): { readonly origin: Vec3; readonly size: Vec3 } {
  const size: Vec3 = [
    cleanZero(to[0] - from[0]),
    cleanZero(to[1] - from[1]),
    cleanZero(to[2] - from[2])
  ]
  const origin: Vec3 = [cleanZero(-(from[0] + size[0])), cleanZero(from[1]), cleanZero(from[2])]
  return { origin, size }
}

/** Bedrock Per-Face UV 读入内部 [u1, v1, u2, v2]（up/down 面反转）。 */
export function bedrockFaceUvToInternal(face: CubeFaceDir, uv: Vec2, uvSize: Vec2): Vec4 {
  if (face === 'up' || face === 'down') {
    return [uv[0] + uvSize[0], uv[1] + uvSize[1], uv[0], uv[1]]
  }
  return [uv[0], uv[1], uv[0] + uvSize[0], uv[1] + uvSize[1]]
}

/** 内部 [u1, v1, u2, v2] 导出为 Bedrock Per-Face uv + uv_size（up/down 面反转）。 */
export function internalFaceUvToBedrock(
  face: CubeFaceDir,
  rect: Vec4
): { readonly uv: Vec2; readonly uv_size: Vec2 } {
  if (face === 'up' || face === 'down') {
    return {
      uv: [rect[2], rect[3]],
      uv_size: [rect[0] - rect[2], rect[1] - rect[3]]
    }
  }
  return {
    uv: [rect[0], rect[1]],
    uv_size: [rect[2] - rect[0], rect[3] - rect[1]]
  }
}

export function normalizeUvRotation(val: unknown): 0 | 90 | 180 | 270 {
  const n = readNumber(val) ?? 0
  const mod = (((Math.round(n / 90) * 90) % 360) + 360) % 360
  if (mod === 90 || mod === 180 || mod === 270) return mod
  return 0
}

const CUBE_FACE_DIR_SET = new Set<string>(CUBE_FACE_DIRS)

export function parseCubeFaceDir(val: unknown): CubeFaceDir | undefined {
  return typeof val === 'string' && CUBE_FACE_DIR_SET.has(val) ? (val as CubeFaceDir) : undefined
}

export function parseInterpolationMode(
  val: unknown,
  fallback: InterpolationMode = 'linear'
): InterpolationMode {
  if (val === 'linear' || val === 'catmullrom' || val === 'bezier' || val === 'step') return val
  return fallback
}

export function parseBoneChannel(val: unknown): BoneChannel | undefined {
  return val === 'position' || val === 'rotation' || val === 'scale' ? val : undefined
}

export function decodeDisplaySlotsMap(
  raw: JsonObject | null
): Partial<Record<DisplaySlotId, DisplayTransform>> {
  if (!raw) return {}
  const out: Partial<Record<DisplaySlotId, DisplayTransform>> = {}
  for (const slot of DISPLAY_SLOT_IDS) {
    const entry = asObject(raw[slot])
    if (!entry) continue
    out[slot] = {
      rotation: readVec3(entry['rotation'], [0, 0, 0]),
      translation: readVec3(entry['translation'], [0, 0, 0]),
      scale: readVec3(entry['scale'], [1, 1, 1]),
      ...(typeof entry['mirror'] === 'boolean' ? { mirror: entry['mirror'] } : {}),
      ...(typeof entry['fit_to_frame'] === 'boolean' ? { fitToFrame: entry['fit_to_frame'] } : {})
    }
  }
  return out
}

export function encodeDisplaySlotsMap(
  slots: Partial<Record<DisplaySlotId, DisplayTransform>>
): Record<string, Record<string, unknown>> {
  const out: Record<string, Record<string, unknown>> = {}
  for (const slot of DISPLAY_SLOT_IDS) {
    const t = slots[slot]
    if (!t) continue
    const entry: Record<string, unknown> = {
      rotation: [...t.rotation],
      translation: [...t.translation],
      scale: [...t.scale]
    }
    if (t.mirror !== undefined) entry['mirror'] = t.mirror
    if (t.fitToFrame !== undefined) entry['fit_to_frame'] = t.fitToFrame
    out[slot] = entry
  }
  return out
}

export function generateDeterministicId(prefix: string, index: number): string {
  return `${prefix}-${index}`
}
