/** Java Block/Item JSON 编码器，含 texture_size UV 缩放、inflate 烘焙与 1.21.11+ 多轴旋转。 */
import { format } from '@workbench/shared/jsonc'
import {
  CUBE_FACE_DIRS,
  type CubeFaceUv,
  type CubeNode,
  type SceneDocument,
  type Vec2
} from '../../ir'
import { cleanZero, encodeDisplaySlotsMap } from '../codec-coords'
import type { CodecEncodeOptions, CodecEncodeResult } from '../types'

const NUM_TO_SHADE_DIR: readonly string[] = ['up', 'down', 'east', 'west', 'south', 'north']

function findSingleRotationAxis(c: CubeNode): {
  readonly axis: 'x' | 'y' | 'z'
  readonly angle: number
} {
  const [rx, ry, rz] = c.rotation
  if (rx !== 0) return { axis: 'x', angle: rx }
  if (ry !== 0) return { axis: 'y', angle: ry }
  return { axis: 'z', angle: rz }
}

function encodeJavaRotation(c: CubeNode): Record<string, unknown> | undefined {
  const [rx, ry, rz] = c.rotation
  const nonZero = Number(rx !== 0) + Number(ry !== 0) + Number(rz !== 0)
  const over45 = Math.abs(rx) > 45 || Math.abs(ry) > 45 || Math.abs(rz) > 45
  const rescaleField = c.rescale ? { rescale: true } : {}
  if (nonZero > 1 || over45) {
    return { origin: [...c.origin], x: rx, y: ry, z: rz, ...rescaleField }
  }
  if (nonZero === 1) {
    const single = findSingleRotationAxis(c)
    return { origin: [...c.origin], axis: single.axis, angle: single.angle, ...rescaleField }
  }
  return c.rescale ? { origin: [...c.origin], axis: 'y', angle: 0, rescale: true } : undefined
}

function encodeJavaFace(f: CubeFaceUv, texSize: Vec2): Record<string, unknown> {
  const [texW, texH] = texSize
  const texStr = f.textureId
    ? f.textureId.startsWith('#')
      ? f.textureId
      : `#${f.textureId}`
    : '#missing'
  return {
    uv: [
      cleanZero((f.uv[0] * 16) / texW),
      cleanZero((f.uv[1] * 16) / texH),
      cleanZero((f.uv[2] * 16) / texW),
      cleanZero((f.uv[3] * 16) / texH)
    ],
    texture: texStr,
    ...(f.rotation !== 0 ? { rotation: f.rotation } : {}),
    ...(f.cullface ? { cullface: f.cullface } : {}),
    ...(f.tintIndex !== undefined ? { tintindex: f.tintIndex } : {})
  }
}

function resolveShadeOverride(val: number | null | undefined): string | number | undefined {
  if (val === undefined || val === null) return undefined
  return NUM_TO_SHADE_DIR[val] ?? val
}

function encodeJavaCubeElement(c: CubeNode, texSize: Vec2): Record<string, unknown> {
  const faces: Record<string, unknown> = {}
  for (const dir of CUBE_FACE_DIRS) {
    const f = c.faces[dir]
    if (f.enabled !== false) faces[dir] = encodeJavaFace(f, texSize)
  }
  const rot = encodeJavaRotation(c)
  const inf = c.inflate
  const shadeDir = resolveShadeOverride(c.shadeDirectionOverride)
  const hasLightEmission = c.lightEmission !== undefined && c.lightEmission !== 0
  return {
    from: [cleanZero(c.from[0] - inf), cleanZero(c.from[1] - inf), cleanZero(c.from[2] - inf)],
    to: [cleanZero(c.to[0] + inf), cleanZero(c.to[1] + inf), cleanZero(c.to[2] + inf)],
    faces,
    ...(rot ? { rotation: rot } : {}),
    ...(c.shade === false ? { shade: false } : {}),
    ...(hasLightEmission ? { light_emission: c.lightEmission } : {}),
    ...(shadeDir !== undefined ? { shade_direction_override: shadeDir } : {})
  }
}

/** 序列化场景文档为 Java Block/Item JSON。 */
export function encodeJavaBlock(
  doc: SceneDocument,
  _options: CodecEncodeOptions = {}
): CodecEncodeResult {
  const texW = Math.max(1, doc.textureWidth)
  const texH = Math.max(1, doc.textureHeight)
  const out: Record<string, unknown> = {}
  if (doc.parentModelId) out['parent'] = doc.parentModelId
  if (!doc.ambientOcclusion) out['ambientocclusion'] = false
  if (doc.frontGuiLight) out['gui_light'] = 'front'
  if (texW !== 16 || texH !== 16) out['texture_size'] = [texW, texH]
  if (doc.textures.length > 0) {
    out['textures'] = Object.fromEntries(doc.textures.map((t) => [t.id, t.relativePath || t.path]))
  }
  const elements = Object.values(doc.nodes)
    .filter((n): n is CubeNode => n.kind === 'cube')
    .map((c) => encodeJavaCubeElement(c, [texW, texH]))
  if (elements.length > 0) out['elements'] = elements
  const display = encodeDisplaySlotsMap(doc.displaySlots)
  if (Object.keys(display).length > 0) out['display'] = display
  if (doc.overrides && doc.overrides.length > 0) out['overrides'] = doc.overrides
  return { text: `${format(out, '')}\n`, diagnostics: [] }
}
