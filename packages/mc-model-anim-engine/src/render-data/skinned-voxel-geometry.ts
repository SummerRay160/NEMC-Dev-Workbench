/** 细分化体素蒙皮网格构建器：支持动态包围盒、旋转主轴细分、角点焊接、降序权重与外衣环平面对齐。 */
import {
  CUBE_FACE_DIRS,
  type CubeFaceDir,
  type CubeNode,
  type EulerOrder,
  type Mat4Tuple,
  type Vec2,
  type Vec3,
  type Vec4
} from '../ir'
import {
  computeBoxFacePixelRects,
  insetAndNormalizeRect,
  mat4FromQuat,
  mat4Multiply,
  mat4TransformDirection,
  mat4TransformPoint,
  quatFromEuler,
  rotateFaceUvCorners,
  vec3Normalize,
  vec3Sub
} from '../math'
import type { ModelFormatProfile } from '../profile'
import type { CubeFaceGroup, CubeGeometryOptions } from './cube-geometry'
import {
  sortAndNormalizeVertexSkinWeights,
  type DqsRigBindingSpec,
  type DqsSkinPlan,
  type SkinnedVoxelMeshData
} from './dqs-skinning'

export type { DqsSkinPlan }

export interface SkinnedVoxelBuildOptions extends Omit<CubeGeometryOptions, 'profile'> {
  readonly profile?: Pick<ModelFormatProfile, 'boxUvFloatSize'> &
    Partial<Pick<ModelFormatProfile, 'perTextureUvSize' | 'eulerOrder'>>
  readonly eulerOrder?: EulerOrder
  readonly parentOrigin?: Vec3
  readonly parentBindWorldMatrix?: Mat4Tuple
  readonly rotateCubes?: boolean
  readonly ringCountOverride?: 6 | 7 | 8
}

export type SkinnedCubeInput = Omit<
  CubeNode,
  'kind' | 'id' | 'name' | 'parentId' | 'visible' | 'locked' | 'export' | 'colorIndex'
>

type CornerPick = readonly [0 | 1, 0 | 1, 0 | 1]
type FaceQuadUvs = readonly [Vec2, Vec2, Vec2, Vec2]
type LocalBoxAxes = readonly [Vec2, Vec2, Vec2]
interface WeldedCorner {
  readonly pos: Vec3
  readonly indices: readonly [number, number, number, number]
  readonly weights: readonly [number, number, number, number]
}
interface MeshBuildBuffers {
  readonly positions: number[]
  readonly normals: number[]
  readonly uvs: number[]
  readonly skinIndices: number[]
  readonly skinWeights: number[]
  readonly indices: number[]
  readonly triToFaceDir: CubeFaceDir[]
  readonly groups: CubeFaceGroup[]
  readonly texToMat: Map<string, number>
}
interface SubdivDrawCtx {
  readonly options: SkinnedVoxelBuildOptions
  readonly welded: readonly WeldedCorner[]
  readonly tStops: readonly number[]
  readonly subdivAxis: 0 | 1 | 2
  readonly bindMat: Mat4Tuple
}

// 与 CUBE_FACE_DIRS 顺序一致的八进制角点码（[TL,TR,BL,BR] 各占 3 bit）与面法线
const FACE_OCT_CODES = [0o7654, 0o2301, 0o2637, 0o1504, 0o3715, 0o6240] as const
const FACE_NORMALS_FLAT = [1, 0, 0, -1, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 1, 0, 0, -1] as const
const FALLBACK_UVS: FaceQuadUvs = [
  [0, 1],
  [1, 1],
  [0, 0],
  [1, 0]
]
const faceNormal = (fIdx: number): Vec3 => [
  FACE_NORMALS_FLAT[fIdx * 3]!,
  FACE_NORMALS_FLAT[fIdx * 3 + 1]!,
  FACE_NORMALS_FLAT[fIdx * 3 + 2]!
]
const bit3 = (c: number): CornerPick => [
  ((c >> 2) & 1) as 0 | 1,
  ((c >> 1) & 1) as 0 | 1,
  (c & 1) as 0 | 1
]
const n0 = (a: ArrayLike<number>, i: number): number => a[i] ?? 0
const lerpUv = (a: Vec2, b: Vec2, t: number): Vec2 => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t
]

