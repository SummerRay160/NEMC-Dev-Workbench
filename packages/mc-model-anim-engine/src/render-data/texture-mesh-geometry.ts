/** 基于 RGBA Alpha 掩码的 TextureMesh 轮廓挤出网格纯 TS 生成器。 */
import type { Vec3 } from '../ir'

export interface TextureMeshGeometryOptions {
  readonly width: number
  readonly height: number
  readonly uvWidth?: number
  readonly uvHeight?: number
  readonly frameIndex?: number
  readonly frameCount?: number
  readonly scale?: Vec3
  readonly localPivot?: Vec3
  readonly alphaThreshold?: number
  readonly depth?: number
  readonly pixelSize?: number
}

export interface TextureMeshGeometryData {
  readonly positions: Float32Array
  readonly normals: Float32Array
  readonly uvs: Float32Array
  readonly indices: Uint32Array
  readonly quadCount: number
}

type Uv2 = readonly [number, number]
type QuadUvs = readonly [Uv2, Uv2, Uv2, Uv2]

interface MeshBuilder {
  readonly pos: number[]
  readonly norm: number[]
  readonly uv: number[]
  readonly idx: number[]
  quadCount: number
}

interface ExtrudeContext {
  readonly width: number
  readonly height: number
  readonly frameHeight: number
  readonly frame: number
  readonly frames: number
  readonly uvW: number
  readonly uvH: number
  readonly depth: number
  readonly mask: readonly string[]
}

interface QuadPushSpec {
  readonly verts: readonly [Vec3, Vec3, Vec3, Vec3]
  readonly vertUvs: QuadUvs
  readonly normal: Vec3
  readonly flipWinding: boolean
}

function emptyResult(): TextureMeshGeometryData {
  return {
    positions: new Float32Array(0),
    normals: new Float32Array(0),
    uvs: new Float32Array(0),
    indices: new Uint32Array(0),
    quadCount: 0
  }
}

function pushFaceQuad(b: MeshBuilder, spec: QuadPushSpec): void {
  const base = b.pos.length / 3
  for (let i = 0; i < 4; i++) {
    const p = spec.verts[i] ?? [0, 0, 0]
    const uv = spec.vertUvs[i] ?? [0, 0]
    b.pos.push(p[0], p[1], p[2])
    b.norm.push(spec.normal[0], spec.normal[1], spec.normal[2])
    b.uv.push(uv[0], uv[1])
  }
  if (spec.flipWinding) {
    b.idx.push(base, base + 2, base + 1, base, base + 3, base + 2)
  } else {
    b.idx.push(base, base + 1, base + 2, base, base + 2, base + 3)
  }
  b.quadCount += 1
}

function emitTopAndBottomQuads(b: MeshBuilder, ctx: ExtrudeContext): void {
  const v1 = 1 - ctx.frame / ctx.frames
  const v2 = 1 - (ctx.frame + 1) / ctx.frames
  const vertUvs: QuadUvs = [
    [1, v1],
    [1, v2],
    [0, v2],
    [0, v1]
  ]
  pushFaceQuad(b, {
    verts: [
      [-ctx.uvW, 0, 0],
      [-ctx.uvW, 0, ctx.uvH],
      [0, 0, ctx.uvH],
      [0, 0, 0]
    ],
    vertUvs,
    normal: [0, 1, 0],
    flipWinding: false
  })
  pushFaceQuad(b, {
    verts: [
      [-ctx.uvW, -ctx.depth, 0],
      [-ctx.uvW, -ctx.depth, ctx.uvH],
      [0, -ctx.depth, ctx.uvH],
      [0, -ctx.depth, 0]
    ],
    vertUvs,
    normal: [0, -1, 0],
    flipWinding: true
  })
}

function emitWallQuad(
  b: MeshBuilder,
  ctx: ExtrudeContext,
  wall: {
    readonly sx: number
    readonly sy: number
    readonly ex: number
    readonly ey: number
    readonly dir: 1 | -1
  }
): void {
  const { sx, sy, ex, ey, dir } = wall
  const x0 = (-sx * ctx.uvW) / ctx.width
  const x1 = (-ex * ctx.uvW) / ctx.width
  const z0 = (sy * ctx.uvH) / ctx.frameHeight
  const z1 = (ey * ctx.uvH) / ctx.frameHeight
  const verts: readonly [Vec3, Vec3, Vec3, Vec3] = [
    [x0, 0, z0],
    [x0, -ctx.depth, z0],
    [x1, -ctx.depth, z1],
    [x1, 0, z1]
  ]
  const yOff = ctx.frame * ctx.frameHeight
  if (sx === ex) {
    const uA = (sx + 0.4 * -dir) / ctx.width
    const uB = (sx + 0.1 * -dir) / ctx.width
    const vA = 1 - (sy + 0.1 + yOff) / ctx.height
    const vB = 1 - (ey - 0.1 + yOff) / ctx.height
    pushFaceQuad(b, {
      verts,
      vertUvs: [
        [uA, vA],
        [uB, vA],
        [uB, vB],
        [uA, vB]
      ],
      normal: [-dir, 0, 0],
      flipWinding: dir === -1
    })
    return
  }
  const uA = (sx + 0.1) / ctx.width
  const uB = (ex - 0.1) / ctx.width
  const vA = 1 - (sy + 0.1 * dir + yOff) / ctx.height
  const vB = 1 - (sy + 0.4 * dir + yOff) / ctx.height
  pushFaceQuad(b, {
    verts,
    vertUvs: [
      [uA, vA],
      [uA, vB],
      [uB, vB],
      [uB, vA]
    ],
    normal: [0, 0, -dir],
    flipWinding: dir === -1
  })
}

