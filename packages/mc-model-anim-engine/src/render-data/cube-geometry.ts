/** 纯 TypeScript Cube 几何数据构建（24 顶点/禁用面剔除/连续面合并分组/origin 归零/Box & Per-Face UV）。 */
import {
  CUBE_FACE_DIRS,
  type CubeFaceDir,
  type UvRotationAngle,
  type Vec2,
  type Vec3,
  type Vec4
} from '../ir'
import { computeBoxFacePixelRects, insetAndNormalizeRect, rotateFaceUvCorners } from '../math'
import type { ModelFormatProfile } from '../profile'

interface CubeFaceFlipbookInfo {
  readonly frameIndex: number
  readonly frameCount: number
}

export interface CubeGeometryOptions {
  readonly profile?: Pick<ModelFormatProfile, 'boxUvFloatSize'> &
    Partial<Pick<ModelFormatProfile, 'perTextureUvSize'>>
  readonly boxUvFloatSize?: boolean
  readonly textureWidth: number
  readonly textureHeight: number
  readonly uvSizeByTextureId?: Readonly<Record<string, Vec2>>
  readonly viewMode?: string
  readonly groupInflate?: number
  readonly frameIndex?: number
  readonly frameCount?: number
  readonly flipbookByTextureId?: Readonly<Record<string, CubeFaceFlipbookInfo>>
  readonly highlightLevel?: 0 | 1 | 2
}

export interface CubeFaceGroup {
  readonly start: number
  readonly count: number
  readonly materialIndex: number
  readonly textureId: string | null
  readonly faceDir: CubeFaceDir
  readonly usesFallbackUv: boolean
}

export interface CubeGeometryData {
  readonly positions: Float32Array
  readonly normals: Float32Array
  readonly uvs: Float32Array
  readonly indices: Uint16Array
  readonly highlight: Uint8Array
  readonly groups: readonly CubeFaceGroup[]
  readonly triToFaceDir: readonly CubeFaceDir[]
  readonly wireframePositions: Float32Array
}

interface CubeFaceInput {
  readonly uv: Vec4
  readonly rotation?: UvRotationAngle
  readonly textureId: string | null
  readonly enabled?: boolean
}

interface CubeGeometryInput {
  readonly from: Vec3
  readonly to: Vec3
  readonly origin: Vec3
  readonly inflate: number
  readonly stretch: Vec3
  readonly boxUv: boolean
  readonly uvOffset: Vec2
  readonly mirrorUv: boolean
  readonly faces: Readonly<Record<CubeFaceDir, CubeFaceInput>>
}

type CornerPick = readonly [0 | 1, 0 | 1, 0 | 1]

interface FaceTemplate {
  readonly dir: CubeFaceDir
  readonly normal: Vec3
  readonly corners: readonly [CornerPick, CornerPick, CornerPick, CornerPick]
}

// 顶点的四角顺序固定为 [TL, TR, BL, BR]，与 rotateFaceUvCorners 严格对齐
const FACE_TEMPLATES: readonly FaceTemplate[] = [
  {
    dir: 'east',
    normal: [1, 0, 0],
    corners: [
      [1, 1, 1],
      [1, 1, 0],
      [1, 0, 1],
      [1, 0, 0]
    ]
  },
  {
    dir: 'west',
    normal: [-1, 0, 0],
    corners: [
      [0, 1, 0],
      [0, 1, 1],
      [0, 0, 0],
      [0, 0, 1]
    ]
  },
  {
    dir: 'up',
    normal: [0, 1, 0],
    corners: [
      [0, 1, 0],
      [1, 1, 0],
      [0, 1, 1],
      [1, 1, 1]
    ]
  },
  {
    dir: 'down',
    normal: [0, -1, 0],
    corners: [
      [0, 0, 1],
      [1, 0, 1],
      [0, 0, 0],
      [1, 0, 0]
    ]
  },
  {
    dir: 'south',
    normal: [0, 0, 1],
    corners: [
      [0, 1, 1],
      [1, 1, 1],
      [0, 0, 1],
      [1, 0, 1]
    ]
  },
  {
    dir: 'north',
    normal: [0, 0, -1],
    corners: [
      [1, 1, 0],
      [0, 1, 0],
      [1, 0, 0],
      [0, 0, 0]
    ]
  }
]

