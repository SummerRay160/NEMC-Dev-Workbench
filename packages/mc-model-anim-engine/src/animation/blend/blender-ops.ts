/** 动画混合通道算子：加权累加、覆盖重设基底、增量叠播与通道终值规约。 */
import type { EulerOrder } from '../../ir'
import {
  eulerToQuatInto,
  multiplyQuatsNormInto,
  slerpQuatsInto,
  type MutableBlendBone,
  type MutableQuat
} from './blender-math'
import type { BlendSampleCtx, BlendScratchPool } from './blender-pool'
import type { CompiledBoneTrack, EvaluatedBonePose } from './evaluator'
import type { MutableTrackSample } from '../curves/track-interpolation'

function sampleToQuat(s: MutableTrackSample, order: EulerOrder, out: MutableQuat): void {
  if (s.hasQuat) {
    out.x = s.qx
    out.y = s.qy
    out.z = s.qz
    out.w = s.qw
    return
  }
  eulerToQuatInto(s, order, out)
}

function poseRotToQuat(
  pose: EvaluatedBonePose | undefined,
  order: EulerOrder,
  out: MutableQuat
): boolean {
  if (!pose) return false
  if (pose.rotationQuat) {
    out.x = pose.rotationQuat[0]
    out.y = pose.rotationQuat[1]
    out.z = pose.rotationQuat[2]
    out.w = pose.rotationQuat[3]
    return true
  }
  if (!pose.rotationDeg) return false
  eulerToQuatInto(
    { x: pose.rotationDeg[0], y: pose.rotationDeg[1], z: pose.rotationDeg[2] },
    order,
    out
  )
  return true
}

export function finalizeBonePos(bone: MutableBlendBone, base: EvaluatedBonePose | undefined): void {
  const bp = base?.position
  let bx = 0
  let by = 0
  let bz = 0
  let hasBase = false
  if (bone.hasBasePos) {
    bx = bone.bpx
    by = bone.bpy
    bz = bone.bpz
    hasBase = true
  } else if (bp) {
    bx = bp[0]
    by = bp[1]
    bz = bp[2]
    hasBase = true
  }
  if (bone.hasPos) {
    const inv = bone.posWeight > 1 ? 1 / bone.posWeight : 1
    const rem = Math.max(0, 1 - bone.posWeight)
    bone.px = bx * rem + bone.px * inv
    bone.py = by * rem + bone.py * inv
    bone.pz = bz * rem + bone.pz * inv
  } else if (hasBase) {
    bone.px = bx
    bone.py = by
    bone.pz = bz
    bone.hasPos = true
  }
}

export function finalizeBoneScale(
  bone: MutableBlendBone,
  base: EvaluatedBonePose | undefined
): void {
  const bs = base?.scale
  let bx = 1
  let by = 1
  let bz = 1
  let hasBase = false
  if (bone.hasBaseScale) {
    bx = bone.bsx
    by = bone.bsy
    bz = bone.bsz
    hasBase = true
  } else if (bs) {
    bx = bs[0]
    by = bs[1]
    bz = bs[2]
    hasBase = true
  }
  if (bone.hasScale) {
    const inv = bone.scaleWeight > 1e-6 ? 1 / bone.scaleWeight : 0
    const rem = Math.max(0, 1 - bone.scaleWeight)
    const wCap = Math.min(1, bone.scaleWeight)
    bone.sx = bx * rem + (1 + bone.sx * inv) * wCap
    bone.sy = by * rem + (1 + bone.sy * inv) * wCap
    bone.sz = bz * rem + (1 + bone.sz * inv) * wCap
  } else if (hasBase) {
    bone.sx = bx
    bone.sy = by
    bone.sz = bz
    bone.hasScale = true
  }
}

function readEffectiveBaseRot(
  bone: MutableBlendBone,
  base: EvaluatedBonePose | undefined,
  opts: { readonly order: EulerOrder; readonly out: MutableQuat }
): boolean {
  if (bone.hasBaseRot) {
    opts.out.x = bone.brx
    opts.out.y = bone.bry
    opts.out.z = bone.brz
    opts.out.w = bone.brw
    return true
  }
  return poseRotToQuat(base, opts.order, opts.out)
}

