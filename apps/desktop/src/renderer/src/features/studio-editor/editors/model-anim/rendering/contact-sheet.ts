/** 离屏 WebGL2 Contact Sheet 渲染器：多时刻 × 多视角 FBO 采样、CoM 参照标注与 PNG 网格拼接。 */
import {
  composePoseWithStance,
  diagnosePoseKinematics,
  evaluateClipPose,
  getFormatProfile,
  type AnimationClip,
  type EvaluatedBonePose,
  type ModelFormatProfile,
  type RigPhysicsMeta,
  type SceneDocument,
  type SingleSegmentBendConfig,
  type StanceBasePoseConfig
} from '@workbench/mc-model-anim-engine'
import { crc32 } from '@workbench/shared'
import * as THREE from 'three'
import type { ContactSheetViewAngle } from '../../../../../../../shared/dto/studio-editor'
import {
  syncHostViewportAttachments,
  type AttachmentEntry,
  type HostAttachmentSyncState
} from './viewport-attachments'
import { createDraftGhostOverlay } from '../viewport/draft-ghost-overlay'
import {
  annotateSheetLabels,
  compositeCellIntoSheet,
  CONTACT_SHEET_VIEW_CFG,
  createIsolatedContactScene,
  fillSheetBackdrop,
  uint8ToBase64
} from './contact-sheet-compose'
import { createReusableFboSession, type ReusableFboSession } from './fbo-readback'
import { encodeRgbaToPngBytes } from './encoders/media-encoder'
import {
  buildSceneGraphController,
  resetAndApplyGroupPose,
  type AssembledSceneGraph
} from './nodes'

export interface ContactSheetRenderInput {
  readonly renderer: THREE.WebGLRenderer
  readonly doc: SceneDocument
  readonly profile?: ModelFormatProfile | null
  readonly threeTextures?: ReadonlyMap<string, THREE.Texture>
  readonly pixelDataMap?: ReadonlyMap<
    string,
    { readonly width: number; readonly height: number; readonly rgba: Uint8Array }
  >
  readonly liveClip: AnimationClip | null
  readonly draftClip: AnimationClip | null
  readonly targetMode: 'live' | 'draft' | 'overlay'
  readonly targetSource?: 'session_text' | 'mounted_anim' | 'sidecar_only'
  readonly attachments?: readonly AttachmentEntry[]
  readonly timestamps: readonly number[]
  readonly views: readonly ContactSheetViewAngle[]
  readonly cellWidth: number
  readonly cellHeight: number
  readonly showGuides: boolean
  readonly stanceBasePose?: StanceBasePoseConfig
  readonly draftStanceBasePose?: StanceBasePoseConfig
  readonly rigMeta?: RigPhysicsMeta | null
  readonly bendConfig?: SingleSegmentBendConfig
  readonly sourceDoc?: SceneDocument | null
  readonly vars?: Readonly<Record<string, number>>
  readonly customCrc32?: (buf: Uint8Array) => number
}

export interface ContactSheetRenderOutput {
  readonly pngBytes: Uint8Array
  readonly pngBase64: string
  readonly width: number
  readonly height: number
  readonly cellCount: number
}

function applyPoseToGraph(
  graph: AssembledSceneGraph,
  poses: ReadonlyMap<string, EvaluatedBonePose>,
  quatScratch: THREE.Quaternion
): void {
  const lower = new Map<string, EvaluatedBonePose>()
  for (const [k, v] of poses.entries()) lower.set(k.toLowerCase(), v)
  for (const obj of graph.nodeObjects.values()) {
    if (obj instanceof THREE.Group && obj.userData?.nodeKind === 'group') {
      resetAndApplyGroupPose(
        obj,
        poses.get(obj.name) ?? lower.get(obj.name.toLowerCase()),
        quatScratch
      )
    }
  }
  graph.dqsController?.syncPoses()
}

function positionCameraForView(
  camera: THREE.PerspectiveCamera,
  box: THREE.Box3,
  opts: { readonly view: ContactSheetViewAngle; readonly aspect: number }
): void {
  const center = new THREE.Vector3()
  const size = new THREE.Vector3()
  box.getCenter(center)
  box.getSize(size)
  const maxDim = Math.max(8, size.x / Math.max(0.5, opts.aspect), size.y, size.z)
  const halfFov = (camera.fov * Math.PI) / 360
  const dist = (maxDim * 0.92) / Math.tan(halfFov)
  const { theta, phi } = CONTACT_SHEET_VIEW_CFG[opts.view]
  const sinPhi = Math.sin(phi)
  camera.aspect = opts.aspect
  camera.position.set(
    center.x + dist * sinPhi * Math.sin(theta),
    center.y + dist * Math.cos(phi),
    center.z + dist * sinPhi * Math.cos(theta)
  )
  camera.lookAt(center)
  camera.updateProjectionMatrix()
}

