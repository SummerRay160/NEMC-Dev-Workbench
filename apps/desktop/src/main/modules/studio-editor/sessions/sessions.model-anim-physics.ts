/** 程序化物理模拟用例：次级弹簧链、Transform 空间切换、解析抛物线瞄准与 Rapier 刚体抛接弹跳。 */
import {
  convertWorldSamplesToLocalDelta,
  encodeBedrockAnimation,
  eulerFromQuat,
  getFormatProfile,
  quatFromEuler,
  quatMultiply,
  quatNormalize,
  solveParabolicArcFromApex,
  solveParabolicArcFromTarget,
  unbakeSamplesToBoneTracks,
  vec3Sub,
  type AnimationClip,
  type BoneGroupNode,
  type EulerOrder,
  type PhysicsStepSample,
  type SceneDocument,
  type StanceBasePoseConfig,
  type Vec3,
  type Vec4
} from '@workbench/mc-model-anim-engine'
import { fail, isOk, ok, type Result } from '@workbench/shared'
import type {
  AnimSimulatePhysicsInput,
  AnimSimulatePhysicsResult,
  SimulatePhysicsRpcResult
} from '../../../../shared/dto/studio-editor'
import type { EditorRendererRpcPort } from '../studio-editor.ports'
import { writeAnimEditResult } from './sessions.model-anim-draft'
import { resolveModelAnimContext, type ResolvedModelAnimContext } from './sessions.model-anim-ops'
import {
  mergePhysicsTracks,
  runSecondaryOrSpaceSwitch,
  type SimModeResult
} from './sessions.model-anim-physics-tracks'
import { ensureModelAnimRuntime } from './sessions.model-anim-virtual'
import type { EditorSession } from './sessions.registry'
import type { EditorRuntimeContext } from './sessions.state'

function solveApexArc(input: AnimSimulatePhysicsInput, startPos: Vec3, targetPos: Vec3) {
  const gravityY = input.gravityY ?? -157.12
  return input.apexPos
    ? solveParabolicArcFromApex({
        startPos,
        apexPos: [...input.apexPos],
        targetPos,
        gravityY,
        sampleCount: 30
      })
    : solveParabolicArcFromTarget({
        startPos,
        targetPos,
        arcHeightOffset: input.arcHeightOffset ?? 16,
        gravityY,
        sampleCount: 30
      })
}

function resolveStaticCompensation(opts: {
  readonly doc: SceneDocument
  readonly boneName: string
  readonly eulerOrder: EulerOrder
  readonly useQuatFk: boolean
}): { readonly staticRot: Vec3; readonly staticQuat: Vec4 | null } {
  if (opts.useQuatFk) return { staticRot: [0, 0, 0], staticQuat: null }
  const lower = opts.boneName.toLowerCase()
  const bone = Object.values(opts.doc.nodes).find(
    (n): n is BoneGroupNode => n.kind === 'group' && n.name.toLowerCase() === lower
  )
  const staticRot: Vec3 = bone?.rotation ?? [0, 0, 0]
  const hasStatic = Math.abs(staticRot[0]) + Math.abs(staticRot[1]) + Math.abs(staticRot[2]) > 1e-6
  return { staticRot, staticQuat: hasStatic ? quatFromEuler(staticRot, opts.eulerOrder) : null }
}

function toLocalPhysicsSamples(opts: {
  readonly doc: SceneDocument
  readonly boneName: string
  readonly worldSamples: readonly {
    readonly time: number
    readonly position: Vec3
    readonly rotationQuat: Vec4
  }[]
  readonly clip: AnimationClip
  readonly stanceBasePose?: StanceBasePoseConfig
  readonly eulerOrder: EulerOrder
  readonly useQuatFk: boolean
  readonly launchTimeSec: number
  readonly bounceTimestampsSec?: readonly number[]
}): { readonly samples: PhysicsStepSample[]; readonly usedEulerComp: boolean } {
  const localDeltas = convertWorldSamplesToLocalDelta({
    doc: opts.doc,
    boneName: opts.boneName,
    samples: opts.worldSamples,
    baseClip: opts.clip,
    stanceBasePose: opts.stanceBasePose,
    eulerOrder: opts.eulerOrder,
    launchTimeSec: opts.launchTimeSec
  })
  const { staticRot, staticQuat } = resolveStaticCompensation(opts)
  const bounces = opts.bounceTimestampsSec ?? []
  const samples = localDeltas.map((d) => {
    const deltaQuat = quatFromEuler(d.rotationDeltaDeg, opts.eulerOrder)
    const animQuat = staticQuat
      ? quatFromEuler(
          vec3Sub(
            eulerFromQuat(quatNormalize(quatMultiply(staticQuat, deltaQuat)), opts.eulerOrder),
            staticRot
          ),
          opts.eulerOrder
        )
      : deltaQuat
    return {
      time: d.time,
      position: d.positionDelta,
      quaternion: animQuat,
      linearVel: [0, 0, 0] as Vec3,
      angularVel: [0, 0, 0] as Vec3,
      contactCount: bounces.some((b) => Math.abs(b - d.time) < 0.02) ? 1 : 0,
      sleeping: false
    }
  })
  return { samples, usedEulerComp: staticQuat !== null }
}