export function finalizeBoneRot(
  bone: MutableBlendBone,
  base: EvaluatedBonePose | undefined,
  opts: {
    readonly order: EulerOrder
    readonly shortestPath: boolean
    readonly pool: BlendScratchPool
  }
): void {
  const { pool } = opts
  const hasBaseRot = readEffectiveBaseRot(bone, base, { order: opts.order, out: pool.tmpA })
  if (bone.hasRot) {
    if (bone.rotWeight >= 1) return
    if (!hasBaseRot) {
      pool.tmpA.x = 0
      pool.tmpA.y = 0
      pool.tmpA.z = 0
      pool.tmpA.w = 1
    }
    pool.tmpB.x = bone.rx
    pool.tmpB.y = bone.ry
    pool.tmpB.z = bone.rz
    pool.tmpB.w = bone.rw
    slerpQuatsInto(pool.tmpA, pool.tmpB, {
      t: bone.rotWeight,
      shortestPath: opts.shortestPath,
      out: pool.tmpC
    })
    bone.rx = pool.tmpC.x
    bone.ry = pool.tmpC.y
    bone.rz = pool.tmpC.z
    bone.rw = pool.tmpC.w
    return
  }
  if (hasBaseRot) {
    bone.rx = pool.tmpA.x
    bone.ry = pool.tmpA.y
    bone.rz = pool.tmpA.z
    bone.rw = pool.tmpA.w
    bone.hasRot = true
  }
}

export function accumulateWeightedSample(
  bone: MutableBlendBone,
  track: CompiledBoneTrack,
  ctx: BlendSampleCtx
): void {
  const { s, weight, pool } = ctx
  if (track.channel === 'position') {
    bone.px += s.x * weight
    bone.py += s.y * weight
    bone.pz += s.z * weight
    bone.posWeight += weight
    bone.hasPos = true
    return
  }
  if (track.channel === 'scale') {
    if (!bone.hasScale) {
      bone.sx = 0
      bone.sy = 0
      bone.sz = 0
      bone.hasScale = true
    }
    bone.sx += (s.x - 1) * weight
    bone.sy += (s.y - 1) * weight
    bone.sz += (s.z - 1) * weight
    bone.scaleWeight += weight
    return
  }
  sampleToQuat(s, ctx.order, pool.tmpA)
  if (!bone.hasRot) {
    bone.rx = pool.tmpA.x
    bone.ry = pool.tmpA.y
    bone.rz = pool.tmpA.z
    bone.rw = pool.tmpA.w
    bone.rotWeight = weight
    bone.hasRot = true
    return
  }
  bone.rotWeight += weight
  pool.tmpB.x = bone.rx
  pool.tmpB.y = bone.ry
  pool.tmpB.z = bone.rz
  pool.tmpB.w = bone.rw
  slerpQuatsInto(pool.tmpB, pool.tmpA, {
    t: weight / bone.rotWeight,
    shortestPath: ctx.shortestPath,
    out: pool.tmpC
  })
  bone.rx = pool.tmpC.x
  bone.ry = pool.tmpC.y
  bone.rz = pool.tmpC.z
  bone.rw = pool.tmpC.w
}

function applyOverrideRot(bone: MutableBlendBone, ctx: BlendSampleCtx): void {
  const { s, weight, pool } = ctx
  if (weight < 1 - 1e-6) {
    finalizeBoneRot(bone, ctx.basePose?.get(bone.boneName), {
      order: ctx.order,
      shortestPath: ctx.shortestPath,
      pool
    })
  }
  sampleToQuat(s, ctx.order, pool.tmpA)
  if (weight >= 1 - 1e-6) {
    bone.brx = pool.tmpA.x
    bone.bry = pool.tmpA.y
    bone.brz = pool.tmpA.z
    bone.brw = pool.tmpA.w
  } else {
    pool.tmpB.x = bone.hasRot ? bone.rx : 0
    pool.tmpB.y = bone.hasRot ? bone.ry : 0
    pool.tmpB.z = bone.hasRot ? bone.rz : 0
    pool.tmpB.w = bone.hasRot ? bone.rw : 1
    slerpQuatsInto(pool.tmpB, pool.tmpA, {
      t: weight,
      shortestPath: ctx.shortestPath,
      out: pool.tmpC
    })
    bone.brx = pool.tmpC.x
    bone.bry = pool.tmpC.y
    bone.brz = pool.tmpC.z
    bone.brw = pool.tmpC.w
  }
  bone.hasBaseRot = true
  bone.hasRot = false
  bone.rotWeight = 0
}

