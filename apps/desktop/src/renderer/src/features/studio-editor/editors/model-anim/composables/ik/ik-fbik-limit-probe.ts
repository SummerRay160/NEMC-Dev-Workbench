/** FBIK 求解关节限位触边探测：收集实际贴近或触发关节角限位的骨骼集合。 */
import {
  augmentDocWithDistalTips,
  eulerFromQuat,
  fbikTipNameOf,
  needsVirtualDistalTip,
  type FbikRigContext,
  type RigJointLimit,
  type RigPhysicsMeta,
  type Vec3,
  type Vec4
} from '@workbench/mc-model-anim-engine'

export { augmentDocWithDistalTips, fbikTipNameOf, needsVirtualDistalTip }

function findJointLimit(
  limits: Readonly<Record<string, RigJointLimit>>,
  boneName: string
): RigJointLimit | undefined {
  const direct = limits[boneName]
  if (direct) return direct
  const lower = boneName.toLowerCase()
  for (const [k, v] of Object.entries(limits)) {
    if (k.toLowerCase() === lower) return v
  }
  return undefined
}

const wrapDeg180 = (deg: number): number => ((((deg + 180) % 360) + 360) % 360) - 180

function isAxisClamped(opts: {
  readonly v: number
  readonly lo: number
  readonly hi: number
  readonly maxResidual: number
}): boolean {
  if (opts.hi - opts.lo <= 1e-3) return false
  if (Math.abs(opts.v) <= 0.5 && opts.maxResidual <= 0.05) return false
  return opts.v <= opts.lo + 0.5 || opts.v >= opts.hi - 0.5
}

function isBoneAtJointLimit(opts: {
  readonly rigCtx: FbikRigContext
  readonly localQuats: Float64Array
  readonly boneName: string
  readonly limit: RigJointLimit
  readonly maxResidual: number
}): boolean {
  const idx = opts.rigCtx.hierarchy.indexByNameLower.get(opts.boneName.toLowerCase())
  if (idx === undefined) return false
  const i4 = idx * 4
  const i3 = idx * 3
  const q = opts.localQuats
  const lq: Vec4 = [q[i4] ?? 0, q[i4 + 1] ?? 0, q[i4 + 2] ?? 0, q[i4 + 3] ?? 1]
  const deg = eulerFromQuat(lq, opts.rigCtx.eulerOrder)
  const base = opts.rigCtx.baseLocalEulers
  const rel: Vec3 = [
    wrapDeg180(deg[0] - (base[i3] ?? 0)),
    wrapDeg180(deg[1] - (base[i3 + 1] ?? 0)),
    wrapDeg180(deg[2] - (base[i3 + 2] ?? 0))
  ]
  return [0, 1, 2].some((ax) =>
    isAxisClamped({
      v: rel[ax] as number,
      lo: opts.limit.min[ax] as number,
      hi: opts.limit.max[ax] as number,
      maxResidual: opts.maxResidual
    })
  )
}

export function collectClampedBones(opts: {
  readonly rigMeta: RigPhysicsMeta
  readonly rigCtx: FbikRigContext
  readonly localQuats: Float64Array
  readonly touched: ReadonlySet<string>
  readonly maxResidual: number
}): Set<string> {
  const out = new Set<string>()
  for (const bName of opts.touched) {
    const limit = findJointLimit(opts.rigMeta.jointLimits, bName)
    if (!limit) continue
    if (
      isBoneAtJointLimit({
        rigCtx: opts.rigCtx,
        localQuats: opts.localQuats,
        boneName: bName,
        limit,
        maxResidual: opts.maxResidual
      })
    ) {
      out.add(bName)
    }
  }
  return out
}
