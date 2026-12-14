/** 纯 Three.js 主视口骨骼挂件装配与增量变换同步：零 IPC/API 依赖，可供离屏渲染直接复用。 */
import { getFormatProfile, type SceneDocument } from '@workbench/mc-model-anim-engine'
import * as THREE from 'three'
import { buildSceneGraphController, type AssembledSceneGraph } from './nodes'
import type { DisplaySlotId, Vec3Tuple, ViewportMode } from './types'

const DEG_TO_RAD = Math.PI / 180

export interface AttachmentEntry {
  readonly id: string
  readonly name: string
  readonly sourceKind: 'project' | 'external'
  readonly filePath: string
  readonly relativePath: string
  readonly targetBone: string
  readonly offset: Vec3Tuple
  readonly rotationDeg: Vec3Tuple
  readonly scale: Vec3Tuple
  readonly visible: boolean
  readonly doc: SceneDocument
  readonly texturesById?: ReadonlyMap<string, THREE.Texture>
}

export interface MountedAttachmentsHandle {
  syncTransforms(attachments: readonly AttachmentEntry[]): void
  dispose(): void
}

export interface HostAttachmentSyncState {
  attachmentsHandle: MountedAttachmentsHandle | null
  attachmentsStructKey: string
  attachmentsFullSig: string
  attachmentsRevision: number
  requestRender: () => void
}

interface MountedAttachmentRecord {
  readonly id: string
  readonly holder: THREE.Group
  readonly attGraph: AssembledSceneGraph
  targetBone: string
}

const attRefIds = new WeakMap<object, number>()
let nextAttRefId = 1

function getAttRefId(obj: object | undefined): number {
  if (!obj) return 0
  let id = attRefIds.get(obj)
  if (!id) {
    id = nextAttRefId++
    attRefIds.set(obj, id)
  }
  return id
}

function buildAttachmentsStructKey(attachments: readonly AttachmentEntry[]): string {
  if (attachments.length === 0) return ''
  return attachments
    .map((a) => `${a.id}:${getAttRefId(a.doc)}:${getAttRefId(a.texturesById)}`)
    .join('|')
}

function buildAttachmentsFullSig(attachments: readonly AttachmentEntry[]): string {
  if (attachments.length === 0) return ''
  return attachments
    .map(
      (a) =>
        `${a.id}:${getAttRefId(a.doc)}:${getAttRefId(a.texturesById)}:${a.targetBone}:${a.offset.join(',')}:${a.rotationDeg.join(',')}:${a.scale.join(',')}:${a.visible ? 1 : 0}`
    )
    .join('|')
}

export function slotAnchorBone(slot: DisplaySlotId): string {
  if (slot === 'thirdperson_lefthand' || slot === 'firstperson_lefthand') return 'leftitem'
  if (slot === 'head') return 'head'
  return 'rightitem'
}

export function mergeAttachmentTextures(
  base: ReadonlyMap<string, THREE.Texture>,
  extra?: ReadonlyMap<string, THREE.Texture>
): ReadonlyMap<string, THREE.Texture> {
  if (!extra || extra.size === 0) return base
  const merged = new Map(base)
  for (const [k, v] of extra.entries()) merged.set(k, v)
  return merged
}

function findAnchorObject(
  hostGraph: AssembledSceneGraph,
  hostDoc: SceneDocument,
  candidateName: string
): THREE.Object3D | null {
  const lower = candidateName.toLowerCase()
  let ciMatch: THREE.Object3D | null = null
  for (const node of Object.values(hostDoc.nodes)) {
    if (node.kind !== 'group' && node.kind !== 'locator') continue
    const obj = hostGraph.nodeObjects.get(node.id)
    if (!obj) continue
    if (node.name === candidateName) return obj
    if (!ciMatch && node.name.toLowerCase() === lower) ciMatch = obj
  }
  return ciMatch
}

function resolveHostAnchorObject(
  hostGraph: AssembledSceneGraph,
  hostDoc: SceneDocument,
  targetBone: string
): THREE.Object3D | null {
  const candidates = [targetBone, 'rightitem', 'leftitem']
  for (const name of candidates) {
    if (!name) continue
    const hit = findAnchorObject(hostGraph, hostDoc, name)
    if (hit) return hit
  }
  for (const node of Object.values(hostDoc.nodes)) {
    if (node.kind !== 'group' && node.kind !== 'locator') continue
    const obj = hostGraph.nodeObjects.get(node.id)
    if (obj) return obj
  }
  return null
}