function applyOverridePos(bone: MutableBlendBone, ctx: BlendSampleCtx): void {
  const { s, weight } = ctx
  const inv = 1 - weight
  if (weight < 1 - 1e-6) finalizeBonePos(bone, ctx.basePose?.get(bone.boneName))
  bone.bpx = (bone.hasPos ? bone.px : 0) * inv + s.x * weight
  bone.bpy = (bone.hasPos ? bone.py : 0) * inv + s.y * weight
  bone.bpz = (bone.hasPos ? bone.pz : 0) * inv + s.z * weight
  bone.hasBasePos = true
  bone.hasPos = false
  bone.px = 0
  bone.py = 0
  bone.pz = 0
  bone.posWeight = 0
}

function applyOverrideScale(bone: MutableBlendBone, ctx: BlendSampleCtx): void {
  const { s, weight } = ctx
  const inv = 1 - weight
  if (weight < 1 - 1e-6) finalizeBoneScale(bone, ctx.basePose?.get(bone.boneName))
  bone.bsx = (bone.hasScale ? bone.sx : 1) * inv + s.x * weight
  bone.bsy = (bone.hasScale ? bone.sy : 1) * inv + s.y * weight
  bone.bsz = (bone.hasScale ? bone.sz : 1) * inv + s.z * weight
  bone.hasBaseScale = true
  bone.hasScale = false
  bone.sx = 1
  bone.sy = 1
  bone.sz = 1
  bone.scaleWeight = 0
}

export function applyOverrideSample(
  bone: MutableBlendBone,
  track: CompiledBoneTrack,
  ctx: BlendSampleCtx
): void {
  if (track.channel === 'position') applyOverridePos(bone, ctx)
  else if (track.channel === 'scale') applyOverrideScale(bone, ctx)
  else applyOverrideRot(bone, ctx)
}

export function applyAdditiveSample(
  bone: MutableBlendBone,
  track: CompiledBoneTrack,
  ctx: BlendSampleCtx
): void {
  const { s, weight, pool } = ctx
  if (track.channel === 'position') {
    bone.px = (bone.hasPos ? bone.px : 0) + s.x * weight
    bone.py = (bone.hasPos ? bone.py : 0) + s.y * weight
    bone.pz = (bone.hasPos ? bone.pz : 0) + s.z * weight
    bone.hasPos = true
    return
  }
  if (track.channel === 'scale') {
    const fx = 1 + (s.x - 1) * weight
    const fy = 1 + (s.y - 1) * weight
    const fz = 1 + (s.z - 1) * weight
    bone.sx = bone.hasScale ? bone.sx * fx : fx
    bone.sy = bone.hasScale ? bone.sy * fy : fy
    bone.sz = bone.hasScale ? bone.sz * fz : fz
    bone.hasScale = true
    return
  }
  sampleToQuat(s, ctx.order, pool.tmpA)
  pool.tmpB.x = 0
  pool.tmpB.y = 0
  pool.tmpB.z = 0
  pool.tmpB.w = 1
  slerpQuatsInto(pool.tmpB, pool.tmpA, {
    t: weight,
    shortestPath: ctx.shortestPath,
    out: pool.tmpC
  })
  if (!bone.hasRot) {
    bone.rx = pool.tmpC.x
    bone.ry = pool.tmpC.y
    bone.rz = pool.tmpC.z
    bone.rw = pool.tmpC.w
    bone.hasRot = true
    return
  }
  pool.tmpA.x = bone.rx
  pool.tmpA.y = bone.ry
  pool.tmpA.z = bone.rz
  pool.tmpA.w = bone.rw
  multiplyQuatsNormInto(pool.tmpA, pool.tmpC, pool.tmpB)
  bone.rx = pool.tmpB.x
  bone.ry = pool.tmpB.y
  bone.rz = pool.tmpB.z
  bone.rw = pool.tmpB.w
}