const ZERO_THICKNESS_EPSILON = 0.001
const UV_AREA_EPSILON = 1e-6

const FALLBACK_UNIT_UV_CORNERS: readonly [Vec2, Vec2, Vec2, Vec2] = [
  [0, 1],
  [1, 1],
  [0, 0],
  [1, 0]
]

interface CubeBounds {
  readonly xs: readonly [number, number]
  readonly ys: readonly [number, number]
  readonly zs: readonly [number, number]
}

const finOr = (v: number | undefined, fb: number): number =>
  v !== undefined && Number.isFinite(v) ? v : fb

function resolveBounds(cube: CubeGeometryInput, groupInflate: number): CubeBounds {
  const totalInflate = finOr(cube.inflate, 0) + finOr(groupInflate, 0)
  const axes: [number, number][] = []
  for (let i = 0; i < 3; i++) {
    const lf = finOr(cube.from[i], 0) - finOr(cube.origin[i], 0)
    let lt = finOr(cube.to[i], 0) - finOr(cube.origin[i], 0)
    if (lf === lt) lt += ZERO_THICKNESS_EPSILON
    const center = (lf + lt) * 0.5
    const half = ((lt - lf) * 0.5 + totalInflate) * finOr(cube.stretch[i], 1)
    axes.push([center - half, center + half])
  }
  return {
    xs: axes[0] ?? [0, 0],
    ys: axes[1] ?? [0, 0],
    zs: axes[2] ?? [0, 0]
  }
}

function applyFlipbookV(vUp: number, frameIndex: number, frameCount: number): number {
  if (frameCount <= 1) return vUp
  const clamped = ((frameIndex % frameCount) + frameCount) % frameCount
  return 1 - (clamped + (1 - vUp)) / frameCount
}

function resolveFaceFlipbook(
  texId: string | null,
  options: CubeGeometryOptions
): CubeFaceFlipbookInfo {
  const entry = texId ? options.flipbookByTextureId?.[texId] : undefined
  return {
    frameIndex: entry?.frameIndex ?? options.frameIndex ?? 0,
    frameCount: entry?.frameCount ?? options.frameCount ?? 1
  }
}

function resolveFaceTexSize(texId: string | null, options: CubeGeometryOptions): Vec2 {
  const usePerTex = options.profile?.perTextureUvSize === true && options.viewMode !== 'uv'
  if (usePerTex && texId) {
    const custom = options.uvSizeByTextureId?.[texId]
    if (custom) return [Math.max(1, finOr(custom[0], 1)), Math.max(1, finOr(custom[1], 1))]
  }
  return [Math.max(1, finOr(options.textureWidth, 1)), Math.max(1, finOr(options.textureHeight, 1))]
}

