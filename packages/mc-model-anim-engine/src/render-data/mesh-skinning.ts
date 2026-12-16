/** 任意多边形 Mesh 的线性混合蒙皮（LBS）、四角面环绕排序与连续材质分组构建。 */
import type { BoneWeight, Mat4Tuple, MeshFace, MeshNode, Vec3 } from '../ir'
import { mat4TransformPoint, vec3Cross, vec3Dot, vec3Length, vec3Normalize, vec3Sub } from '../math'

export interface MeshFaceGroup {
  readonly start: number
  readonly count: number
  readonly materialIndex: number
  readonly textureId: string | null
}

export interface MeshGeometryData {
  readonly positions: Float32Array
  readonly normals: Float32Array
  readonly uvs: Float32Array
  readonly indices: Uint32Array
  readonly faceKeys: readonly string[]
  readonly groups: readonly MeshFaceGroup[]
}

function skinVertex(
  pos: Vec3,
  weights: readonly BoneWeight[] | undefined,
  boneMatrices: Readonly<Record<string, Mat4Tuple>>
): Vec3 {
  if (!weights || weights.length === 0) return pos
  let x = 0
  let y = 0
  let z = 0
  let weightSum = 0
  for (const w of weights) {
    const mat = boneMatrices[w.boneId]
    if (!mat || w.weight === 0) continue
    const tp = mat4TransformPoint(mat, pos)
    x += tp[0] * w.weight
    y += tp[1] * w.weight
    z += tp[2] * w.weight
    weightSum += w.weight
  }
  return weightSum <= 1e-8 ? pos : [x / weightSum, y / weightSum, z / weightSum]
}

interface MeshAccumulator {
  readonly positions: number[]
  readonly normals: number[]
  readonly uvs: number[]
  readonly indices: number[]
  readonly faceKeys: string[]
  readonly groups: MeshFaceGroup[]
  readonly texToMat: Map<string, number>
  readonly transformedVerts: Readonly<Record<string, Vec3>>
  readonly texW: number
  readonly texH: number
}

function computePolygonNormal(
  verts: readonly string[],
  posMap: Readonly<Record<string, Vec3>>
): Vec3 {
  const v0 = posMap[verts[0] ?? ''] ?? [0, 0, 0]
  for (let i = 1; i < verts.length - 1; i++) {
    const v1 = posMap[verts[i] ?? ''] ?? [0, 0, 0]
    const v2 = posMap[verts[i + 1] ?? ''] ?? [0, 0, 0]
    const cross = vec3Cross(vec3Sub(v1, v0), vec3Sub(v2, v0))
    if (vec3Length(cross) > 1e-8) return vec3Normalize(cross)
  }
  return [0, 0, 0]
}

function computeCentroid(verts: readonly string[], posMap: Readonly<Record<string, Vec3>>): Vec3 {
  let cx = 0
  let cy = 0
  let cz = 0
  for (const vid of verts) {
    const p = posMap[vid] ?? [0, 0, 0]
    cx += p[0]
    cy += p[1]
    cz += p[2]
  }
  const n = Math.max(1, verts.length)
  return [cx / n, cy / n, cz / n]
}

function sortVerticesCyclic(
  verts: readonly string[],
  posMap: Readonly<Record<string, Vec3>>
): readonly string[] {
  if (verts.length < 4) return verts
  const normal = computePolygonNormal(verts, posMap)
  if (vec3Length(normal) <= 1e-8) return verts
  const center = computeCentroid(verts, posMap)
  const p0 = posMap[verts[0] ?? ''] ?? [0, 0, 0]
  const refDiff = vec3Sub(p0, center)
  if (vec3Length(refDiff) <= 1e-8) return verts
  const u = vec3Normalize(refDiff)
  const b = vec3Cross(normal, u)
  const entries = verts.map((vid, idx) => {
    const d = vec3Sub(posMap[vid] ?? [0, 0, 0], center)
    const raw = Math.atan2(vec3Dot(d, b), vec3Dot(d, u))
    const angle = raw < -1e-7 ? raw + Math.PI * 2 : raw
    return { vid, idx, angle }
  })
  entries.sort((a, c) => (Math.abs(a.angle - c.angle) > 1e-7 ? a.angle - c.angle : a.idx - c.idx))
  return entries.map((e) => e.vid)
}

