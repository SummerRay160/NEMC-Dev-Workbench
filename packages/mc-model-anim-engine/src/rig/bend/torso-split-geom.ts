/** 躯干多段几何切分、等密度侧面 UV 延伸与保边封盖构造工具。 */
import {
  CUBE_FACE_DIRS,
  type CubeFaceDir,
  type CubeFaceUv,
  type CubeNode,
  type RigBoneRole,
  type RigIkChain,
  type RigJointLimit,
  type RigMassOverride,
  type SceneDiagnostic,
  type SceneNode,
  type SceneNodeId,
  type UvRotationAngle,
  type Vec3,
  type Vec4
} from '../../ir'
import { computeBoxFacePixelRects } from '../../math'

export interface BendExpandContext {
  readonly nodes: Record<SceneNodeId, SceneNode>
  readonly roles: Record<string, RigBoneRole>
  readonly limits: Record<string, RigJointLimit>
  readonly masses: Record<string, RigMassOverride>
  rootNodes: SceneNodeId[]
  chains: RigIkChain[]
  readonly addedBones: string[]
  readonly diagnostics: SceneDiagnostic[]
  readonly splitRatio: number
  readonly seamOverlap: number
  readonly adaptiveSeamOverlap: boolean
  readonly coreInflateDelta: number
  readonly outerInflateDelta: number
  readonly includeJointHelpers: boolean
  readonly boxUvFloatSize: boolean
}

export interface ThreeSegPivots {
  readonly minY: number
  readonly maxY: number
  readonly span: number
  readonly c1: number
  readonly c2: number
  readonly pelvisOrigin: Vec3
  readonly waistOrigin: Vec3
  readonly chestOrigin: Vec3
}

const SIDE_FACE_DIRS: readonly CubeFaceDir[] = ['north', 'south', 'east', 'west']

export const clampNum = (v: number, min: number, max: number): number =>
  Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : (min + max) * 0.5

export const finiteOr = (v: number | undefined, fallback: number): number =>
  v !== undefined && Number.isFinite(v) ? v : fallback

/** 根据邻接骨骼弯折角计算自适应接缝重叠量（上限 2.60 px，硬上限 3.0 px）。 */
export function computeAdaptiveSeamOverlap(baseOverlap: number, bendDeg?: number): number {
  const safeBase = clampNum(baseOverlap, 0, 3.0)
  if (bendDeg === undefined) return clampNum(Math.max(safeBase, 2.6), 0, 3.0)
  const adaptive = clampNum(0.25 + (Math.abs(bendDeg) / 60) * 2.35, 0.25, 2.6)
  return clampNum(Math.max(safeBase, adaptive), 0, 3.0)
}

export function resolveCubePerFaceMap(
  cube: CubeNode,
  boxUvFloatSize: boolean
): Readonly<Record<CubeFaceDir, CubeFaceUv>> {
  if (!cube.boxUv) return cube.faces
  const rects = computeBoxFacePixelRects(
    [cube.to[0] - cube.from[0], cube.to[1] - cube.from[1], cube.to[2] - cube.from[2]],
    cube.uvOffset,
    { mirrorUv: cube.mirrorUv, boxUvFloatSize }
  )
  const out = { ...cube.faces }
  for (const dir of CUBE_FACE_DIRS)
    out[dir] = { ...cube.faces[dir], uv: rects[dir], rotation: 0, enabled: true }
  return out
}

function sliceFaceRect(uv: Vec4, rotation: UvRotationAngle, ratio: number): readonly [Vec4, Vec4] {
  const [u1, v1, u2, v2] = uv
  if (rotation === 90 || rotation === 270) {
    const uMid = rotation === 90 ? u1 + (u2 - u1) * ratio : u2 + (u1 - u2) * ratio
    const a: Vec4 = [u1, v1, uMid, v2]
    const b: Vec4 = [uMid, v1, u2, v2]
    return rotation === 90 ? [a, b] : [b, a]
  }
  const vMid = rotation === 180 ? v2 + (v1 - v2) * ratio : v1 + (v2 - v1) * ratio
  const top: Vec4 = [u1, v1, u2, vMid]
  const bot: Vec4 = [u1, vMid, u2, v2]
  return rotation === 180 ? [bot, top] : [top, bot]
}

const legacyCapFace = (f: CubeFaceUv, isOuter: boolean): CubeFaceUv =>
  isOuter || f.enabled === false
    ? { ...f, enabled: false }
    : {
        ...f,
        uv: [
          f.uv[0],
          f.uv[1],
          f.uv[0] + (f.uv[2] >= f.uv[0] ? 1 : -1),
          f.uv[1] + (f.uv[3] >= f.uv[1] ? 1 : -1)
        ],
        rotation: 0,
        enabled: true
      }