function applyAttachmentHolderTransform(holder: THREE.Group, att: AttachmentEntry): void {
  holder.position.set(att.offset[0], att.offset[1], att.offset[2])
  holder.rotation.set(
    att.rotationDeg[0] * DEG_TO_RAD,
    att.rotationDeg[1] * DEG_TO_RAD,
    att.rotationDeg[2] * DEG_TO_RAD,
    'ZYX'
  )
  holder.scale.set(att.scale[0], att.scale[1], att.scale[2])
  holder.visible = att.visible
}

function mountSceneAttachments(opts: {
  readonly hostGraph: AssembledSceneGraph
  readonly hostDoc: SceneDocument
  readonly attachments: readonly AttachmentEntry[]
  readonly viewportMode: ViewportMode
  readonly defaultTexturesById: ReadonlyMap<string, THREE.Texture>
}): MountedAttachmentsHandle {
  const records: MountedAttachmentRecord[] = []
  for (const att of opts.attachments) {
    const anchor = resolveHostAnchorObject(opts.hostGraph, opts.hostDoc, att.targetBone)
    if (!anchor) continue
    const holder = new THREE.Group()
    holder.name = `att_host_${att.id}`
    holder.userData.isAttachmentHost = true
    applyAttachmentHolderTransform(holder, att)
    const attGraph = buildSceneGraphController(att.doc, {
      profile: getFormatProfile(att.doc.formatId),
      viewportMode: opts.viewportMode,
      texturesById: mergeAttachmentTextures(opts.defaultTexturesById, att.texturesById)
    })
    holder.add(attGraph.root)
    anchor.add(holder)
    records.push({ id: att.id, holder, attGraph, targetBone: att.targetBone })
  }
  return {
    syncTransforms(nextAttachments: readonly AttachmentEntry[]): void {
      const byId = new Map(nextAttachments.map((a) => [a.id, a]))
      for (const rec of records) {
        const next = byId.get(rec.id)
        if (!next) continue
        applyAttachmentHolderTransform(rec.holder, next)
        if (next.targetBone !== rec.targetBone) {
          const anchor = resolveHostAnchorObject(opts.hostGraph, opts.hostDoc, next.targetBone)
          if (anchor) anchor.add(rec.holder)
          rec.targetBone = next.targetBone
        }
      }
    },
    dispose(): void {
      for (const rec of records) {
        rec.holder.removeFromParent()
        rec.attGraph.dispose()
      }
      records.length = 0
    }
  }
}

/** 增量同步主视口骨骼挂件：结构变化仅重挂载件，变换/锚点变化零重建原位同步。 */
export function syncHostViewportAttachments(
  st: HostAttachmentSyncState,
  opts: {
    readonly graph: AssembledSceneGraph | null
    readonly doc: SceneDocument
    readonly st: { readonly displayModeActive: boolean; readonly viewportMode: ViewportMode }
    readonly attachments: readonly AttachmentEntry[]
    readonly threeTextures: ReadonlyMap<string, THREE.Texture>
  }
): void {
  if (opts.st.displayModeActive || !opts.graph) {
    st.attachmentsHandle?.dispose()
    st.attachmentsHandle = null
    st.attachmentsStructKey = st.attachmentsFullSig = ''
    return
  }
  const structKey = buildAttachmentsStructKey(opts.attachments)
  const fullSig = buildAttachmentsFullSig(opts.attachments)
  if (structKey !== st.attachmentsStructKey) {
    st.attachmentsHandle?.dispose()
    st.attachmentsHandle =
      opts.attachments.length > 0
        ? mountSceneAttachments({
            hostGraph: opts.graph,
            hostDoc: opts.doc,
            attachments: opts.attachments,
            viewportMode: opts.st.viewportMode,
            defaultTexturesById: opts.threeTextures
          })
        : null
    st.attachmentsStructKey = structKey
    st.attachmentsFullSig = fullSig
    st.attachmentsRevision += 1
    st.requestRender()
    return
  }
  if (fullSig !== st.attachmentsFullSig) {
    st.attachmentsHandle?.syncTransforms(opts.attachments)
    st.attachmentsFullSig = fullSig
    st.attachmentsRevision += 1
    st.requestRender()
  }
}