function evaluatePoseMap(
  clip: AnimationClip | null,
  timeSec: number,
  ctx: SheetCellsCtx & { readonly stanceBasePose?: StanceBasePoseConfig }
): Map<string, EvaluatedBonePose> {
  const poses = clip
    ? evaluateClipPose(clip, timeSec, {
        variables: ctx.input.vars,
        doc: ctx.input.doc,
        profile: ctx.profile
      })
    : new Map<string, EvaluatedBonePose>()
  if (ctx.stanceBasePose?.enabled) {
    composePoseWithStance(poses, ctx.stanceBasePose, {
      doc: ctx.input.doc,
      eulerOrder: ctx.profile.eulerOrder
    })
  }
  return poses
}

function syncComMarkerForTime(
  ctx: SheetCellsCtx,
  opts: {
    readonly clip: AnimationClip | null
    readonly timeSec: number
    readonly stanceBasePose?: StanceBasePoseConfig
  }
): void {
  if (!ctx.comMarker) return
  const diag = diagnosePoseKinematics({
    doc: ctx.input.doc,
    clip: opts.clip,
    timeSec: opts.timeSec,
    rigMeta: ctx.input.rigMeta ?? undefined,
    stanceBasePose: opts.stanceBasePose
  })
  ctx.comMarker.position.set(diag.comWorldPos[0], 0.06, diag.comWorldPos[2])
}

interface SheetCellsCtx {
  readonly input: ContactSheetRenderInput
  readonly profile: ModelFormatProfile
  readonly scene: THREE.Scene
  readonly comMarker: THREE.Mesh | null
  readonly graph: AssembledSceneGraph
  readonly draftGhost: ReturnType<typeof createDraftGhostOverlay> | null
  readonly attachmentsRevision: number
  readonly fboSession: ReusableFboSession
  readonly sheet: Uint8Array
  readonly sheetW: number
}

function renderRowViews(
  ctx: SheetCellsCtx,
  row: {
    readonly rowIdx: number
    readonly timeSec: number
    readonly camera: THREE.PerspectiveCamera
    readonly box: THREE.Box3
  }
) {
  const { input, scene, sheet, sheetW, fboSession } = ctx
  const { views, cellWidth: cw, cellHeight: ch } = input
  const labels: { readonly x: number; readonly y: number; readonly label: string }[] = []
  for (let c = 0; c < views.length; c++) {
    const view = views[c] ?? 'three_quarter'
    positionCameraForView(row.camera, row.box, { view, aspect: cw / ch })
    const cell = fboSession.capture(
      input.renderer,
      [{ scene, camera: row.camera, x: 0, y: 0, width: cw, height: ch, clear: true }],
      { width: cw, height: ch, transparentBackground: true }
    )
    const [ox, oy] = [c * cw, row.rowIdx * ch]
    compositeCellIntoSheet({ sheet, sheetW, cell, cellW: cw, cellH: ch, ox, oy })
    labels.push({
      x: ox,
      y: oy,
      label: `${row.timeSec.toFixed(2)}s · ${CONTACT_SHEET_VIEW_CFG[view].label}`
    })
  }
  return labels
}

function computeFrameBounds(ctx: {
  readonly graph: AssembledSceneGraph
  readonly draftGhost: ReturnType<typeof createDraftGhostOverlay> | null
  readonly rawBox: THREE.Box3
  readonly ghostBox: THREE.Box3
}): THREE.Box3 {
  const { graph, draftGhost, rawBox, ghostBox } = ctx
  graph.root.updateMatrixWorld(true)
  rawBox.setFromObject(graph.root)
  if (draftGhost?.root.visible) {
    draftGhost.root.updateMatrixWorld(true)
    ghostBox.setFromObject(draftGhost.root)
    if (!ghostBox.isEmpty()) rawBox.union(ghostBox)
  }
  if (!rawBox.isEmpty()) return rawBox
  return new THREE.Box3(new THREE.Vector3(-8, 0, -8), new THREE.Vector3(8, 32, 8))
}

function renderSheetCells(ctx: SheetCellsCtx) {
  const { input, profile, graph, draftGhost } = ctx
  const camera = new THREE.PerspectiveCamera(42, input.cellWidth / input.cellHeight, 0.1, 2000)
  const quatScratch = new THREE.Quaternion()
  const baseClip =
    input.targetMode === 'draft' ? (input.draftClip ?? input.liveClip) : input.liveClip
  const stanceBasePose =
    input.targetMode === 'draft'
      ? (input.draftStanceBasePose ?? input.stanceBasePose)
      : input.stanceBasePose
  const labels: { readonly x: number; readonly y: number; readonly label: string }[] = []
  const rawBox = new THREE.Box3()
  const ghostBox = new THREE.Box3()
  for (let r = 0; r < input.timestamps.length; r++) {
    const t = input.timestamps[r] ?? 0
    applyPoseToGraph(graph, evaluatePoseMap(baseClip, t, { ...ctx, stanceBasePose }), quatScratch)
    syncComMarkerForTime(ctx, { clip: baseClip, timeSec: t, stanceBasePose })
    draftGhost?.sync({
      enabled: true,
      graph,
      doc: input.doc,
      draftClip: input.draftClip,
      currentTime: t,
      poseEpoch: r + 1,
      attachmentsRevision: ctx.attachmentsRevision,
      vars: input.vars,
      profile,
      stanceBasePose: input.draftStanceBasePose ?? input.stanceBasePose
    })
    const box = computeFrameBounds({ graph, draftGhost, rawBox, ghostBox })
    labels.push(...renderRowViews(ctx, { rowIdx: r, timeSec: t, camera, box }))
  }
  return labels
}

