/** Display Mode 与主视口骨骼挂件装配辅助：构建 9 槽位参考道具、人偶骨架与多模型实时跟随挂件。 */
import { decodeSceneByFormat, getFormatProfile } from '@workbench/mc-model-anim-engine'
import * as THREE from 'three'
import { studioEditorApi } from '../../../../studio-editor-api'
import {
  applyDisplaySlotTransform,
  assembleModelAttachments,
  buildDisplaySlotReferenceProp,
  buildProceduralMannequin,
  type MannequinVariant,
  type ModelAttachmentSpec
} from '../../display'
import {
  buildSceneGraphController,
  type AssembledSceneGraph,
  type GpuTextureCache
} from '../../rendering'
import {
  mergeAttachmentTextures,
  slotAnchorBone,
  syncHostViewportAttachments,
  type AttachmentEntry,
  type MountedAttachmentsHandle
} from '../../rendering/viewport-attachments'
import type { DisplaySlotId, DisplaySlotTransform } from '../../rendering/types'

export type { AttachmentEntry, MountedAttachmentsHandle }
export { syncHostViewportAttachments }

export interface BuiltDisplayRig {
  readonly root: THREE.Group
  readonly dispose: () => void
}

function disposePropGroup(grp: THREE.Group): void {
  grp.traverse((obj) => {
    if (obj instanceof THREE.LineSegments || obj instanceof THREE.Mesh) {
      obj.geometry.dispose()
      if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose())
      else obj.material.dispose()
    }
  })
}

export async function loadVanillaSkinTexture(
  projectId: string,
  textureCache: GpuTextureCache
): Promise<THREE.Texture | null> {
  const res = await studioEditorApi.vanillaPlayerAssets(projectId)
  if (res.kind !== 'ok' || !res.value.available || !res.value.steveTextureBytes) return null
  return textureCache.getOrLoadFromBytes({
    key: `vanilla:steve:${res.value.steveTextureBytes.byteLength}`,
    projectId,
    bytes: res.value.steveTextureBytes,
    ext: 'png'
  })
}

export async function loadAttachmentFromFile(
  projectId: string,
  filePath: string,
  name: string
): Promise<AttachmentEntry | null> {
  try {
    const res = await studioEditorApi.readProjectText(projectId, filePath)
    if (res.kind !== 'ok') return null
    const decoded = decodeSceneByFormat('bedrock_entity', res.value.text)
    if (!decoded.document) return null
    return {
      id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name,
      sourceKind: 'project',
      filePath,
      relativePath: res.value.relativePath,
      targetBone: 'rightItem',
      offset: [0, 0, 0],
      rotationDeg: [0, 0, 0],
      scale: [1, 1, 1],
      visible: true,
      doc: decoded.document
    }
  } catch {
    return null
  }
}

function mountDisplayAttachments(input: {
  readonly root: THREE.Group
  readonly bones: ReadonlyMap<string, THREE.Group>
  readonly attachments: readonly AttachmentEntry[]
  readonly texturesById: ReadonlyMap<string, THREE.Texture>
}): () => void {
  const attGraphs: AssembledSceneGraph[] = []
  const specs: ModelAttachmentSpec[] = input.attachments.map((att) => {
    const g = buildSceneGraphController(att.doc, {
      profile: getFormatProfile(att.doc.formatId),
      viewportMode: 'textured',
      texturesById: mergeAttachmentTextures(input.texturesById, att.texturesById)
    })
    g.root.visible = att.visible
    g.root.userData.isAttachmentHost = true
    attGraphs.push(g)
    input.root.add(g.root)
    return {
      id: att.id,
      object: g.root,
      targetBone: att.targetBone,
      applyPlayerRootOffset: true,
      offset: att.offset,
      rotationDeg: att.rotationDeg,
      scale: att.scale
    }
  })
  assembleModelAttachments(input.bones, specs)
  return () => {
    for (const g of attGraphs) g.dispose()
  }
}

export function buildDisplayRigGroup(input: {
  readonly slot: DisplaySlotId
  readonly transform: DisplaySlotTransform
  readonly mannequinVariant: MannequinVariant
  readonly vanillaSkin: THREE.Texture | null
  readonly mainModelRoot: THREE.Object3D | null
  readonly attachments: readonly AttachmentEntry[]
  readonly texturesById: ReadonlyMap<string, THREE.Texture>
}): BuiltDisplayRig {
  const root = new THREE.Group()
  root.name = 'display_mode_rig'
  const disposers: Array<() => void> = []

  const prop = buildDisplaySlotReferenceProp(input.slot)
  root.add(prop)
  disposers.push(() => disposePropGroup(prop))

  const needsMannequin =
    input.slot !== 'ground' &&
    input.slot !== 'gui' &&
    input.slot !== 'fixed' &&
    input.slot !== 'on_shelf'
  let bones: ReadonlyMap<string, THREE.Group> | null = null
  if (needsMannequin) {
    const mannequin = buildProceduralMannequin(input.mannequinVariant, {
      available: Boolean(input.vanillaSkin),
      skinTexture: input.vanillaSkin
    })
    root.add(mannequin.root)
    bones = mannequin.bones
    disposers.push(() => mannequin.dispose())
  }
  if (input.mainModelRoot) {
    applyDisplaySlotTransform(input.mainModelRoot, input.slot, input.transform)
    const anchor = bones?.get(slotAnchorBone(input.slot))
    if (anchor) anchor.add(input.mainModelRoot)
    else root.add(input.mainModelRoot)
  }
  if (bones && input.attachments.length > 0) {
    disposers.push(
      mountDisplayAttachments({
        root,
        bones,
        attachments: input.attachments,
        texturesById: input.texturesById
      })
    )
  }
  return { root, dispose: () => disposers.forEach((fn) => fn()) }
}