export function splitCubeFaces(
  srcFaces: Readonly<Record<CubeFaceDir, CubeFaceUv>>,
  ratio: number,
  isOuter: boolean
) {
  const upper = { ...srcFaces }
  const lower = { ...srcFaces }
  for (const dir of SIDE_FACE_DIRS) {
    const f = srcFaces[dir]
    if (f.enabled === false) continue
    const [uRect, lRect] = sliceFaceRect(f.uv, f.rotation, ratio)
    upper[dir] = { ...f, uv: uRect }
    lower[dir] = { ...f, uv: lRect }
  }
  upper.down = legacyCapFace(srcFaces.down, isOuter)
  lower.up = legacyCapFace(srcFaces.up, isOuter)
  return { upper, lower }
}

/** 按源面顶底比例区间 [fTop, fBot] 与面旋转方向切出保持 1.000x 密度的 UV 矩形。 */
function sliceFaceRectRange(
  uv: Vec4,
  rotation: UvRotationAngle,
  range: readonly [number, number]
): Vec4 {
  const [u1, v1, u2, v2] = uv
  const fTop = clampNum(range[0], 0, 1)
  const fBot = clampNum(range[1], fTop, 1)
  if (rotation === 90) {
    return [u1 + (u2 - u1) * fTop, v1, u1 + (u2 - u1) * fBot, v2]
  }
  if (rotation === 270) {
    return [u2 + (u1 - u2) * fBot, v1, u2 + (u1 - u2) * fTop, v2]
  }
  if (rotation === 180) {
    return [u1, v2 + (v1 - v2) * fBot, u2, v2 + (v1 - v2) * fTop]
  }
  return [u1, v1 + (v2 - v1) * fTop, u2, v1 + (v2 - v1) * fBot]
}

function pickAdjacentEnabledSideFace(
  srcFaces: Readonly<Record<CubeFaceDir, CubeFaceUv>>
): CubeFaceUv | null {
  for (const dir of SIDE_FACE_DIRS) {
    const f = srcFaces[dir]
    if (f.enabled === false) continue
    if (Math.abs(f.uv[2] - f.uv[0]) > 1e-4 && Math.abs(f.uv[3] - f.uv[1]) > 1e-4) {
      return f
    }
  }
  return null
}

/** 构造保边封盖面：内外层均保留封盖并采样邻接侧边 1px 纹理带，消除 1x1 暗边与外衣空心。 */
function buildEdgePreservingCapFace(
  srcFaces: Readonly<Record<CubeFaceDir, CubeFaceUv>>,
  dir: 'up' | 'down',
  opts: { readonly segRange: readonly [number, number]; readonly texHeightPx: number }
): CubeFaceUv {
  const ref = pickAdjacentEnabledSideFace(srcFaces) ?? srcFaces[dir]
  if (ref.enabled === false) return { ...srcFaces[dir], enabled: false }
  const [fTop, fBot] = opts.segRange
  const pxStep = Math.min(1 / Math.max(1, opts.texHeightPx), Math.max(1e-4, fBot - fTop))
  const capRange: readonly [number, number] =
    dir === 'up' ? [fTop, Math.min(fBot, fTop + pxStep)] : [Math.max(fTop, fBot - pxStep), fBot]
  return {
    ...ref,
    uv: sliceFaceRectRange(ref.uv, ref.rotation, capRange),
    enabled: true
  }
}

function buildThreeSegFaces(
  srcFaces: Readonly<Record<CubeFaceDir, CubeFaceUv>>,
  opts: {
    readonly yMin: number
    readonly yMax: number
    readonly segYMin: number
    readonly segYMax: number
    readonly capUp: boolean
    readonly capDown: boolean
  }
): Record<CubeFaceDir, CubeFaceUv> {
  const span = Math.max(1e-4, opts.yMax - opts.yMin)
  const fTop = clampNum((opts.yMax - opts.segYMax) / span, 0, 1)
  const fBot = clampNum((opts.yMax - opts.segYMin) / span, fTop, 1)
  const out = { ...srcFaces }
  for (const dir of SIDE_FACE_DIRS) {
    const f = srcFaces[dir]
    if (f.enabled === false) continue
    out[dir] = { ...f, uv: sliceFaceRectRange(f.uv, f.rotation, [fTop, fBot]) }
  }
  if (opts.capUp) {
    out.up = buildEdgePreservingCapFace(srcFaces, 'up', {
      segRange: [fTop, fBot],
      texHeightPx: span
    })
  }
  if (opts.capDown) {
    out.down = buildEdgePreservingCapFace(srcFaces, 'down', {
      segRange: [fTop, fBot],
      texHeightPx: span
    })
  }
  return out
}

