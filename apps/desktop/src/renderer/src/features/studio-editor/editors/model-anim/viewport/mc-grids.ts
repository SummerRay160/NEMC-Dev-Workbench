/** MC 参考系网格与越界检查：支持基岩居中 16px / Java [0,16] 网格、像素子网格与越界提示框。 */
import * as THREE from 'three'
import type { CubeNode } from '../rendering/nodes/node-types'

interface McGridOptions {
  readonly centeredGrid: boolean
  readonly showGrid?: boolean
  readonly showSubGrid?: boolean
  readonly showBoundsWarning?: boolean
  readonly boundsWarningColor?: number
}

interface GridBoundsRange {
  readonly min: readonly [number, number, number]
  readonly max: readonly [number, number, number]
}

const BEDROCK_BLOCK_BOUNDS: GridBoundsRange = {
  min: [-15, 0, -15],
  max: [15, 30, 15]
}

const JAVA_BLOCK_BOUNDS: GridBoundsRange = {
  min: [-16, -16, -16],
  max: [32, 32, 32]
}

function buildLineGrid(spec: {
  readonly min: number
  readonly max: number
  readonly step: number
  readonly color: number
  readonly opacity: number
}): THREE.LineSegments {
  const pts: number[] = []
  for (let x = spec.min; x <= spec.max + 1e-4; x += spec.step) {
    pts.push(x, 0, spec.min, x, 0, spec.max)
  }
  for (let z = spec.min; z <= spec.max + 1e-4; z += spec.step) {
    pts.push(spec.min, 0, z, spec.max, 0, z)
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3))
  const mat = new THREE.LineBasicMaterial({
    color: spec.color,
    transparent: true,
    opacity: spec.opacity
  })
  return new THREE.LineSegments(geo, mat)
}

function buildBlockHighlightOutline(centered: boolean): THREE.LineSegments {
  const min = centered ? -8 : 0
  const max = centered ? 8 : 16
  const pts = new Float32Array([
    min,
    0.01,
    min,
    max,
    0.01,
    min,
    max,
    0.01,
    min,
    max,
    0.01,
    max,
    max,
    0.01,
    max,
    min,
    0.01,
    max,
    min,
    0.01,
    max,
    min,
    0.01,
    min
  ])
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(pts, 3))
  return new THREE.LineSegments(
    geo,
    new THREE.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.75 })
  )
}

function buildNorthSouthIndicator(centered: boolean): THREE.Group {
  const group = new THREE.Group()
  const cx = centered ? 0 : 8
  const northZ = centered ? -10 : -2
  const southZ = centered ? 10 : 18
  const northGeo = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(cx, 0.02, northZ),
    new THREE.Vector3(cx - 1.5, 0.02, northZ + 2.5),
    new THREE.Vector3(cx, 0.02, northZ),
    new THREE.Vector3(cx + 1.5, 0.02, northZ + 2.5)
  ])
  const southGeo = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(cx - 1.2, 0.02, southZ),
    new THREE.Vector3(cx + 1.2, 0.02, southZ)
  ])
  group.add(
    new THREE.LineSegments(northGeo, new THREE.LineBasicMaterial({ color: 0x60a5fa })),
    new THREE.LineSegments(southGeo, new THREE.LineBasicMaterial({ color: 0xf87171 }))
  )
  return group
}

function buildBoundsWarningBox(range: GridBoundsRange, color: number): THREE.LineSegments {
  const sx = range.max[0] - range.min[0]
  const sy = range.max[1] - range.min[1]
  const sz = range.max[2] - range.min[2]
  const box = new THREE.BoxGeometry(sx, sy, sz)
  const edges = new THREE.EdgesGeometry(box)
  box.dispose()
  const lines = new THREE.LineSegments(
    edges,
    new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.45 })
  )
  lines.position.set(
    (range.min[0] + range.max[0]) * 0.5,
    (range.min[1] + range.max[1]) * 0.5,
    (range.min[2] + range.max[2]) * 0.5
  )
  return lines
}

/** 判定 Cube 列表是否超出基岩（30x30x30）或 Java（[-16,32]）合法范围。 */
export function findOutOfBoundsCubeIds(
  cubes: readonly CubeNode[],
  centeredGrid: boolean
): string[] {
  const range = centeredGrid ? BEDROCK_BLOCK_BOUNDS : JAVA_BLOCK_BOUNDS
  const out: string[] = []
  for (const cube of cubes) {
    const minX = Math.min(cube.from[0], cube.to[0])
    const minY = Math.min(cube.from[1], cube.to[1])
    const minZ = Math.min(cube.from[2], cube.to[2])
    const maxX = Math.max(cube.from[0], cube.to[0])
    const maxY = Math.max(cube.from[1], cube.to[1])
    const maxZ = Math.max(cube.from[2], cube.to[2])
    const exceeds =
      minX < range.min[0] ||
      minY < range.min[1] ||
      minZ < range.min[2] ||
      maxX > range.max[0] ||
      maxY > range.max[1] ||
      maxZ > range.max[2]
    if (exceeds) out.push(cube.id)
  }
  return out
}

/** 构建可释放的 MC 参考网格组。 */
export function buildMcReferenceGrids(options: McGridOptions): {
  readonly group: THREE.Group
  dispose(): void
} {
  const group = new THREE.Group()
  group.name = 'mc_reference_grids'
  const offset = options.centeredGrid ? -8 : 0
  if (options.showGrid ?? true) {
    const major = buildLineGrid({
      min: -32 + offset,
      max: 48 + offset,
      step: 16,
      color: 0x64748b,
      opacity: 0.35
    })
    group.add(
      major,
      buildBlockHighlightOutline(options.centeredGrid),
      buildNorthSouthIndicator(options.centeredGrid)
    )
  }
  if (options.showSubGrid) {
    group.add(
      buildLineGrid({ min: offset, max: 16 + offset, step: 1, color: 0x475569, opacity: 0.25 })
    )
  }
  if (options.showBoundsWarning) {
    const range = options.centeredGrid ? BEDROCK_BLOCK_BOUNDS : JAVA_BLOCK_BOUNDS
    group.add(buildBoundsWarningBox(range, options.boundsWarningColor ?? 0xf59e0b))
  }
  return {
    group,
    dispose(): void {
      group.traverse((obj) => {
        if (obj instanceof THREE.LineSegments) {
          obj.geometry.dispose()
          if (Array.isArray(obj.material)) {
            for (const m of obj.material) m.dispose()
          } else {
            obj.material.dispose()
          }
        }
      })
    }
  }
}