function faceUvCorners(ctx: {
  readonly cube: CubeGeometryInput
  readonly dir: CubeFaceDir
  readonly boxRects: Readonly<Record<CubeFaceDir, Vec4>> | null
  readonly options: CubeGeometryOptions
}): { readonly corners: readonly [Vec2, Vec2, Vec2, Vec2]; readonly usesFallbackUv: boolean } {
  const { cube, dir, boxRects, options } = ctx
  const face = cube.faces[dir]
  const fb = resolveFaceFlipbook(face.textureId, options)
  const faceTexSize = resolveFaceTexSize(face.textureId, options)
  if (boxRects) {
    const r = insetAndNormalizeRect(boxRects[dir], faceTexSize)
    const vTop = applyFlipbookV(1 - r[1], fb.frameIndex, fb.frameCount)
    const vBottom = applyFlipbookV(1 - r[3], fb.frameIndex, fb.frameCount)
    return {
      usesFallbackUv: false,
      corners: [
        [r[0], vTop],
        [r[2], vTop],
        [r[0], vBottom],
        [r[2], vBottom]
      ]
    }
  }
  const hasValidUv =
    Math.abs(face.uv[2] - face.uv[0]) > UV_AREA_EPSILON &&
    Math.abs(face.uv[3] - face.uv[1]) > UV_AREA_EPSILON
  if (!hasValidUv) {
    return { usesFallbackUv: true, corners: FALLBACK_UNIT_UV_CORNERS }
  }
  const rotated = rotateFaceUvCorners(face.uv, face.rotation ?? 0, faceTexSize)
  if (fb.frameCount <= 1) return { usesFallbackUv: false, corners: rotated }
  return {
    usesFallbackUv: false,
    corners: [
      [rotated[0][0], applyFlipbookV(rotated[0][1], fb.frameIndex, fb.frameCount)],
      [rotated[1][0], applyFlipbookV(rotated[1][1], fb.frameIndex, fb.frameCount)],
      [rotated[2][0], applyFlipbookV(rotated[2][1], fb.frameIndex, fb.frameCount)],
      [rotated[3][0], applyFlipbookV(rotated[3][1], fb.frameIndex, fb.frameCount)]
    ]
  }
}

const WIREFRAME_EDGE_PAIRS: readonly (readonly [number, number])[] = [
  [0, 1],
  [1, 2],
  [2, 3],
  [3, 0],
  [4, 5],
  [5, 6],
  [6, 7],
  [7, 4],
  [0, 4],
  [1, 5],
  [2, 6],
  [3, 7]
]

function buildWireframeEdges(bounds: CubeBounds): Float32Array {
  const [x0, x1] = bounds.xs
  const [y0, y1] = bounds.ys
  const [z0, z1] = bounds.zs
  const pts: readonly Vec3[] = [
    [x0, y0, z0],
    [x1, y0, z0],
    [x1, y0, z1],
    [x0, y0, z1],
    [x0, y1, z0],
    [x1, y1, z0],
    [x1, y1, z1],
    [x0, y1, z1]
  ]
  const out = new Float32Array(72)
  WIREFRAME_EDGE_PAIRS.forEach(([aIdx, bIdx], i) => {
    out.set(pts[aIdx] ?? [0, 0, 0], i * 6)
    out.set(pts[bIdx] ?? [0, 0, 0], i * 6 + 3)
  })
  return out
}

interface CubeBuffers {
  readonly positions: Float32Array
  readonly normals: Float32Array
  readonly uvs: Float32Array
  readonly indices: number[]
  readonly triToFaceDir: CubeFaceDir[]
  readonly groups: CubeFaceGroup[]
  readonly texToMat: Map<string, number>
}

function appendFaceGroup(
  buf: CubeBuffers,
  info: {
    readonly start: number
    readonly textureId: string | null
    readonly faceDir: CubeFaceDir
    readonly usesFallbackUv: boolean
  }
): void {
  const last = buf.groups[buf.groups.length - 1]
  if (last && last.textureId === info.textureId && last.usesFallbackUv === info.usesFallbackUv) {
    buf.groups[buf.groups.length - 1] = { ...last, count: last.count + 6 }
    return
  }
  const matKey = `${info.textureId ?? '__default__'}\0${info.usesFallbackUv ? '1' : '0'}`
  let matIdx = buf.texToMat.get(matKey)
  if (matIdx === undefined) {
    matIdx = buf.texToMat.size
    buf.texToMat.set(matKey, matIdx)
  }
  buf.groups.push({
    start: info.start,
    count: 6,
    materialIndex: matIdx,
    textureId: info.textureId,
    faceDir: info.faceDir,
    usesFallbackUv: info.usesFallbackUv
  })
}