/** 计算三段躯干参数化枢轴（标准 [12..24] 在 ratio=0.5 下严格为 [12, 16, 20, 24]）。 */
export function computeThreeSegTorsoPivots(
  cubes: readonly CubeNode[],
  torsoSplitRatio: number
): ThreeSegPivots {
  const core = cubes.filter((c) => c.inflate < 0.2)
  const src = core.length > 0 ? core : cubes
  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  let minZ = Infinity
  let maxZ = -Infinity
  for (const c of src) {
    minX = Math.min(minX, c.from[0], c.to[0])
    maxX = Math.max(maxX, c.from[0], c.to[0])
    minY = Math.min(minY, c.from[1], c.to[1])
    maxY = Math.max(maxY, c.from[1], c.to[1])
    minZ = Math.min(minZ, c.from[2], c.to[2])
    maxZ = Math.max(maxZ, c.from[2], c.to[2])
  }
  const span = Math.max(1e-4, maxY - minY)
  const ratio = clampNum(torsoSplitRatio, 0.3, 0.7)
  const c1 = minY + (2 / 3) * ratio * span
  const c2 = maxY - (2 / 3) * (1 - ratio) * span
  const cx = (minX + maxX) * 0.5
  const cz = (minZ + maxZ) * 0.5
  return {
    minY,
    maxY,
    span,
    c1,
    c2,
    pelvisOrigin: [cx, minY, cz],
    waistOrigin: [cx, c1, cz],
    chestOrigin: [cx, c2, cz]
  }
}

interface ThreeSegCubeSpec {
  readonly id: SceneNodeId
  readonly name: string
  readonly parentId: SceneNodeId
  readonly yFrom: number
  readonly yTo: number
  readonly origin: Vec3
  readonly inflate: number
  readonly capUp: boolean
  readonly capDown: boolean
}

function writeThreeSegCube(
  input: {
    readonly cube: CubeNode
    readonly faces: Readonly<Record<CubeFaceDir, CubeFaceUv>>
    readonly spec: ThreeSegCubeSpec
  },
  ctx: BendExpandContext
): void {
  const { cube, faces, spec } = input
  const yMin = cube.from[1]
  const yMax = cube.to[1]
  ctx.nodes[spec.id] = {
    ...cube,
    id: spec.id,
    name: spec.name,
    parentId: spec.parentId,
    from: [cube.from[0], spec.yFrom, cube.from[2]],
    to: [cube.to[0], spec.yTo, cube.to[2]],
    origin: spec.origin,
    inflate: Number(spec.inflate.toFixed(4)),
    boxUv: false,
    mirrorUv: false,
    faces: buildThreeSegFaces(faces, {
      yMin,
      yMax,
      segYMin: spec.yFrom,
      segYMax: spec.yTo,
      capUp: spec.capUp,
      capDown: spec.capDown
    })
  }
}

function buildThreeSegSpecs(
  cube: CubeNode,
  pivots: ThreeSegPivots,
  ctx: BendExpandContext
): readonly ThreeSegCubeSpec[] {
  const [yMin, yMax] = [cube.from[1], cube.to[1]]
  const c1 = clampNum(pivots.c1, yMin + 0.01, yMax - 0.02)
  const c2 = clampNum(pivots.c2, c1 + 0.01, yMax - 0.01)
  const isOuter = cube.inflate >= 0.2
  const step = isOuter
    ? -Math.max(0.015, Math.abs(ctx.outerInflateDelta))
    : -Math.max(0.015, Math.abs(ctx.coreInflateDelta))
  const overlap = ctx.adaptiveSeamOverlap
    ? computeAdaptiveSeamOverlap(ctx.seamOverlap)
    : ctx.seamOverlap
  const [pelvisTop, waistTop] = [Math.min(c2, c1 + overlap), Math.min(yMax, c2 + overlap)]
  return [
    {
      id: `${cube.id}__bend_lower`,
      name: `${cube.name}_pelvis`,
      parentId: 'bone:pelvis',
      yFrom: yMin,
      yTo: pelvisTop,
      origin: pivots.pelvisOrigin,
      inflate: cube.inflate,
      capUp: true,
      capDown: false
    },
    {
      id: `${cube.id}__bend_mid`,
      name: `${cube.name}_waist`,
      parentId: 'bone:waist',
      yFrom: c1,
      yTo: waistTop,
      origin: pivots.waistOrigin,
      inflate: cube.inflate + step,
      capUp: true,
      capDown: true
    },
    {
      id: cube.id,
      name: cube.name,
      parentId: 'bone:chest',
      yFrom: c2,
      yTo: yMax,
      origin: pivots.chestOrigin,
      inflate: cube.inflate + step * 2,
      capUp: false,
      capDown: true
    }
  ]
}

/** 将单块高躯干立方体切分为三段刚体盒，执行阶梯 inflate、向上钳位延伸及等密度 UV 同步。 */
export function splitTorsoCubeThreeSeg(
  cube: CubeNode,
  pivots: ThreeSegPivots,
  ctx: BendExpandContext
): {
  readonly pelvisId: SceneNodeId
  readonly waistId: SceneNodeId
  readonly chestId: SceneNodeId
} {
  const faces = resolveCubePerFaceMap(cube, ctx.boxUvFloatSize)
  const specs = buildThreeSegSpecs(cube, pivots, ctx)
  for (const spec of specs) writeThreeSegCube({ cube, faces, spec }, ctx)
  return { pelvisId: `${cube.id}__bend_lower`, waistId: `${cube.id}__bend_mid`, chestId: cube.id }
}
