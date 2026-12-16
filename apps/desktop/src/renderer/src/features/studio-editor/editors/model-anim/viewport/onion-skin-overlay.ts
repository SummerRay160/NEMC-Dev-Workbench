/** 实体半透明洋葱皮叠层：前红后蓝多帧残影，复用统一虚影克隆器且零轨道重编译。 */
import type {
  AnimationBlendLayer,
  AnimationClip,
  EvaluatedBonePose,
  ModelFormatProfile,
  SceneDocument,
  StanceBasePoseConfig
} from '@workbench/mc-model-anim-engine'
import * as THREE from 'three'
import type { AssembledSceneGraph } from '../rendering'
import {
  applyGhostSlotPose,
  cloneGhostRigSlot,
  type GhostPoseScratch,
  type GhostRigSlot
} from './ghost-rig-cloner'
import { serializeTrailStance } from './motion-trail/motion-trail-playhead'

export const MAX_ONION_GHOSTS = 6
const MAX_ONION_SIDE_COUNT = 3

const PRE_RED_RGB: readonly [number, number, number] = [239 / 255, 68 / 255, 68 / 255]
const POST_BLUE_RGB: readonly [number, number, number] = [59 / 255, 130 / 255, 246 / 255]

export interface OnionSkinOverlayConfig {
  readonly enabled: boolean
  readonly preCount: number
  readonly postCount: number
  readonly frameStep: number
  readonly wireframe: boolean
  readonly fps?: number
}

interface OnionSkinSyncInput {
  readonly graph: AssembledSceneGraph | null
  readonly doc: SceneDocument | null
  readonly clip: AnimationClip | null
  readonly currentTime: number
  readonly poseEpoch: number
  readonly attachmentsRevision?: number
  readonly config: OnionSkinOverlayConfig
  readonly vars?: Readonly<Record<string, number>>
  readonly profile?: ModelFormatProfile
  readonly layers?: readonly AnimationBlendLayer[]
  readonly stanceBasePose?: StanceBasePoseConfig
}

interface OnionSkinStats {
  readonly activeGhostCount: number
  readonly evalCount: number
  readonly rebuildCount: number
}

export interface OnionSkinOverlayController {
  readonly root: THREE.Group
  setAttachmentsRevision?(rev: number): void
  sync(input: OnionSkinSyncInput): void
  getStats(): OnionSkinStats
  dispose(): void
}

function clampInt(val: number, min: number, max: number): number {
  const n = Math.round(val)
  return n < min ? min : n > max ? max : n
}

function normalizeConfig(cfg: OnionSkinOverlayConfig) {
  return {
    preCount: clampInt(cfg.preCount, 0, MAX_ONION_SIDE_COUNT),
    postCount: clampInt(cfg.postCount, 0, MAX_ONION_SIDE_COUNT),
    frameStep: clampInt(cfg.frameStep, 1, 10),
    wireframe: Boolean(cfg.wireframe),
    fps: Math.max(1, cfg.fps ?? 30)
  }
}

function resolveGhostTime(clip: AnimationClip, targetTime: number): number {
  const len = Math.max(1e-4, clip.length || 1)
  if (clip.loop === 'loop') return ((targetTime % len) + len) % len
  return Math.max(0, Math.min(len, targetTime))
}

function serializeLayers(layers: readonly AnimationBlendLayer[] | undefined): string {
  if (!layers?.length) return ''
  return layers
    .map((l) => {
      const id = 'clip' in l.clip ? l.clip.clip.id : l.clip.id
      const mask = l.maskBones ? [...l.maskBones].sort().join(',') : ''
      return `${id}:${l.timeSec}:${l.weight ?? 1}:${l.override ? 1 : 0}:${l.additive ? 1 : 0}:${mask}`
    })
    .join(';')
}

function buildSyncSig(
  input: OnionSkinSyncInput,
  norm: ReturnType<typeof normalizeConfig>,
  attRev: number
): string {
  if (!input.config.enabled || !input.graph || !input.clip) return 'disabled'
  const varsKey = input.vars
    ? Object.entries(input.vars)
        .map(([k, v]) => `${k}=${v}`)
        .join('&')
    : ''
  const layersKey = serializeLayers(input.layers)
  const stanceKey = serializeTrailStance(input.stanceBasePose)
  const { preCount, postCount, frameStep, wireframe, fps } = norm
  const t = Number(input.currentTime.toFixed(4))
  return `${input.poseEpoch}|${attRev}|${input.clip.id}|${t}|${preCount}|${postCount}|${frameStep}|${wireframe ? 1 : 0}|${fps}|${varsKey}|${layersKey}|${stanceKey}`
}

