/** 多层动画混合器：支持加权混合、覆盖（override）、骨骼遮罩与增量（additive）叠播。 */
import type { EulerOrder } from '../../ir'
import { evaluateMolangNumber, type MolangContext } from '../../molang'
import { eulerFromQuatFast } from './blender-math'
import {
  accumulateWeightedSample,
  applyAdditiveSample,
  applyOverrideSample,
  finalizeBonePos,
  finalizeBoneRot,
  finalizeBoneScale
} from './blender-ops'
import {
  acquireBlendPool,
  getOrAllocBone,
  type AnimationBlendLayer,
  type BlendScratchPool,
  type StackAnimationsOptions
} from './blender-pool'
import { evaluateClipTracksInto, type CompiledBoneTrack, type EvaluatedBonePose } from './evaluator'
import { applyLegacySixBoneCompensation } from './legacy-hierarchy'

export type { AnimationBlendLayer, StackAnimationsOptions } from './blender-pool'

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v
}

function resolveLayerWeight(layer: AnimationBlendLayer, opts?: StackAnimationsOptions): number {
  if (layer.weight !== undefined) return clamp01(layer.weight)
  const clip = 'clip' in layer.clip ? layer.clip.clip : layer.clip
  if (clip.blendWeight === undefined) return 1
  const ctx: MolangContext = opts?.molangContext ?? { variables: opts?.variables }
  return clamp01(evaluateMolangNumber(clip.blendWeight, ctx))
}

function populateBasePoseLower(
  basePose: ReadonlyMap<string, EvaluatedBonePose> | undefined,
  pool: BlendScratchPool
): ReadonlyMap<string, EvaluatedBonePose> | undefined {
  pool.basePoseLower.clear()
  if (!basePose) return undefined
  for (const [name, pose] of basePose.entries()) {
    pool.basePoseLower.set(name.toLowerCase(), pose)
  }
  return {
    get: (key: string) => basePose.get(key) ?? pool.basePoseLower.get(key.toLowerCase()),
    has: (key: string) => basePose.has(key) || pool.basePoseLower.has(key.toLowerCase()),
    entries: () => basePose.entries(),
    keys: () => basePose.keys(),
    values: () => basePose.values(),
    forEach: (cb, thisArg) => basePose.forEach(cb, thisArg),
    get size() {
      return basePose.size
    },
    [Symbol.iterator]: () => basePose[Symbol.iterator]()
  }
}

function flushPendingWeighted(
  pool: BlendScratchPool,
  basePose: ReadonlyMap<string, EvaluatedBonePose> | undefined,
  opts: { readonly order: EulerOrder; readonly shortestPath: boolean }
): void {
  for (let i = 0; i < pool.activeList.length; i++) {
    const bone = pool.activeList[i]
    if (!bone || bone.finalized) continue
    const base = basePose?.get(bone.boneName) ?? pool.basePoseLower.get(bone.boneName.toLowerCase())
    finalizeBonePos(bone, base)
    finalizeBoneScale(bone, base)
    finalizeBoneRot(bone, base, { ...opts, pool })
    bone.finalized = true
  }
  if (!basePose) return
  for (const [name, pose] of basePose.entries()) {
    if (pool.boneByName.has(name.toLowerCase())) continue
    const bone = getOrAllocBone(pool, name)
    finalizeBonePos(bone, pose)
    finalizeBoneScale(bone, pose)
    finalizeBoneRot(bone, pose, { ...opts, pool })
    bone.finalized = true
  }
}

function populateMaskLower(
  maskBones: ReadonlySet<string> | undefined,
  pool: BlendScratchPool
): boolean {
  if (!maskBones) return false
  pool.maskLower.clear()
  for (const name of maskBones) pool.maskLower.add(name.toLowerCase())
  return true
}

function ensurePoolVisitors(pool: BlendScratchPool): void {
  if (pool.visitorsReady) return
  pool.visitorsReady = true
  pool.nonAddVisitor = (track: CompiledBoneTrack): void => {
    const lp = pool.layerPass
    if (
      lp.hasMask &&
      !lp.maskBones?.has(track.boneName) &&
      !pool.maskLower.has(track.boneKeyLower)
    ) {
      return
    }
    const bone = getOrAllocBone(pool, track.boneName)
    if (lp.isOverride) applyOverrideSample(bone, track, pool.sampleCtx)
    else accumulateWeightedSample(bone, track, pool.sampleCtx)
  }
  pool.addVisitor = (track: CompiledBoneTrack): void => {
    const lp = pool.layerPass
    if (
      lp.hasMask &&
      !lp.maskBones?.has(track.boneName) &&
      !pool.maskLower.has(track.boneKeyLower)
    ) {
      return
    }
    applyAdditiveSample(getOrAllocBone(pool, track.boneName), track, pool.sampleCtx)
  }
}

