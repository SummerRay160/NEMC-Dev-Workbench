/** 视口叠加层指针拖拽钩子：连接 3D 运动轨迹控制球/切线手柄拾取与实时预览提交。 */
import type {
  AnimationClip,
  ModelFormatProfile,
  SceneDocument,
  Vec3
} from '@workbench/mc-model-anim-engine'
import * as THREE from 'three'
import {
  solveTrailKeyframeDrag,
  solveTrailTangentDrag,
  type MotionTrailOverlayController,
  type TrailHandleHit
} from '../../viewport'

interface OverlayDragContext {
  readonly ray: THREE.Ray
  readonly slotIndex: number
  readonly shiftKey: boolean
  readonly ctrlKey: boolean
  readonly altKey: boolean
}

export interface OverlayDragHook {
  beginDrag(ctx: OverlayDragContext): boolean
  updateDrag(ctx: OverlayDragContext): boolean
  commitDrag(ctx: OverlayDragContext): void
  cancelDrag(): void
}

export interface MotionTrailHookHost {
  readonly getOverlay: () => MotionTrailOverlayController | null
  readonly getDoc: () => SceneDocument | null
  readonly getClips: () => readonly AnimationClip[]
  readonly getClipId: () => string | null
  readonly getVars: () => Readonly<Record<string, number>>
  readonly getProfile?: () => ModelFormatProfile | undefined
  readonly getUnlockPosition?: () => boolean
  readonly onPreviewClips: (clips: readonly AnimationClip[] | null) => void
  readonly onCommitClips: (clips: readonly AnimationClip[]) => void
  readonly onSuggestUnlockPosition?: (boneName: string) => void
  readonly onRequestRender?: () => void
}

interface ActiveTrailDrag {
  readonly hit: TrailHandleHit
  readonly plane: THREE.Plane
  readonly offset: THREE.Vector3
  readonly baseClips: readonly AnimationClip[]
  readonly clipId: string
  latestClips: readonly AnimationClip[]
  changed: boolean
  hintEmitted: boolean
}

function solveHandleDragClips(ctx: {
  readonly drag: ActiveTrailDrag
  readonly targetWorldPos: Vec3
  readonly altKey: boolean
  readonly host: MotionTrailHookHost
}): { readonly clips: readonly AnimationClip[]; readonly suggestUnlockBone: string | null } {
  const doc = ctx.host.getDoc()
  const baseClip = ctx.drag.baseClips.find((c) => c.id === ctx.drag.clipId)
  if (!doc || !baseClip) return { clips: ctx.drag.baseClips, suggestUnlockBone: null }
  const vars = ctx.host.getVars()
  const profile = ctx.host.getProfile?.()
  if (ctx.drag.hit.kind === 'tangent' && ctx.drag.hit.side) {
    const nextClip = solveTrailTangentDrag({
      doc,
      clip: baseClip,
      nodeId: ctx.drag.hit.nodeId,
      keyframeId: ctx.drag.hit.keyframeId,
      side: ctx.drag.hit.side,
      targetWorldPos: ctx.targetWorldPos,
      locked: !ctx.altKey,
      vars,
      profile
    })
    return {
      clips: ctx.drag.baseClips.map((c) => (c.id === nextClip.id ? nextClip : c)),
      suggestUnlockBone: null
    }
  }
  const solved = solveTrailKeyframeDrag({
    doc,
    clip: baseClip,
    nodeId: ctx.drag.hit.nodeId,
    timeSec: ctx.drag.hit.keyframeTime,
    targetWorldPos: ctx.targetWorldPos,
    unlockPosition: ctx.host.getUnlockPosition?.() ?? false,
    vars,
    profile
  })
  return {
    clips: solved.applied
      ? ctx.drag.baseClips.map((c) => (c.id === solved.clip.id ? solved.clip : c))
      : ctx.drag.baseClips,
    suggestUnlockBone: solved.suggestUnlockPosition ? solved.targetBoneName : null
  }
}

function startTrailDrag(
  host: MotionTrailHookHost,
  ctx: OverlayDragContext,
  ptScratch: THREE.Vector3
): ActiveTrailDrag | null {
  const overlay = host.getOverlay()
  if (!overlay) return null
  const hit = overlay.pickHandle(ctx.ray)
  if (!hit) return null
  const clips = host.getClips()
  const activeClip = clips.find((c) => c.id === host.getClipId()) ?? clips[0]
  if (!activeClip) return null
  const planeNormal = ctx.ray.direction.clone().negate().normalize()
  const hitPos = new THREE.Vector3(...hit.worldPos)
  const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(planeNormal, hitPos)
  const intersected = ctx.ray.intersectPlane(plane, ptScratch)
  const offset = intersected ? hitPos.clone().sub(intersected) : new THREE.Vector3()
  return {
    hit,
    plane,
    offset,
    baseClips: clips,
    clipId: activeClip.id,
    latestClips: clips,
    changed: false,
    hintEmitted: false
  }
}

/** 创建 3D 运动轨迹控制点与切线手柄拖拽钩子，拖拽过程实时预览、松手单步提交。 */
export function createMotionTrailOverlayHook(host: MotionTrailHookHost): OverlayDragHook {
  let active: ActiveTrailDrag | null = null
  const ptScratch = new THREE.Vector3()

  return {
    beginDrag(ctx: OverlayDragContext): boolean {
      active = startTrailDrag(host, ctx, ptScratch)
      return active !== null
    },
    updateDrag(ctx: OverlayDragContext): boolean {
      if (!active) return false
      const hitPt = ctx.ray.intersectPlane(active.plane, ptScratch)
      if (!hitPt) return true
      hitPt.add(active.offset)
      const targetWorldPos: Vec3 = [hitPt.x, hitPt.y, hitPt.z]
      const res = solveHandleDragClips({ drag: active, targetWorldPos, altKey: ctx.altKey, host })
      active.latestClips = res.clips
      active.changed = true
      host.onPreviewClips(res.clips)
      if (res.suggestUnlockBone && !active.hintEmitted) {
        active.hintEmitted = true
        host.onSuggestUnlockPosition?.(res.suggestUnlockBone)
      }
      host.onRequestRender?.()
      return true
    },
    commitDrag(): void {
      if (!active) return
      const cur = active
      active = null
      if (cur.changed) host.onCommitClips(cur.latestClips)
      host.onRequestRender?.()
    },
    cancelDrag(): void {
      if (!active) return
      const cur = active
      active = null
      if (cur.changed) host.onPreviewClips(null)
      host.onRequestRender?.()
    }
  }
}