function resolveLocalAxes(cube: SkinnedCubeInput, groupInflate: number): LocalBoxAxes {
  const totalInflate = cube.inflate + groupInflate
  const axes: [number, number][] = []
  for (let i = 0; i < 3; i++) {
    const lf = n0(cube.from, i) - n0(cube.origin, i)
    let lt = n0(cube.to, i) - n0(cube.origin, i)
    if (lf === lt) lt += 0.001
    const half = ((lt - lf) * 0.5 + totalInflate) * (cube.stretch[i] ?? 1)
    const center = (lf + lt) * 0.5
    axes.push([center - half, center + half])
  }
  return [axes[0]!, axes[1]!, axes[2]!]
}

const getRescale = (deg: number): number => {
  const a = Math.abs(deg) > 45 ? 90 - Math.abs(deg) : Math.abs(deg)
  const c = Math.cos((a * Math.PI) / 180)
  return Math.abs(c) > 1e-6 ? 1 / c : 1
}

function resolveCubeBindMatrix(
  cube: SkinnedCubeInput,
  options: SkinnedVoxelBuildOptions
): Mat4Tuple {
  const order = options.eulerOrder ?? options.profile?.eulerOrder ?? 'ZYX'
  const [rx, ry, rz] = cube.rotation
  const rescale: Vec3 =
    options.rotateCubes && cube.rescale === true
      ? [
          getRescale(ry) * getRescale(rz),
          getRescale(rx) * getRescale(rz),
          getRescale(rx) * getRescale(ry)
        ]
      : [1, 1, 1]
  const q = quatFromEuler(cube.rotation, order)
  if (!options.parentBindWorldMatrix) return mat4FromQuat(q, cube.origin, rescale)
  return mat4Multiply(
    options.parentBindWorldMatrix,
    mat4FromQuat(q, vec3Sub(cube.origin, options.parentOrigin ?? [0, 0, 0]), rescale)
  )
}

function selectSubdivisionAxis(bindMat: Mat4Tuple): 0 | 1 | 2 {
  const d0 = Math.abs(vec3Normalize(mat4TransformDirection(bindMat, [1, 0, 0]))[1])
  const d1 = Math.abs(vec3Normalize(mat4TransformDirection(bindMat, [0, 1, 0]))[1])
  const d2 = Math.abs(vec3Normalize(mat4TransformDirection(bindMat, [0, 0, 1]))[1])
  if (d1 >= d0 && d1 >= d2) return 1
  return d0 >= d2 ? 0 : 2
}

function computeSubdivisionStops(
  bounds: LocalBoxAxes,
  bindMat: Mat4Tuple,
  opts: {
    readonly subdivAxis: 0 | 1 | 2
    readonly spec: DqsRigBindingSpec
    readonly ringCount: 6 | 7 | 8
  }
): readonly number[] {
  const segs = opts.ringCount - 1
  const uniform = (): readonly number[] =>
    Array.from({ length: opts.ringCount }, (_, k) => k / segs)
  if (!opts.spec.isOuterLayer || !opts.spec.coreRangeY) return uniform()
  const [xs, ys, zs] = bounds
  const [cx, cy, cz] = [(xs[0] + xs[1]) * 0.5, (ys[0] + ys[1]) * 0.5, (zs[0] + zs[1]) * 0.5]
  const range = bounds[opts.subdivAxis]
  const endPt = (s: number): Vec3 =>
    opts.subdivAxis === 0 ? [s, cy, cz] : opts.subdivAxis === 1 ? [cx, s, cz] : [cx, cy, s]
  const y0 = mat4TransformPoint(bindMat, endPt(range[0]))[1]
  const y1 = mat4TransformPoint(bindMat, endPt(range[1]))[1]
  if (Math.abs(y1 - y0) <= 1e-6) return uniform()
  const [coreMin, coreMax] = opts.spec.coreRangeY
  const stops: number[] = [0]
  for (let k = 0; k <= segs; k++) {
    const t = (coreMin + ((coreMax - coreMin) * k) / segs - y0) / (y1 - y0)
    if (t > 1e-4 && t < 1 - 1e-4) stops.push(t)
  }
  stops.push(1)
  stops.sort((a, b) => a - b)
  return stops.filter((t, idx) => idx === 0 || t - (stops[idx - 1] ?? 0) > 1e-5)
}

