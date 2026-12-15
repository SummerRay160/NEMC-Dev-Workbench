/** 战斗基准姿态资产标识追踪、形变模式切换偏移保护与选区回退同步。 */
import {
  computeStancePoseFromDepth,
  type RigPhysicsMeta,
  type SceneDocument,
  type StanceBasePoseConfig,
  type StancePoseBoneOffset
} from '@workbench/mc-model-anim-engine'
import { toRaw, type ComputedRef } from 'vue'
import { remapSelectedNodeIdsOnDocChange, sanitizeStanceBasePose } from './rig-sidecar-codec'
import type { RigPhysicsState } from './rig-sidecar-io'

const PROCEDURAL_STANCE_OFFSETS = new WeakSet<Readonly<Record<string, StancePoseBoneOffset>>>()

function computeProceduralOffsets(
  doc: SceneDocument,
  meta: RigPhysicsMeta,
  opts: {
    readonly squatDepth: number
    readonly armBend: number
    readonly eulerOrder?: 'ZYX' | 'XYZ'
  }
): Readonly<Record<string, StancePoseBoneOffset>> {
  const offsets = computeStancePoseFromDepth(doc, meta, opts)
  PROCEDURAL_STANCE_OFFSETS.add(offsets)
  return offsets
}

/** 计算稳定资产标识：仅在切换模型文件或源内容变更时变化，不随形变参数变化。 */
export function resolveActiveAssetIdentity(opts: {
  readonly projectId: string | null
  readonly sourceSig: string
  readonly sourceDoc: SceneDocument | null
}): string {
  const pid = opts.projectId ?? ''
  if (opts.sourceSig) return `${pid}::${opts.sourceSig}`
  if (!opts.sourceDoc) return ''
  return `${pid}::doc:${opts.sourceDoc.formatId}:${opts.sourceDoc.modelIdentifier ?? ''}:${opts.sourceDoc.name}`
}

function shouldRecomputeStanceOffsets(
  prev: StanceBasePoseConfig,
  next: StanceBasePoseConfig
): boolean {
  const arm = next.armBend ?? 0
  const prevArm = prev.armBend ?? 0
  if (next.squatDepth !== prev.squatDepth || arm !== prevArm) return true
  const hasParam = next.squatDepth > 1e-6 || arm > 1e-6
  return hasParam && Object.keys(next.boneOffsets).length === 0
}

/** 创建战斗基准姿态写入器：仅在深度参数变更或无偏移时按高度重算骨骼偏移。 */
export function buildStanceBasePoseSetter(
  st: RigPhysicsState,
  ctx: {
    readonly effectiveRenderDoc: ComputedRef<SceneDocument | null>
    readonly effectiveRenderMeta: ComputedRef<RigPhysicsMeta | null>
  },
  triggerSave: () => void
) {
  return (next: StanceBasePoseConfig, opts?: { readonly recomputeFromDepth?: boolean }): void => {
    const prev = st.stanceBasePose.value
    const sanitized = sanitizeStanceBasePose(next)
    const allowRecompute = opts?.recomputeFromDepth !== false
    const doc = ctx.effectiveRenderDoc.value ?? st.opts.sourceDoc.value
    const meta = ctx.effectiveRenderMeta.value ?? st.baseRigMeta.value
    const boneOffsets =
      allowRecompute && shouldRecomputeStanceOffsets(prev, sanitized) && doc && meta
        ? computeProceduralOffsets(doc, meta, {
            squatDepth: sanitized.squatDepth,
            armBend: sanitized.armBend ?? 0,
            eulerOrder: st.opts.profile.value?.eulerOrder
          })
        : sanitized.boneOffsets
    st.stanceBasePose.value = { ...sanitized, boneOffsets }
    triggerSave()
  }
}

function shouldRecomputeStanceOnDocChange(
  st: RigPhysicsState,
  ctx: {
    readonly effectiveRenderMeta: ComputedRef<RigPhysicsMeta | null>
    readonly assetChanged: boolean
  },
  nextDoc: SceneDocument | null
): boolean {
  if (st.hydrating || st.loadingSidecar.value || ctx.assetChanged) return false
  if (!nextDoc || !ctx.effectiveRenderMeta.value) return false
  const curStance = st.stanceBasePose.value
  const hasOffsets = Object.keys(curStance.boneOffsets).length > 0
  if (hasOffsets && !PROCEDURAL_STANCE_OFFSETS.has(toRaw(curStance.boneOffsets))) return false
  return curStance.squatDepth > 1e-6 || (curStance.armBend ?? 0) > 1e-6
}

function syncSelectionOnDocChange(
  st: RigPhysicsState,
  docs: {
    readonly nextDoc: SceneDocument | null
    readonly prevDoc: SceneDocument | null | undefined
  }
): void {
  const sel = st.opts.getSelectedNodeIds()
  if (sel.length === 0) return
  const remapped = remapSelectedNodeIdsOnDocChange(docs.prevDoc ?? null, docs.nextDoc, sel)
  if (remapped.length !== sel.length || remapped.some((id, i) => id !== sel[i])) {
    st.opts.onSelectNodes(remapped)
  }
}

/** 在渲染文档重建时保护既有姿态偏移不被形变模式切换覆写，并同步回退选区。 */
export function syncStanceAndSelectionOnDocChange(
  st: RigPhysicsState,
  ctx: {
    readonly effectiveRenderMeta: ComputedRef<RigPhysicsMeta | null>
    readonly activeAssetIdentity: ComputedRef<string>
    readonly lastAssetIdentity: { value: string }
  },
  docs: {
    readonly nextDoc: SceneDocument | null
    readonly prevDoc: SceneDocument | null | undefined
  }
): void {
  const curIdentity = ctx.activeAssetIdentity.value
  const assetChanged = curIdentity !== ctx.lastAssetIdentity.value
  ctx.lastAssetIdentity.value = curIdentity
  const meta = ctx.effectiveRenderMeta.value
  if (
    docs.nextDoc &&
    meta &&
    shouldRecomputeStanceOnDocChange(
      st,
      { effectiveRenderMeta: ctx.effectiveRenderMeta, assetChanged },
      docs.nextDoc
    )
  ) {
    const curStance = st.stanceBasePose.value
    st.stanceBasePose.value = {
      ...curStance,
      boneOffsets: computeProceduralOffsets(docs.nextDoc, meta, {
        squatDepth: curStance.squatDepth,
        armBend: curStance.armBend ?? 0,
        eulerOrder: st.opts.profile.value?.eulerOrder
      })
    }
  }
  syncSelectionOnDocChange(st, docs)
}