function buildDesiredSlotSpecs(
  preCount: number,
  postCount: number
): readonly { readonly kind: 'pre' | 'post'; readonly step: 1 | 2 | 3 }[] {
  const list: { readonly kind: 'pre' | 'post'; readonly step: 1 | 2 | 3 }[] = []
  for (let s = 1; s <= preCount; s++) list.push({ kind: 'pre', step: s as 1 | 2 | 3 })
  for (let s = 1; s <= postCount; s++) list.push({ kind: 'post', step: s as 1 | 2 | 3 })
  return list.slice(0, MAX_ONION_GHOSTS)
}

interface OnionInternalState {
  readonly root: THREE.Group
  readonly slots: Map<string, GhostRigSlot>
  readonly scratch: GhostPoseScratch
  lastGraph: AssembledSceneGraph | null
  lastAttachmentsRevision: number
  externalAttachmentsRevision: number
  lastSig: string
  activeGhostCount: number
  evalCount: number
  rebuildCount: number
}

function getOrCreateGhostSlot(
  st: OnionInternalState,
  graph: AssembledSceneGraph,
  spec: { readonly kind: 'pre' | 'post'; readonly step: 1 | 2 | 3; readonly wireframe: boolean }
): GhostRigSlot {
  const key = `${spec.kind}_${spec.step}_${spec.wireframe ? 'wf' : 'solid'}`
  const existing = st.slots.get(key)
  if (existing) return existing
  const created = cloneGhostRigSlot(graph, {
    rgb: spec.kind === 'pre' ? PRE_RED_RGB : POST_BLUE_RGB,
    opacity: 0.28 / spec.step,
    wireframe: spec.wireframe,
    name: `onion_${spec.kind}_${spec.step}`,
    initialVisible: false
  })
  st.slots.set(key, created)
  st.root.add(created.root)
  st.rebuildCount += 1
  return created
}

function clearSlotRoots(st: OnionInternalState): void {
  for (const slot of st.slots.values()) st.root.remove(slot.root)
  st.slots.clear()
  st.activeGhostCount = 0
}

function syncOnionState(st: OnionInternalState, input: OnionSkinSyncInput): void {
  const attRev = input.attachmentsRevision ?? st.externalAttachmentsRevision
  if (input.graph !== st.lastGraph || attRev !== st.lastAttachmentsRevision) {
    clearSlotRoots(st)
    st.lastGraph = input.graph
    st.lastAttachmentsRevision = attRev
    st.lastSig = ''
  }
  const norm = normalizeConfig(input.config)
  const sig = buildSyncSig(input, norm, attRev)
  if (sig === st.lastSig) return
  st.lastSig = sig
  for (const s of st.slots.values()) s.root.visible = false
  if (sig === 'disabled' || !input.graph || !input.clip) {
    st.root.visible = false
    st.activeGhostCount = 0
    return
  }
  const specs = buildDesiredSlotSpecs(norm.preCount, norm.postCount)
  const dtStep = norm.frameStep / norm.fps
  for (const spec of specs) {
    const slot = getOrCreateGhostSlot(st, input.graph, { ...spec, wireframe: norm.wireframe })
    const rawTime =
      spec.kind === 'pre'
        ? input.currentTime - spec.step * dtStep
        : input.currentTime + spec.step * dtStep
    applyGhostSlotPose(
      slot,
      {
        clip: input.clip,
        doc: input.doc,
        timeSec: resolveGhostTime(input.clip, rawTime),
        profile: input.profile,
        vars: input.vars,
        layers: input.layers,
        stanceBasePose: input.stanceBasePose
      },
      st.scratch
    )
    slot.root.visible = true
    st.evalCount += 1
  }
  st.activeGhostCount = specs.length
  st.root.visible = st.activeGhostCount > 0
}

/** 创建实体半透明洋葱皮控制器，缓存克隆骨架并在空闲旋转时保持零求值开销。 */
export function createOnionSkinOverlay(): OnionSkinOverlayController {
  const root = new THREE.Group()
  root.name = 'model_anim_onion_skin'
  root.visible = false
  const st: OnionInternalState = {
    root,
    slots: new Map(),
    scratch: {
      poseMap: new Map<string, EvaluatedBonePose>(),
      quat: new THREE.Quaternion(),
      invMat: new THREE.Matrix4()
    },
    lastGraph: null,
    lastAttachmentsRevision: 0,
    externalAttachmentsRevision: 0,
    lastSig: '',
    activeGhostCount: 0,
    evalCount: 0,
    rebuildCount: 0
  }
  return {
    root,
    setAttachmentsRevision: (rev: number) => {
      st.externalAttachmentsRevision = rev
    },
    sync: (input: OnionSkinSyncInput) => syncOnionState(st, input),
    getStats: () => ({
      activeGhostCount: st.activeGhostCount,
      evalCount: st.evalCount,
      rebuildCount: st.rebuildCount
    }),
    dispose(): void {
      clearSlotRoots(st)
      st.scratch.poseMap.clear()
      st.lastGraph = null
      st.lastSig = ''
    }
  }
}