function buildWeldedCorners(
  bounds: LocalBoxAxes,
  bindMat: Mat4Tuple,
  opts: {
    readonly subdivAxis: 0 | 1 | 2
    readonly tStops: readonly number[]
    readonly skinPlan: DqsSkinPlan
  }
): readonly WeldedCorner[] {
  const { subdivAxis, tStops, skinPlan } = opts
  const otherA: 0 | 1 | 2 = subdivAxis === 0 ? 1 : 0
  const otherB: 0 | 1 | 2 = subdivAxis === 2 ? 1 : 2
  const subRange = bounds[subdivAxis]
  const out: WeldedCorner[] = []
  for (const t of tStops) {
    const subVal = subRange[0] + (subRange[1] - subRange[0]) * t
    for (let slot = 0; slot < 4; slot++) {
      const local: [number, number, number] = [0, 0, 0]
      local[subdivAxis] = subVal
      local[otherA] = n0(bounds[otherA], (slot >> 1) & 1)
      local[otherB] = n0(bounds[otherB], slot & 1)
      const pos = mat4TransformPoint(bindMat, local)
      out.push({ pos, ...sortAndNormalizeVertexSkinWeights(skinPlan.evaluateWeights(pos)) })
    }
  }
  return out
}

function applyFlipbookV(vUp: number, frameIndex: number, frameCount: number): number {
  if (frameCount <= 1) return vUp
  const clamped = ((frameIndex % frameCount) + frameCount) % frameCount
  return 1 - (clamped + (1 - vUp)) / frameCount
}

function resolveFaceTexSize(texId: string | null, options: SkinnedVoxelBuildOptions): Vec2 {
  const usePerTex = options.profile?.perTextureUvSize === true && options.viewMode !== 'uv'
  const custom = usePerTex && texId ? options.uvSizeByTextureId?.[texId] : undefined
  return custom
    ? [Math.max(1, custom[0]), Math.max(1, custom[1])]
    : [Math.max(1, options.textureWidth), Math.max(1, options.textureHeight)]
}

function resolveFaceFlipbook(
  texId: string | null,
  options: SkinnedVoxelBuildOptions
): readonly [number, number] {
  const entry = texId ? options.flipbookByTextureId?.[texId] : undefined
  return [
    entry?.frameIndex ?? options.frameIndex ?? 0,
    entry?.frameCount ?? options.frameCount ?? 1
  ]
}

function resolveFaceUvCorners(
  cube: SkinnedCubeInput,
  dir: CubeFaceDir,
  ctx: {
    readonly boxRects: Readonly<Record<CubeFaceDir, Vec4>> | null
    readonly options: SkinnedVoxelBuildOptions
  }
): { readonly corners: FaceQuadUvs; readonly usesFallbackUv: boolean } {
  const face = cube.faces[dir]
  const fb = resolveFaceFlipbook(face.textureId, ctx.options)
  const texSize = resolveFaceTexSize(face.textureId, ctx.options)
  if (ctx.boxRects) {
    const r = insetAndNormalizeRect(ctx.boxRects[dir], texSize)
    const vt = applyFlipbookV(1 - r[1], fb[0], fb[1])
    const vb = applyFlipbookV(1 - r[3], fb[0], fb[1])
    return {
      usesFallbackUv: false,
      corners: [
        [r[0], vt],
        [r[2], vt],
        [r[0], vb],
        [r[2], vb]
      ]
    }
  }
  const valid = Math.abs(face.uv[2] - face.uv[0]) > 1e-6 && Math.abs(face.uv[3] - face.uv[1]) > 1e-6
  if (!valid) return { usesFallbackUv: true, corners: FALLBACK_UVS }
  const rot = rotateFaceUvCorners(face.uv, face.rotation ?? 0, texSize)
  if (fb[1] <= 1) return { usesFallbackUv: false, corners: rot }
  const mapped = rot.map((c) => [c[0], applyFlipbookV(c[1], fb[0], fb[1])] as Vec2)
  return { usesFallbackUv: false, corners: mapped as unknown as FaceQuadUvs }
}