function runAnalyticApexAim(opts: {
  readonly doc: SceneDocument
  readonly clip: AnimationClip
  readonly input: AnimSimulatePhysicsInput
  readonly stanceBasePose?: StanceBasePoseConfig
}): SimModeResult {
  const { doc, clip, input, stanceBasePose } = opts
  const profile = getFormatProfile(doc.formatId)
  const order = profile.eulerOrder
  const useQuatFk = Boolean(stanceBasePose?.enabled || profile.quaternionInterpolation)
  const t0 = input.startTimeSec ?? 0
  const startPos: Vec3 = input.startPos ? [...input.startPos] : [0, 12, 0]
  const targetPos: Vec3 = input.targetPos ? [...input.targetPos] : [0, 0, 24]
  const sol = solveApexArc(input, startPos, targetPos)
  const idQuat: Vec4 = [0, 0, 0, 1]
  const { samples, usedEulerComp } = toLocalPhysicsSamples({
    doc,
    boneName: input.boneName,
    worldSamples: sol.previewPoints.map((pt, i) => ({
      time: Number(
        ((sol.flightTimeSec * i) / Math.max(1, sol.previewPoints.length - 1)).toFixed(4)
      ),
      position: pt,
      rotationQuat: idQuat
    })),
    clip,
    stanceBasePose,
    eulerOrder: order,
    useQuatFk,
    launchTimeSec: t0
  })
  const unbaked = unbakeSamplesToBoneTracks({
    samples,
    boneName: input.boneName,
    eulerOrder: order,
    posTolerance: input.posTolerance,
    rotToleranceDeg: input.rotToleranceDeg
  })
  const endTimeSec = Number((t0 + sol.flightTimeSec).toFixed(4))
  return {
    nextClip: mergePhysicsTracks(clip, [unbaked.posTrack, unbaked.rotTrack], {
      startTimeSec: t0,
      endTimeSec,
      forceEulerRot: usedEulerComp
    }),
    apexTimeSec: Number((t0 + sol.timeToApexSec).toFixed(4)),
    apexPos: sol.apexPos,
    bounceTimestampsSec: [],
    keyframeCount: unbaked.keyframeCount,
    endTimeSec
  }
}

function unbakeRapierSamples(
  res: SimulatePhysicsRpcResult,
  opts: {
    readonly doc: SceneDocument
    readonly clip: AnimationClip
    readonly stanceBasePose?: StanceBasePoseConfig
    readonly input: AnimSimulatePhysicsInput
    readonly startTimeSec: number
    readonly endTimeSec: number
  }
): SimModeResult {
  const profile = getFormatProfile(opts.doc.formatId)
  const order = profile.eulerOrder
  const useQuatFk = Boolean(opts.stanceBasePose?.enabled || profile.quaternionInterpolation)
  const { samples, usedEulerComp } = toLocalPhysicsSamples({
    doc: opts.doc,
    boneName: opts.input.boneName,
    worldSamples: res.samples.map((s) => ({
      time: Math.max(0, s.timeSec - opts.startTimeSec),
      position: s.position,
      rotationQuat: quatFromEuler(s.rotationDeg, order)
    })),
    clip: opts.clip,
    stanceBasePose: opts.stanceBasePose,
    eulerOrder: order,
    useQuatFk,
    launchTimeSec: opts.startTimeSec,
    bounceTimestampsSec: res.bounceTimestampsSec
  })
  const unbaked = unbakeSamplesToBoneTracks({
    samples,
    boneName: opts.input.boneName,
    eulerOrder: order,
    posTolerance: opts.input.posTolerance,
    rotToleranceDeg: opts.input.rotToleranceDeg
  })
  return {
    nextClip: mergePhysicsTracks(opts.clip, [unbaked.posTrack, unbaked.rotTrack], {
      startTimeSec: opts.startTimeSec,
      endTimeSec: opts.endTimeSec,
      forceEulerRot: usedEulerComp
    }),
    apexTimeSec: res.apexTimeSec,
    apexPos: res.apexPos,
    bounceTimestampsSec: res.bounceTimestampsSec,
    keyframeCount: unbaked.keyframeCount,
    endTimeSec: opts.endTimeSec
  }
}