function mountSheetAttachments(
  attState: HostAttachmentSyncState,
  graph: AssembledSceneGraph,
  input: ContactSheetRenderInput
): void {
  if (!input.attachments?.length) return
  syncHostViewportAttachments(attState, {
    graph,
    doc: input.doc,
    st: { displayModeActive: false, viewportMode: 'textured' },
    attachments: input.attachments,
    threeTextures: input.threeTextures ?? new Map()
  })
}

function runSheetPipeline(
  input: ContactSheetRenderInput,
  profile: ModelFormatProfile,
  ctx: {
    readonly fboSession: ReusableFboSession
    readonly sheet: Uint8Array
    readonly sheetW: number
  }
) {
  let disposeGuides: (() => void) | null = null
  let graph: AssembledSceneGraph | null = null
  let draftGhost: ReturnType<typeof createDraftGhostOverlay> | null = null
  const attState: HostAttachmentSyncState = {
    attachmentsHandle: null,
    attachmentsStructKey: '',
    attachmentsFullSig: '',
    attachmentsRevision: 0,
    requestRender: () => undefined
  }
  try {
    const isolated = createIsolatedContactScene(input.showGuides, profile.centeredGrid)
    disposeGuides = isolated.disposeGuides
    graph = buildSceneGraphController(input.doc, {
      profile,
      viewportMode: 'textured',
      texturesById: input.threeTextures ?? new Map(),
      pixelDataByTextureId: input.pixelDataMap ?? new Map(),
      flipbookTime: 0,
      sourceDoc: input.sourceDoc,
      bendConfig: input.bendConfig
    })
    isolated.scene.add(graph.root)
    mountSheetAttachments(attState, graph, input)
    draftGhost =
      input.targetMode === 'overlay' && input.draftClip ? createDraftGhostOverlay() : null
    if (draftGhost) {
      draftGhost.setAttachmentsRevision?.(attState.attachmentsRevision)
      isolated.scene.add(draftGhost.root)
    }
    return renderSheetCells({
      input,
      profile,
      scene: isolated.scene,
      comMarker: isolated.comMarker,
      graph,
      draftGhost,
      attachmentsRevision: attState.attachmentsRevision,
      fboSession: ctx.fboSession,
      sheet: ctx.sheet,
      sheetW: ctx.sheetW
    })
  } finally {
    attState.attachmentsHandle?.dispose()
    draftGhost?.dispose()
    graph?.dispose()
    disposeGuides?.()
  }
}

/** 在独立离屏场景与复用 FBO 中渲染多时刻 × 多视角 Contact Sheet PNG，完全不干扰视口相机与播放头。 */
export async function renderContactSheetPng(
  input: ContactSheetRenderInput
): Promise<ContactSheetRenderOutput> {
  const timestamps = input.timestamps.length > 0 ? input.timestamps : [0]
  const views: readonly ContactSheetViewAngle[] =
    input.views.length > 0 ? input.views : ['three_quarter']
  const cw = Math.max(64, Math.min(512, Math.round(input.cellWidth)))
  const ch = Math.max(64, Math.min(512, Math.round(input.cellHeight)))
  const [sheetW, sheetH] = [views.length * cw, timestamps.length * ch]
  const profile = input.profile ?? getFormatProfile(input.doc.formatId)
  const sheet = new Uint8Array(sheetW * sheetH * 4)
  fillSheetBackdrop(sheet)
  const fboSession = createReusableFboSession()
  try {
    const labels = runSheetPipeline(
      { ...input, timestamps, views, cellWidth: cw, cellHeight: ch },
      profile,
      { fboSession, sheet, sheetW }
    )
    const pngBytes = await encodeRgbaToPngBytes(
      annotateSheetLabels(sheet, { width: sheetW, height: sheetH }, labels),
      { width: sheetW, height: sheetH, crc32: input.customCrc32 ?? crc32 }
    )
    return {
      pngBytes,
      pngBase64: uint8ToBase64(pngBytes),
      width: sheetW,
      height: sheetH,
      cellCount: timestamps.length * views.length
    }
  } finally {
    fboSession.dispose()
  }
}

/** 渲染单视角 Live 或 Draft 姿态缩略图 Data URL，供差异弹窗视觉对照使用。 */
export async function renderPoseSnapshotDataUrl(
  input: Omit<
    ContactSheetRenderInput,
    'timestamps' | 'views' | 'cellWidth' | 'cellHeight' | 'showGuides'
  > & { readonly timeSec: number; readonly width?: number; readonly height?: number }
) {
  const out = await renderContactSheetPng({
    ...input,
    timestamps: [input.timeSec],
    views: ['three_quarter'],
    cellWidth: input.width ?? 360,
    cellHeight: input.height ?? 270,
    showGuides: true
  })
  return { dataUrl: `data:image/png;base64,${out.pngBase64}`, width: out.width, height: out.height }
}