function appendFaceGroup(buf: MeshBuildBuffers, info: Omit<CubeFaceGroup, 'materialIndex'>): void {
  const last = buf.groups[buf.groups.length - 1]
  if (last && last.textureId === info.textureId && last.usesFallbackUv === info.usesFallbackUv) {
    buf.groups[buf.groups.length - 1] = { ...last, count: last.count + info.count }
    return
  }
  const matKey = `${info.textureId ?? '__default__'}\0${info.usesFallbackUv ? '1' : '0'}`
  let matIdx = buf.texToMat.get(matKey)
  if (matIdx === undefined) {
    matIdx = buf.texToMat.size
    buf.texToMat.set(matKey, matIdx)
  }
  buf.groups.push({ ...info, materialIndex: matIdx })
}

function pushVert(buf: MeshBuildBuffers, corner: WeldedCorner, attr: readonly [Vec3, Vec2]): void {
  buf.positions.push(...corner.pos)
  buf.normals.push(...attr[0])
  buf.uvs.push(...attr[1])
  buf.skinIndices.push(...corner.indices)
  buf.skinWeights.push(...corner.weights)
}

function emitCapOrStrip(
  buf: MeshBuildBuffers,
  fIdx: number,
  ctx: SubdivDrawCtx & {
    readonly otherAxes: readonly [0 | 1 | 2, 0 | 1 | 2]
    readonly normal: Vec3
    readonly faceUvs: FaceQuadUvs
  }
): void {
  const dir = CUBE_FACE_DIRS[fIdx]!
  const oct = FACE_OCT_CODES[fIdx]!
  const corners = [bit3(oct >> 9), bit3(oct >> 6), bit3(oct >> 3), bit3(oct)] as const
  const { welded, tStops, subdivAxis, otherAxes, normal, faceUvs } = ctx
  const at = (r: number, c: CornerPick): WeldedCorner =>
    welded[r * 4 + ((c[otherAxes[0]] << 1) | c[otherAxes[1]])]!
  const [c0, c1, c2] = corners
  const baseV = buf.positions.length / 3
  if (c0[subdivAxis] === c1[subdivAxis] && c0[subdivAxis] === c2[subdivAxis]) {
    const ringIdx = c0[subdivAxis] === 0 ? 0 : tStops.length - 1
    for (let c = 0; c < 4; c++) pushVert(buf, at(ringIdx, corners[c]!), [normal, faceUvs[c]!])
    buf.indices.push(baseV, baseV + 2, baseV + 1, baseV + 2, baseV + 3, baseV + 1)
    buf.triToFaceDir.push(dir, dir)
    return
  }
  const vertVar = c0[subdivAxis] === c1[subdivAxis]
  const startAtOne = c0[subdivAxis] === 1
  const [pairB, uvA1, uvB0, tA, tB] = vertVar
    ? [c1, faceUvs[2], faceUvs[1], 2, 1]
    : [c2, faceUvs[1], faceUvs[2], 1, 2]
  for (let step = 0; step < tStops.length; step++) {
    const r = startAtOne ? tStops.length - 1 - step : step
    const alpha = startAtOne ? 1 - tStops[r]! : tStops[r]!
    pushVert(buf, at(r, c0), [normal, lerpUv(faceUvs[0], uvA1, alpha)])
    pushVert(buf, at(r, pairB), [normal, lerpUv(uvB0, faceUvs[3], alpha)])
  }
  for (let seg = 0; seg < tStops.length - 1; seg++) {
    const v0 = baseV + seg * 2
    buf.indices.push(v0, v0 + tA, v0 + tB, v0 + tA, v0 + 3, v0 + tB)
    buf.triToFaceDir.push(dir, dir)
  }
}