async function runRapierPhysicsViaRpc(
  ctx: EditorRuntimeContext,
  opts: {
    readonly session: EditorSession
    readonly rpc?: EditorRendererRpcPort
    readonly resolved: ResolvedModelAnimContext
    readonly clip: AnimationClip
    readonly input: AnimSimulatePhysicsInput
  }
): Promise<Result<SimModeResult>> {
  const { session, rpc, resolved, clip, input } = opts
  const win = ctx.windows.windowOfTab(session.tabId)
  if (!win || !rpc) {
    return fail('invalid', '渲染器物理服务不可用', { code: 'editor_renderer_unavailable' })
  }
  const startTimeSec = input.startTimeSec ?? 0
  const endTimeSec = input.endTimeSec ?? Math.max(startTimeSec + 1, clip.length)
  const rpcRes = await rpc.request({
    windowId: win.windowId,
    tabId: session.tabId,
    method: 'model-anim:simulate-physics',
    params: {
      tabId: session.tabId,
      mode: input.mode === 'obb_bounce' ? 'obb_bounce' : 'throw_catch',
      boneName: input.boneName,
      clipName: clip.name,
      startTimeSec,
      endTimeSec,
      startPos: input.startPos,
      targetPos: input.targetPos,
      ...(input.arcHeightOffset !== undefined ? { arcHeightOffset: input.arcHeightOffset } : {}),
      initialVelocity: input.initialVelocity,
      initialAngularVelDeg: input.initialAngularVelDeg,
      gravityY: input.gravityY,
      groundY: input.groundY,
      restitution: input.restitution,
      friction: input.friction,
      animText: resolved.effectiveAnimText,
      sidecarJson: JSON.stringify(resolved.sidecar),
      previewModel: ensureModelAnimRuntime(session).previewModel
    }
  })
  if (!isOk(rpcRes)) return rpcRes
  return ok(
    unbakeRapierSamples(rpcRes.value, {
      doc: resolved.doc,
      clip,
      stanceBasePose: resolved.sidecar.stanceBasePose,
      input,
      startTimeSec,
      endTimeSec
    })
  )
}

function dispatchPhysicsMode(
  ctx: EditorRuntimeContext,
  opts: {
    readonly session: EditorSession
    readonly rpc?: EditorRendererRpcPort
    readonly v: ResolvedModelAnimContext
    readonly clip: AnimationClip
    readonly input: AnimSimulatePhysicsInput
  }
): Promise<Result<SimModeResult>> {
  const { input, v, clip } = opts
  if (input.mode === 'secondary_spring' || input.mode === 'space_switch') {
    return Promise.resolve(ok(runSecondaryOrSpaceSwitch(v, clip, input)))
  }
  if (input.mode === 'apex_aim') {
    return Promise.resolve(
      ok(
        runAnalyticApexAim({
          doc: v.doc,
          clip,
          input,
          stanceBasePose: v.sidecar.stanceBasePose
        })
      )
    )
  }
  return runRapierPhysicsViaRpc(ctx, {
    session: opts.session,
    rpc: opts.rpc,
    resolved: v,
    clip,
    input
  })
}

/** 执行物理模拟（次级弹簧/空间切换/弹道瞄准/Rapier 刚体抛接弹跳）并抽稀烘焙入草稿。 */
export async function animSimulatePhysicsOp(
  ctx: EditorRuntimeContext,
  opts: {
    readonly session: EditorSession
    readonly rpc?: EditorRendererRpcPort
    readonly input: AnimSimulatePhysicsInput
  }
): Promise<Result<AnimSimulatePhysicsResult>> {
  const { session, rpc, input } = opts
  const target = input.target ?? 'draft'
  const resolvedRes = await resolveModelAnimContext(ctx, session, {
    target,
    clipName: input.clipName,
    requireClip: true
  })
  if (!isOk(resolvedRes)) return resolvedRes
  const v = resolvedRes.value
  if (!v.activeClip || !v.targetSource) {
    return fail('invalid', '未找到可用的动画剪辑', { code: 'studio_anim_clip_not_found' })
  }
  const simRes = await dispatchPhysicsMode(ctx, { session, rpc, v, clip: v.activeClip, input })
  if (!isOk(simRes)) return simRes
  const simOut = simRes.value
  const encoded = encodeBedrockAnimation(
    v.clips.map((c) => (c.name === simOut.nextClip.name ? simOut.nextClip : c)),
    { rawText: v.effectiveAnimText, preserveJsonc: true }
  )
  const summary = writeAnimEditResult(ctx, session, {
    target,
    label: `Physics:${input.mode}`,
    targetSource: v.targetSource,
    mountedFilePath: v.mountedFilePath,
    liveAnimText: v.liveAnimText,
    nextAnimText: encoded.text
  })
  return ok({
    tabId: session.tabId,
    target,
    clipName: simOut.nextClip.name,
    mode: input.mode,
    boneName: input.boneName,
    startTimeSec: input.startTimeSec ?? 0,
    endTimeSec: simOut.endTimeSec,
    apexTimeSec: simOut.apexTimeSec,
    apexPos: simOut.apexPos,
    bounceTimestampsSec: simOut.bounceTimestampsSec,
    keyframeCount: simOut.keyframeCount,
    posTolerance: input.posTolerance ?? 0.15,
    rotToleranceDeg: input.rotToleranceDeg ?? 1.0,
    draftSummary: summary
  })
}
