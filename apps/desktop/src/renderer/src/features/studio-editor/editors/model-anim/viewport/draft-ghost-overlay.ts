/** 草稿提案半透明叠影控制器：在 3D 视口内同步呈现 Live 实体与着色的 Draft 虚影对照。 */
import type {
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

const DEFAULT_GHOST_RGB: readonly [number, number, number] = [91 / 255, 155 / 255, 255 / 255]
export const DRAFT_GHOST_OPACITY = 0.42

/** 从当前主题 CSS 变量 --nw-info 解析草稿虚影色调，非 DOM 环境回退默认蓝。 */
export function resolveDraftGhostRgb(): readonly [number, number, number] {
  if (typeof document === 'undefined' || typeof getComputedStyle === 'undefined') {
    return DEFAULT_GHOST_RGB
  }
  const raw = getComputedStyle(document.documentElement).getPropertyValue('--nw-info').trim()
  if (!raw) return DEFAULT_GHOST_RGB
  const color = new THREE.Color()
  color.setStyle(raw)
  return [color.r, color.g, color.b]
}

export interface DraftGhostOverlayInput {
  readonly enabled: boolean
  readonly graph: AssembledSceneGraph | null
  readonly doc: SceneDocument | null
  readonly draftClip: AnimationClip | null
  readonly currentTime: number
  readonly poseEpoch: number
  readonly clipDataEpoch?: number
  readonly attachmentsRevision?: number
  readonly vars?: Readonly<Record<string, number>>
  readonly profile?: ModelFormatProfile
  readonly stanceBasePose?: StanceBasePoseConfig
}

export interface DraftGhostOverlayController {
  readonly root: THREE.Group
  setAttachmentsRevision?(rev: number): void
  sync(input: DraftGhostOverlayInput): void
  getStats(): {
    readonly active: boolean
    readonly evalCount: number
    readonly rebuildCount: number
  }
  dispose(): void
}

const DRAFT_CLIP_IDS = new WeakMap<AnimationClip, number>()
let nextDraftClipId = 1
function draftClipRefId(clip: AnimationClip): number {
  let id = DRAFT_CLIP_IDS.get(clip)
  if (!id) {
    id = nextDraftClipId++
    DRAFT_CLIP_IDS.set(clip, id)
  }
  return id
}

function serializeBoneOffsets(offsets: StanceBasePoseConfig['boneOffsets']): string {
  return Object.entries(offsets)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}:${v.position?.join(',') ?? ''}:${v.rotation?.join(',') ?? ''}`)
    .join(';')
}

function buildSyncSig(input: DraftGhostOverlayInput, attRev: number, tintKey: string): string {
  if (!input.enabled || !input.graph || !input.draftClip) return 'disabled'
  const varsKey = input.vars
    ? Object.entries(input.vars)
        .map(([k, v]) => `${k}=${v}`)
        .join('&')
    : ''
  const st = input.stanceBasePose
  const stanceKey = st?.enabled
    ? `1:${st.squatDepth}:${st.armBend ?? 0}:${serializeBoneOffsets(st.boneOffsets)}`
    : '0'
  const t = Number(input.currentTime.toFixed(4))
  const clipEpoch = input.clipDataEpoch ?? input.poseEpoch
  return `${clipEpoch}|${draftClipRefId(input.draftClip)}|${attRev}|${tintKey}|${input.draftClip.id}|${t}|${varsKey}|${stanceKey}`
}

interface InternalState {
  readonly root: THREE.Group
  readonly scratch: GhostPoseScratch
  slot: GhostRigSlot | null
  lastGraph: AssembledSceneGraph | null
  lastAttachmentsRevision: number
  externalAttachmentsRevision: number
  cachedRgb: readonly [number, number, number] | null
  cachedTintKey: string
  lastTintKey: string
  lastSig: string
  active: boolean
  evalCount: number
  rebuildCount: number
}

function clearSlot(st: InternalState): void {
  if (st.slot) {
    st.root.remove(st.slot.root)
    st.slot = null
  }
  st.active = false
}

function ensureCachedTint(st: InternalState): readonly [number, number, number] {
  if (!st.cachedRgb) {
    st.cachedRgb = resolveDraftGhostRgb()
    st.cachedTintKey = st.cachedRgb.map((v) => v.toFixed(4)).join(',')
  }
  return st.cachedRgb
}

function syncDraftGhostState(st: InternalState, input: DraftGhostOverlayInput): void {
  if (!input.enabled || !input.graph || !input.draftClip) {
    if (st.lastSig !== 'disabled') {
      st.lastSig = 'disabled'
      st.root.visible = false
      st.active = false
    }
    return
  }
  const rgb = ensureCachedTint(st)
  const tintKey = st.cachedTintKey
  const attRev = input.attachmentsRevision ?? st.externalAttachmentsRevision
  if (
    input.graph !== st.lastGraph ||
    attRev !== st.lastAttachmentsRevision ||
    tintKey !== st.lastTintKey
  ) {
    clearSlot(st)
    st.lastGraph = input.graph
    st.lastAttachmentsRevision = attRev
    st.lastTintKey = tintKey
    st.lastSig = ''
  }
  const sig = buildSyncSig(input, attRev, tintKey)
  if (sig === st.lastSig) return
  st.lastSig = sig
  if (!st.slot) {
    st.slot = cloneGhostRigSlot(input.graph, {
      rgb,
      opacity: DRAFT_GHOST_OPACITY,
      name: 'model_anim_draft_ghost_rig'
    })
    st.root.add(st.slot.root)
    st.rebuildCount += 1
  }
  applyGhostSlotPose(
    st.slot,
    {
      clip: input.draftClip,
      doc: input.doc,
      timeSec: input.currentTime,
      profile: input.profile,
      vars: input.vars,
      stanceBasePose: input.stanceBasePose
    },
    st.scratch
  )
  st.evalCount += 1
  st.active = true
  st.root.visible = true
}

function attachDraftThemeObserver(st: InternalState): MutationObserver | null {
  if (typeof MutationObserver === 'undefined' || typeof document === 'undefined') return null
  const observer = new MutationObserver(() => {
    st.cachedRgb = null
    st.cachedTintKey = ''
  })
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['style', 'class', 'data-theme']
  })
  return observer
}

/** 创建草稿半透明虚影控制器，复用几何与着色材质池并在空闲旋转时保持零重算。 */
export function createDraftGhostOverlay(): DraftGhostOverlayController {
  const root = new THREE.Group()
  root.name = 'model_anim_draft_ghost'
  root.visible = false
  const st: InternalState = {
    root,
    scratch: {
      poseMap: new Map<string, EvaluatedBonePose>(),
      quat: new THREE.Quaternion(),
      invMat: new THREE.Matrix4()
    },
    slot: null,
    lastGraph: null,
    lastAttachmentsRevision: 0,
    externalAttachmentsRevision: 0,
    cachedRgb: null,
    cachedTintKey: '',
    lastTintKey: '',
    lastSig: '',
    active: false,
    evalCount: 0,
    rebuildCount: 0
  }
  const themeObserver = attachDraftThemeObserver(st)
  return {
    root,
    setAttachmentsRevision: (rev: number) => {
      st.externalAttachmentsRevision = rev
    },
    sync: (input: DraftGhostOverlayInput) => syncDraftGhostState(st, input),
    getStats: () => ({
      active: st.active,
      evalCount: st.evalCount,
      rebuildCount: st.rebuildCount
    }),
    dispose(): void {
      themeObserver?.disconnect()
      clearSlot(st)
      st.scratch.poseMap.clear()
      st.lastGraph = null
      st.lastSig = ''
    }
  }
}
