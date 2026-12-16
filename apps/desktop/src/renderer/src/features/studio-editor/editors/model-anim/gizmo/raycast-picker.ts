/** 3D 三角形级拾取与屏幕框选工具：支持精确 Cube 面识别、穿透循环与框选投影。 */
import * as THREE from 'three'
import type { CubeFaceDir } from '../rendering/nodes/node-types'
import { syncNodeMapDqsCpuForEpoch, syncRootDqsCpuForEpoch } from './dqs-cpu-pick'

interface RaycastPickHit {
  readonly nodeId: string
  readonly nodeKind: string
  readonly faceDir: CubeFaceDir | null
  readonly faceIndex: number | null
  readonly distance: number
  readonly point: readonly [number, number, number]
  readonly object: THREE.Object3D
}

interface ScreenMarqueeRect {
  readonly startNdcX: number
  readonly startNdcY: number
  readonly endNdcX: number
  readonly endNdcY: number
  readonly poseEpoch?: number
}

function isObjectLocked(obj: THREE.Object3D): boolean {
  let cur: THREE.Object3D | null = obj
  while (cur) {
    if (cur.userData?.locked === true || cur.userData?.isAttachmentHost === true) return true
    cur = cur.parent
  }
  return false
}

function resolveHitMeta(
  obj: THREE.Object3D
): { readonly nodeId: string; readonly nodeKind: string } | null {
  if (isObjectLocked(obj)) return null
  let cur: THREE.Object3D | null = obj
  while (cur) {
    if (cur.userData?.isAttachmentHost === true) return null
    const nodeId = cur.userData?.nodeId as string | undefined
    const nodeKind = cur.userData?.nodeKind as string | undefined
    if (nodeId) {
      return { nodeId, nodeKind: nodeKind ?? 'unknown' }
    }
    cur = cur.parent
  }
  return null
}

function resolveCubeFaceDir(hit: THREE.Intersection): CubeFaceDir | null {
  if (hit.faceIndex === undefined || hit.faceIndex === null) return null
  if (!(hit.object instanceof THREE.Mesh)) return null
  const map = hit.object.geometry.userData?.triToFaceDir as readonly CubeFaceDir[] | undefined
  return map?.[hit.faceIndex] ?? null
}

/** 在给定 NDC 坐标执行三角形级 3D 拾取，返回按距离升序且按节点去重的命中列表。 */
export function pickNodesAtNdc(
  ndcX: number,
  ndcY: number,
  targets: {
    readonly camera: THREE.Camera
    readonly root: THREE.Object3D
    readonly poseEpoch?: number
  }
): readonly RaycastPickHit[] {
  syncRootDqsCpuForEpoch(targets.root, targets.poseEpoch)
  const raycaster = new THREE.Raycaster()
  raycaster.camera = targets.camera
  raycaster.params.Line.threshold = 0.6
  raycaster.params.Points.threshold = 0.6
  raycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), targets.camera)
  if (targets.camera instanceof THREE.OrthographicCamera) {
    raycaster.ray.origin.set(ndcX, ndcY, -1).unproject(targets.camera)
    raycaster.far = targets.camera.far - targets.camera.near
  }
  const rawHits = raycaster.intersectObject(targets.root, true)
  const seenNodes = new Set<string>()
  const out: RaycastPickHit[] = []

  for (const hit of rawHits) {
    if (hit.object.userData?.dqsHiddenRigid === true) continue
    const meta = resolveHitMeta(hit.object)
    if (!meta || seenNodes.has(meta.nodeId)) continue
    seenNodes.add(meta.nodeId)
    out.push({
      nodeId: meta.nodeId,
      nodeKind: meta.nodeKind,
      faceDir: meta.nodeKind === 'cube' ? resolveCubeFaceDir(hit) : null,
      faceIndex: hit.faceIndex ?? null,
      distance: hit.distance,
      point: [hit.point.x, hit.point.y, hit.point.z],
      object: hit.object
    })
  }
  return out
}

/** 在同一点反复点击时穿透循环选择重叠节点。 */
export function selectWithClickThrough(
  hits: readonly RaycastPickHit[],
  currentSelectedNodeId: string | null,
  cycleSameSpot: boolean
): RaycastPickHit | null {
  if (hits.length === 0) return null
  if (!cycleSameSpot || !currentSelectedNodeId) return hits[0] ?? null
  const idx = hits.findIndex((h) => h.nodeId === currentSelectedNodeId)
  if (idx < 0) return hits[0] ?? null
  return hits[(idx + 1) % hits.length] ?? hits[0] ?? null
}