function appendMeshFaceGroup(
  acc: MeshAccumulator,
  info: { readonly start: number; readonly count: number; readonly textureId: string | null }
): void {
  const last = acc.groups[acc.groups.length - 1]
  if (last && last.textureId === info.textureId) {
    acc.groups[acc.groups.length - 1] = { ...last, count: last.count + info.count }
    return
  }
  const matKey = info.textureId ?? '__default__'
  let matIdx = acc.texToMat.get(matKey)
  if (matIdx === undefined) {
    matIdx = acc.texToMat.size
    acc.texToMat.set(matKey, matIdx)
  }
  acc.groups.push({
    start: info.start,
    count: info.count,
    materialIndex: matIdx,
    textureId: info.textureId
  })
}

function appendFaceTriangles(acc: MeshAccumulator, faceKey: string, face: MeshFace): void {
  if (face.vertices.length < 3) return
  const ordered = sortVerticesCyclic(face.vertices, acc.transformedVerts)
  const v0 = acc.transformedVerts[ordered[0] ?? ''] ?? [0, 0, 0]
  const v1 = acc.transformedVerts[ordered[1] ?? ''] ?? [0, 0, 0]
  const v2 = acc.transformedVerts[ordered[2] ?? ''] ?? [0, 0, 0]
  const n = vec3Normalize(vec3Cross(vec3Sub(v1, v0), vec3Sub(v2, v0)))
  const base = acc.positions.length / 3
  for (const vid of ordered) {
    const p = acc.transformedVerts[vid] ?? [0, 0, 0]
    const uv = face.uv[vid] ?? [0, 0]
    acc.positions.push(p[0], p[1], p[2])
    acc.normals.push(n[0], n[1], n[2])
    acc.uvs.push(uv[0] / acc.texW, 1 - uv[1] / acc.texH)
  }
  const start = acc.indices.length
  for (let i = 1; i < ordered.length - 1; i++) {
    acc.indices.push(base, base + i, base + i + 1)
    acc.faceKeys.push(faceKey)
  }
  appendMeshFaceGroup(acc, {
    start,
    count: acc.indices.length - start,
    textureId: face.textureId
  })
}

/** 计算经过线性混合蒙皮变形后的多边形网格三角化几何缓冲与连续材质分组。 */
export function buildMeshSkinningData(
  mesh: MeshNode,
  boneMatrices: Readonly<Record<string, Mat4Tuple>> = {},
  texSize: readonly [number, number] = [16, 16]
): MeshGeometryData {
  const transformedVerts: Record<string, Vec3> = {}
  for (const [vid, pos] of Object.entries(mesh.vertices)) {
    transformedVerts[vid] = skinVertex(pos, mesh.skinWeights?.[vid], boneMatrices)
  }
  const acc: MeshAccumulator = {
    positions: [],
    normals: [],
    uvs: [],
    indices: [],
    faceKeys: [],
    groups: [],
    texToMat: new Map<string, number>(),
    transformedVerts,
    texW: Math.max(1, texSize[0]),
    texH: Math.max(1, texSize[1])
  }
  for (const [faceKey, face] of Object.entries(mesh.faces)) {
    appendFaceTriangles(acc, faceKey, face)
  }
  return {
    positions: new Float32Array(acc.positions),
    normals: new Float32Array(acc.normals),
    uvs: new Float32Array(acc.uvs),
    indices: new Uint32Array(acc.indices),
    faceKeys: acc.faceKeys,
    groups: acc.groups
  }
}