function buildAlphaMask(
  rgba: Uint8Array,
  dims: {
    readonly width: number
    readonly frameHeight: number
    readonly frames: number
    readonly threshold: number
  }
): string[] {
  const { width, frameHeight, frames, threshold } = dims
  const total = width * frameHeight
  const mask: string[] = new Array<string>(total).fill('')
  for (let i = 0; i < total; i++) {
    let key = ''
    let anyOpaque = false
    for (let f = 0; f < frames; f++) {
      const on = (rgba[(i + f * total) * 4 + 3] ?? 0) > threshold
      if (on) anyOpaque = true
      key += on ? '1' : '0'
    }
    mask[i] = anyOpaque ? key : ''
  }
  return mask
}

function maskCell(ctx: ExtrudeContext, x: number, y: number): string {
  if (x < 0 || y < 0 || x >= ctx.width || y >= ctx.frameHeight) return ''
  return ctx.mask[y * ctx.width + x] ?? ''
}

function scanVerticalColumn(
  b: MeshBuilder,
  ctx: ExtrudeContext,
  params: { readonly x: number; readonly dir: 1 | -1 }
): void {
  const { x, dir } = params
  let startY = -1
  for (let y = 0; y <= ctx.frameHeight; y++) {
    const px0 = maskCell(ctx, x - 1, y)
    const px1 = maskCell(ctx, x, y)
    const active = px0 !== px1 && (dir === 1 ? px0 !== '' : px1 !== '')
    if (active && startY < 0) startY = y
    else if (!active && startY >= 0) {
      emitWallQuad(b, ctx, { sx: x, sy: startY, ex: x, ey: y, dir })
      startY = -1
    }
  }
}

function scanHorizontalRow(
  b: MeshBuilder,
  ctx: ExtrudeContext,
  params: { readonly y: number; readonly dir: 1 | -1 }
): void {
  const { y, dir } = params
  let startX = -1
  for (let x = 0; x <= ctx.width; x++) {
    const px0 = maskCell(ctx, x, y - 1)
    const px1 = maskCell(ctx, x, y)
    const active = px0 !== px1 && (dir === -1 ? px0 !== '' : px1 !== '')
    if (active && startX < 0) startX = x
    else if (!active && startX >= 0) {
      emitWallQuad(b, ctx, { sx: startX, sy: y, ex: x, ey: y, dir })
      startX = -1
    }
  }
}

function applyScaleAndPivot(pos: number[], scale: Vec3, pivot: Vec3): Float32Array {
  const out = new Float32Array(pos.length)
  for (let i = 0; i < pos.length; i++) {
    const axis = i % 3
    out[i] = (pos[i] ?? 0) * (scale[axis] ?? 1) + (pivot[axis] ?? 0)
  }
  return out
}

function createExtrudeContext(
  rgba: Uint8Array,
  options: TextureMeshGeometryOptions,
  dims: { readonly width: number; readonly height: number }
): ExtrudeContext {
  const frames = Math.max(1, Math.trunc(options.frameCount ?? 1))
  const frame = ((Math.trunc(options.frameIndex ?? 0) % frames) + frames) % frames
  const frameHeight = Math.max(1, Math.floor(dims.height / frames))
  return {
    width: dims.width,
    height: dims.height,
    frameHeight,
    frame,
    frames,
    uvW: options.uvWidth ?? dims.width,
    uvH: options.uvHeight ?? frameHeight,
    depth: options.depth ?? 1,
    mask: buildAlphaMask(rgba, {
      width: dims.width,
      frameHeight,
      frames,
      threshold: options.alphaThreshold ?? 128
    })
  }
}

/** 从 RGBA 像素缓冲构建 XZ 平面上下表面与合并轮廓挤出侧壁网格。 */
export function buildTextureMeshGeometryData(
  rgba: Uint8Array,
  options: TextureMeshGeometryOptions
): TextureMeshGeometryData {
  const width = Math.trunc(options.width)
  const height = Math.trunc(options.height)
  if (width <= 0 || height <= 0 || rgba.byteLength < width * height * 4) return emptyResult()
  const ctx = createExtrudeContext(rgba, options, { width, height })
  const b: MeshBuilder = { pos: [], norm: [], uv: [], idx: [], quadCount: 0 }
  emitTopAndBottomQuads(b, ctx)
  for (let x = 0; x <= ctx.width; x++) {
    scanVerticalColumn(b, ctx, { x, dir: 1 })
    scanVerticalColumn(b, ctx, { x, dir: -1 })
  }
  for (let y = 0; y <= ctx.frameHeight; y++) {
    scanHorizontalRow(b, ctx, { y, dir: -1 })
    scanHorizontalRow(b, ctx, { y, dir: 1 })
  }
  return {
    positions: applyScaleAndPivot(
      b.pos,
      options.scale ?? [1, 1, 1],
      options.localPivot ?? [0, 0, 0]
    ),
    normals: new Float32Array(b.norm),
    uvs: new Float32Array(b.uv),
    indices: new Uint32Array(b.idx),
    quadCount: b.quadCount
  }
}