function projectBoxToNdc(
  box: THREE.Box3,
  camera: THREE.Camera
): { readonly minX: number; readonly maxX: number; readonly minY: number; readonly maxY: number } {
  const corners = [
    new THREE.Vector3(box.min.x, box.min.y, box.min.z),
    new THREE.Vector3(box.max.x, box.min.y, box.min.z),
    new THREE.Vector3(box.min.x, box.max.y, box.min.z),
    new THREE.Vector3(box.max.x, box.max.y, box.min.z),
    new THREE.Vector3(box.min.x, box.min.y, box.max.z),
    new THREE.Vector3(box.max.x, box.min.y, box.max.z),
    new THREE.Vector3(box.min.x, box.max.y, box.max.z),
    new THREE.Vector3(box.max.x, box.max.y, box.max.z)
  ]
  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  for (const c of corners) {
    c.project(camera)
    if (c.x < minX) minX = c.x
    if (c.x > maxX) maxX = c.x
    if (c.y < minY) minY = c.y
    if (c.y > maxY) maxY = c.y
  }
  return { minX, maxX, minY, maxY }
}

function computeMeshWorldBox(mesh: THREE.Mesh): THREE.Box3 {
  const pickGeo = mesh.userData?.dqsCpuPickGeo as THREE.BufferGeometry | undefined
  if (pickGeo instanceof THREE.BufferGeometry) {
    if (!pickGeo.boundingBox) pickGeo.computeBoundingBox()
    if (pickGeo.boundingBox) return pickGeo.boundingBox.clone().applyMatrix4(mesh.matrixWorld)
  }
  return new THREE.Box3().setFromObject(mesh)
}

function nodeOverlapsMarquee(
  obj: THREE.Object3D,
  camera: THREE.Camera,
  bounds: {
    readonly mMinX: number
    readonly mMaxX: number
    readonly mMinY: number
    readonly mMaxY: number
  }
): boolean {
  obj.updateMatrixWorld(true)
  if (obj instanceof THREE.Mesh) {
    const box = computeMeshWorldBox(obj)
    const proj = projectBoxToNdc(box, camera)
    return (
      proj.maxX >= bounds.mMinX &&
      proj.minX <= bounds.mMaxX &&
      proj.maxY >= bounds.mMinY &&
      proj.minY <= bounds.mMaxY
    )
  }
  const worldPos = new THREE.Vector3()
  obj.getWorldPosition(worldPos).project(camera)
  return (
    worldPos.x >= bounds.mMinX &&
    worldPos.x <= bounds.mMaxX &&
    worldPos.y >= bounds.mMinY &&
    worldPos.y <= bounds.mMaxY
  )
}

function resolveMarqueeTarget(obj: THREE.Object3D): THREE.Object3D | null {
  if (obj.userData?.dqsHiddenRigid === true) {
    const rep = obj.userData?.dqsReplacementMesh
    return rep instanceof THREE.Mesh && rep.visible && !isObjectLocked(rep) ? rep : null
  }
  return obj.visible && !isObjectLocked(obj) ? obj : null
}

/** 屏幕空间矩形框选：投影场景节点包围盒至 NDC，返回与框选相交的节点 ID。 */
export function selectNodesInMarquee(
  nodeObjects: ReadonlyMap<string, THREE.Object3D>,
  camera: THREE.Camera,
  marquee: ScreenMarqueeRect
): string[] {
  syncNodeMapDqsCpuForEpoch(nodeObjects, marquee.poseEpoch)
  const bounds = {
    mMinX: Math.min(marquee.startNdcX, marquee.endNdcX),
    mMaxX: Math.max(marquee.startNdcX, marquee.endNdcX),
    mMinY: Math.min(marquee.startNdcY, marquee.endNdcY),
    mMaxY: Math.max(marquee.startNdcY, marquee.endNdcY)
  }
  camera.updateMatrixWorld()
  const selected: string[] = []
  for (const [nodeId, obj] of nodeObjects.entries()) {
    const kind = obj.userData?.nodeKind as string | undefined
    if (kind === 'group' || kind === 'armature') continue
    const target = resolveMarqueeTarget(obj)
    if (target && nodeOverlapsMarquee(target, camera, bounds)) selected.push(nodeId)
  }
  return selected
}