function writeCubeFace(
  buf: CubeBuffers,
  fIdx: number,
  params: {
    readonly cube: CubeGeometryInput
    readonly bounds: CubeBounds
    readonly boxRects: Readonly<Record<CubeFaceDir, Vec4>> | null
    readonly options: CubeGeometryOptions
  }
): void {
  const tpl = FACE_TEMPLATES[fIdx]
  if (!tpl) return
  const baseV = fIdx * 4
  const { corners: faceUvs, usesFallbackUv } = faceUvCorners({
    cube: params.cube,
    dir: tpl.dir,
    boxRects: params.boxRects,
    options: params.options
  })
  for (let c = 0; c < 4; c++) {
    const pick = tpl.corners[c] ?? [0, 0, 0]
    const uv = faceUvs[c] ?? [0, 0]
    const vOff = (baseV + c) * 3
    const uvOff = (baseV + c) * 2
    buf.positions[vOff] = params.bounds.xs[pick[0]]
    buf.positions[vOff + 1] = params.bounds.ys[pick[1]]
    buf.positions[vOff + 2] = params.bounds.zs[pick[2]]
    buf.normals[vOff] = tpl.normal[0]
    buf.normals[vOff + 1] = tpl.normal[1]
    buf.normals[vOff + 2] = tpl.normal[2]
    buf.uvs[uvOff] = uv[0]
    buf.uvs[uvOff + 1] = uv[1]
  }
  const face = params.cube.faces[CUBE_FACE_DIRS[fIdx] ?? tpl.dir]
  if (face.enabled === false) return
  const start = buf.indices.length
  buf.indices.push(baseV, baseV + 2, baseV + 1, baseV + 2, baseV + 3, baseV + 1)
  buf.triToFaceDir.push(tpl.dir, tpl.dir)
  appendFaceGroup(buf, {
    start,
    textureId: face.textureId,
    faceDir: tpl.dir,
    usesFallbackUv
  })
}

/** 构建与渲染框架无关的 Cube 几何、UV、面方向映射与连续材质分组缓冲。 */
export function buildCubeGeometryData(
  cube: CubeGeometryInput,
  options: CubeGeometryOptions
): CubeGeometryData {
  const buf: CubeBuffers = {
    positions: new Float32Array(72),
    normals: new Float32Array(72),
    uvs: new Float32Array(48),
    indices: [],
    triToFaceDir: [],
    groups: [],
    texToMat: new Map<string, number>()
  }
  const highlight = new Uint8Array(24)
  highlight.fill(options.highlightLevel ?? 0)
  const bounds = resolveBounds(cube, options.groupInflate ?? 0)
  const rawSize: Vec3 = [
    finOr(cube.to[0], 0) - finOr(cube.from[0], 0),
    finOr(cube.to[1], 0) - finOr(cube.from[1], 0),
    finOr(cube.to[2], 0) - finOr(cube.from[2], 0)
  ]
  const safeUvOffset: Vec2 = [finOr(cube.uvOffset[0], 0), finOr(cube.uvOffset[1], 0)]
  const boxUvFloatSize = options.boxUvFloatSize ?? options.profile?.boxUvFloatSize ?? false
  const boxRects = cube.boxUv
    ? computeBoxFacePixelRects(rawSize, safeUvOffset, {
        mirrorUv: cube.mirrorUv,
        boxUvFloatSize
      })
    : null

  for (let fIdx = 0; fIdx < FACE_TEMPLATES.length; fIdx++) {
    writeCubeFace(buf, fIdx, { cube, bounds, boxRects, options })
  }
  return {
    positions: buf.positions,
    normals: buf.normals,
    uvs: buf.uvs,
    indices: new Uint16Array(buf.indices),
    highlight,
    groups: buf.groups,
    triToFaceDir: buf.triToFaceDir,
    wireframePositions: buildWireframeEdges(bounds)
  }
}
