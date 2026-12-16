/** 二维 XZ 平面足部支撑凸包与重心有符号支撑裕度计算。 */
import type { Vec2 } from '../ir'

const cross2D = (o: Vec2, a: Vec2, b: Vec2): number =>
  (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])

function pushHullPoint(chain: Vec2[], p: Vec2): void {
  while (chain.length >= 2) {
    const a = chain[chain.length - 2]
    const b = chain[chain.length - 1]
    if (!a || !b || cross2D(a, b, p) > 0) break
    chain.pop()
  }
  chain.push(p)
}

/** 计算 XZ 平面足底采样点集的逆时针凸包顶点序列。 */
export function computeConvexHull2D(points: readonly Vec2[]): Vec2[] {
  if (points.length <= 1) return [...points]
  const sorted = [...points].sort((a, b) => (a[0] !== b[0] ? a[0] - b[0] : a[1] - b[1]))
  const dedup = sorted.filter(
    (p, i) =>
      !sorted[i - 1] ||
      Math.hypot(p[0] - (sorted[i - 1]?.[0] ?? 0), p[1] - (sorted[i - 1]?.[1] ?? 0)) > 1e-5
  )
  if (dedup.length <= 2) return dedup
  const lower: Vec2[] = []
  const upper: Vec2[] = []
  for (const p of dedup) pushHullPoint(lower, p)
  for (let i = dedup.length - 1; i >= 0; i--) {
    const p = dedup[i]
    if (p) pushHullPoint(upper, p)
  }
  return [...lower.slice(0, -1), ...upper.slice(0, -1)]
}

function distToSegment2D(p: Vec2, a: Vec2, b: Vec2): number {
  const dx = b[0] - a[0]
  const dz = b[1] - a[1]
  const lenSq = dx * dx + dz * dz
  if (lenSq <= 1e-10) return Math.hypot(p[0] - a[0], p[1] - a[1])
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / lenSq))
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dz))
}

/** 计算二维投影点相对凸包边界的有符号最小距离（内部为正，外部为负）。 */
export function signedSupportMargin2D(pt: Vec2, hull: readonly Vec2[]): number {
  const h0 = hull[0]
  if (!h0) return 0
  if (hull.length === 1) return -Math.hypot(pt[0] - h0[0], pt[1] - h0[1])
  const h1 = hull[1]
  if (hull.length === 2 && h1) return -distToSegment2D(pt, h0, h1)
  let inside = true
  let minEdgeDist = Infinity
  for (let i = 0; i < hull.length; i++) {
    const a = hull[i]
    const b = hull[(i + 1) % hull.length]
    if (!a || !b) continue
    if (cross2D(a, b, pt) < -1e-6) inside = false
    minEdgeDist = Math.min(minEdgeDist, distToSegment2D(pt, a, b))
  }
  return inside ? minEdgeDist : -minEdgeDist
}