function runNonAdditiveLayer(
  layer: AnimationBlendLayer,
  weight: number,
  pool: BlendScratchPool
): void {
  const clip = 'clip' in layer.clip ? layer.clip.clip : layer.clip
  pool.layerPass.maskBones = layer.maskBones
  pool.layerPass.hasMask = populateMaskLower(layer.maskBones, pool)
  pool.layerPass.isOverride = layer.override ?? clip.override
  pool.sampleCtx.weight = weight
  pool.sampleCtx.shortestPath = layer.shortestPath !== false
  pool.evalRun.visitor = pool.nonAddVisitor
  evaluateClipTracksInto(layer.clip, layer.timeSec, pool.evalRun)
}

function runAdditiveQueue(pool: BlendScratchPool): void {
  pool.evalRun.visitor = pool.addVisitor
  for (let i = 0; i < pool.additiveQueue.length; i++) {
    const item = pool.additiveQueue[i]
    if (!item) continue
    pool.layerPass.maskBones = item.layer.maskBones
    pool.layerPass.hasMask = populateMaskLower(item.layer.maskBones, pool)
    pool.sampleCtx.weight = item.weight
    pool.sampleCtx.shortestPath = item.layer.shortestPath !== false
    evaluateClipTracksInto(item.layer.clip, item.layer.timeSec, pool.evalRun)
  }
}

function writePoolToOutPoses(
  pool: BlendScratchPool,
  outPoses: Map<string, EvaluatedBonePose>,
  order: EulerOrder
): void {
  for (let i = 0; i < pool.activeList.length; i++) {
    const b = pool.activeList[i]
    if (!b) continue
    let rotDeg: readonly [number, number, number] | undefined
    let rotQuat: readonly [number, number, number, number] | undefined
    if (b.hasRot) {
      pool.tmpA.x = b.rx
      pool.tmpA.y = b.ry
      pool.tmpA.z = b.rz
      pool.tmpA.w = b.rw
      rotDeg = eulerFromQuatFast(pool.tmpA, order)
      rotQuat = [b.rx, b.ry, b.rz, b.rw]
    }
    outPoses.set(b.boneName, {
      ...(b.hasPos ? { position: [b.px, b.py, b.pz] } : {}),
      ...(rotDeg ? { rotationDeg: rotDeg, rotationQuat: rotQuat } : {}),
      ...(b.hasScale ? { scale: [b.sx, b.sy, b.sz] } : {})
    })
  }
}

function collectAndApplyLayers(
  layers: readonly AnimationBlendLayer[],
  pool: BlendScratchPool,
  opts?: StackAnimationsOptions
): void {
  for (let i = 0; i < layers.length; i++) {
    const layer = layers[i]
    if (!layer) continue
    const weight = resolveLayerWeight(layer, opts)
    if (weight <= 1e-6) continue
    if (layer.additive) pool.additiveQueue.push({ layer, weight })
    else runNonAdditiveLayer(layer, weight, pool)
  }
}

function maybeCompensateLegacy(
  outPoses: Map<string, EvaluatedBonePose>,
  layers: readonly AnimationBlendLayer[],
  opts: { readonly order: EulerOrder; readonly stackOpts?: StackAnimationsOptions }
): void {
  if (!opts.stackOpts?.doc?.virtualTorsoMeta) return
  applyLegacySixBoneCompensation(outPoses, opts.stackOpts.doc, {
    clipOrLayers: layers,
    profile: opts.stackOpts.profile,
    eulerOrder: opts.order
  })
}

/** 叠播多条动画层（加权/覆盖/遮罩/增量），支持复用的 outPoses 输出缓存。 */
export function stackAnimations(
  layers: readonly AnimationBlendLayer[],
  opts?: StackAnimationsOptions
): Map<string, EvaluatedBonePose> {
  const order: EulerOrder = opts?.eulerOrder ?? opts?.profile?.eulerOrder ?? 'ZYX'
  const rawBasePose =
    opts?.basePose && opts.basePose === opts.outPoses ? new Map(opts.basePose) : opts?.basePose
  const outPoses = opts?.outPoses ?? new Map<string, EvaluatedBonePose>()
  outPoses.clear()
  const pool = acquireBlendPool(outPoses)
  ensurePoolVisitors(pool)
  const basePose = populateBasePoseLower(rawBasePose, pool)
  pool.evalRun.opts = opts
  pool.sampleCtx.order = order
  pool.sampleCtx.basePose = basePose
  try {
    collectAndApplyLayers(layers, pool, opts)
    flushPendingWeighted(pool, rawBasePose, { order, shortestPath: true })
    runAdditiveQueue(pool)
    writePoolToOutPoses(pool, outPoses, order)
    maybeCompensateLegacy(outPoses, layers, { order, stackOpts: opts })
  } finally {
    // 清理瞬态上下文引用，避免长期持有外部 SceneDocument 与 basePose
    pool.evalRun.opts = undefined
    pool.sampleCtx.basePose = undefined
    pool.basePoseLower.clear()
  }
  return outPoses
}