function writeAllSubdividedFaces(cube: SkinnedCubeInput, ctx: SubdivDrawCtx): MeshBuildBuffers {
  const buf: MeshBuildBuffers = {
    positions: [],
    normals: [],
    uvs: [],
    skinIndices: [],
    skinWeights: [],
    indices: [],
    triToFaceDir: [],
    groups: [],
    texToMat: new Map<string, number>()
  }
  const rawSize: Vec3 = [
    cube.to[0] - cube.from[0],
    cube.to[1] - cube.from[1],
    cube.to[2] - cube.from[2]
  ]
  const boxUvFloatSize = ctx.options.boxUvFloatSize ?? ctx.options.profile?.boxUvFloatSize ?? false
  const boxRects = cube.boxUv
    ? computeBoxFacePixelRects(rawSize, cube.uvOffset, { mirrorUv: cube.mirrorUv, boxUvFloatSize })
    : null
  const otherAxes: readonly [0 | 1 | 2, 0 | 1 | 2] = [
    ctx.subdivAxis === 0 ? 1 : 0,
    ctx.subdivAxis === 2 ? 1 : 2
  ]
  for (let fIdx = 0; fIdx < CUBE_FACE_DIRS.length; fIdx++) {
    const dir = CUBE_FACE_DIRS[fIdx]!
    const face = cube.faces[dir]
    if (face.enabled === false) continue
    const { corners: faceUvs, usesFallbackUv } = resolveFaceUvCorners(cube, dir, {
      boxRects,
      options: ctx.options
    })
    const start = buf.indices.length
    const normal = vec3Normalize(mat4TransformDirection(ctx.bindMat, faceNormal(fIdx)))
    emitCapOrStrip(buf, fIdx, { ...ctx, otherAxes, normal, faceUvs })
    appendFaceGroup(buf, {
      start,
      count: buf.indices.length - start,
      textureId: face.textureId,
      faceDir: dir,
      usesFallbackUv
    })
  }
  return buf
}

/** 构建带 6–8 环纵向细分、焊接位置/权重、降序骨权重与高保真 UV 的 DQS 蒙皮体素网格。 */
export function buildSubdividedSkinnedBoxData(
  cube: SkinnedCubeInput,
  skinPlan: DqsSkinPlan,
  options: SkinnedVoxelBuildOptions
): SkinnedVoxelMeshData {
  const bounds = resolveLocalAxes(cube, options.groupInflate ?? 0)
  const bindMat = resolveCubeBindMatrix(cube, options)
  const subdivAxis = selectSubdivisionAxis(bindMat)
  const ringCount = options.ringCountOverride ?? skinPlan.spec.ringCount
  const tStops = computeSubdivisionStops(bounds, bindMat, {
    subdivAxis,
    spec: skinPlan.spec,
    ringCount
  })
  const welded = buildWeldedCorners(bounds, bindMat, { subdivAxis, tStops, skinPlan })
  const buf = writeAllSubdividedFaces(cube, { options, welded, tStops, subdivAxis, bindMat })
  const vertCount = Math.floor(buf.positions.length / 3)
  return {
    positions: new Float32Array(buf.positions),
    normals: new Float32Array(buf.normals),
    uvs: new Float32Array(buf.uvs),
    indices: vertCount > 65535 ? new Uint32Array(buf.indices) : new Uint16Array(buf.indices),
    highlight: new Uint8Array(vertCount).fill(options.highlightLevel ?? 0),
    groups: buf.groups,
    triToFaceDir: buf.triToFaceDir,
    skinIndices: new Uint16Array(buf.skinIndices),
    skinWeights: new Float32Array(buf.skinWeights),
    boneNames: [...skinPlan.spec.boneNames],
    bindWorldMatricesInv: skinPlan.bindWorldMatricesInv
  }
}
