/** Bedrock .geo.json（1.8.0–1.21.110）编码器与 JSONC Span 保留式写回入口。 */
import { compareVersions } from '@workbench/shared/version'
import { asObject, format, parseJsonc, readString } from '@workbench/shared/jsonc'
import {
  CUBE_FACE_DIRS,
  type BoneGroupNode,
  type CubeNode,
  type LocatorNode,
  type SceneDiagnostic,
  type SceneDocument,
  type SceneNodeId,
  type TextureMeshNode,
  type Vec3
} from '../../ir'
import {
  cleanZero,
  encodeDisplaySlotsMap,
  fromToToBedrockOriginSize,
  internalFaceUvToBedrock,
  invertBedrockPivot,
  invertBedrockRotation
} from '../codec-coords'
import type { CodecEncodeOptions, CodecEncodeResult } from '../types'
import { patchBedrockGeoJsonc } from './bedrock-geo-span'

const hasNonZeroVec = (v: Vec3): boolean => v[0] !== 0 || v[1] !== 0 || v[2] !== 0

function encodeCubeFacesMap(cube: CubeNode): Record<string, unknown> {
  const uvMap: Record<string, unknown> = {}
  for (const dir of CUBE_FACE_DIRS) {
    const face = cube.faces[dir]
    if (face.enabled === false) continue
    const converted = internalFaceUvToBedrock(dir, face.uv)
    const entry: Record<string, unknown> = {
      uv: [...converted.uv],
      uv_size: [...converted.uv_size]
    }
    if (face.rotation !== 0) entry['uv_rotation'] = face.rotation
    if (face.materialInstance) entry['material_instance'] = face.materialInstance
    uvMap[dir] = entry
  }
  return uvMap
}

function encodeCube(
  cube: CubeNode,
  opts: { readonly boneMirror: boolean; readonly isLegacy: boolean }
): Record<string, unknown> {
  const { origin, size } = fromToToBedrockOriginSize(cube.from, cube.to)
  const out: Record<string, unknown> = { origin: [...origin], size: [...size] }
  if (hasNonZeroVec(cube.origin)) out['pivot'] = [...invertBedrockPivot(cube.origin)]
  if (hasNonZeroVec(cube.rotation)) out['rotation'] = [...invertBedrockRotation(cube.rotation)]
  if (cube.inflate !== 0) out['inflate'] = cube.inflate
  const useBoxUv = opts.isLegacy || cube.boxUv
  if (useBoxUv && cube.mirrorUv !== opts.boneMirror) out['mirror'] = cube.mirrorUv
  out['uv'] = useBoxUv ? [cube.uvOffset[0], cube.uvOffset[1]] : encodeCubeFacesMap(cube)
  return out
}

function encodeLocator(loc: LocatorNode): unknown {
  const pos = [...invertBedrockPivot(loc.position)]
  if (!hasNonZeroVec(loc.rotation) && !loc.ignoreInheritedScale) return pos
  return {
    offset: pos,
    ...(hasNonZeroVec(loc.rotation) ? { rotation: [...invertBedrockRotation(loc.rotation)] } : {}),
    ...(loc.ignoreInheritedScale ? { ignore_inherited_scale: true } : {})
  }
}

function encodeTextureMesh(tm: TextureMeshNode, bonePivotY: number): Record<string, unknown> {
  const scaled = tm.scale[0] !== 1 || tm.scale[1] !== 1 || tm.scale[2] !== 1
  return {
    texture: tm.textureId,
    position: [
      cleanZero(-tm.position[0]),
      cleanZero(-(tm.position[1] - bonePivotY)),
      cleanZero(tm.position[2])
    ],
    ...(hasNonZeroVec(tm.rotation) ? { rotation: [...invertBedrockRotation(tm.rotation)] } : {}),
    local_pivot: [
      cleanZero(tm.localPivot[0]),
      cleanZero(tm.localPivot[1]),
      cleanZero(-tm.localPivot[2])
    ],
    ...(scaled ? { scale: [...tm.scale] } : {})
  }
}

function collectOrderedBones(doc: SceneDocument, diagnostics: SceneDiagnostic[]): BoneGroupNode[] {
  const out: BoneGroupNode[] = []
  const visited = new Set<SceneNodeId>()
  const visit = (id: SceneNodeId, isRoot: boolean): void => {
    if (visited.has(id)) return
    visited.add(id)
    const node = doc.nodes[id]
    if (!node) return
    if (node.kind !== 'group') {
      if (isRoot) {
        diagnostics.push({
          severity: 'warning',
          code: 'geo_root_non_group_skipped',
          message: `Bedrock 几何体导出已跳过非骨骼根节点 ${node.name} (${node.kind})`,
          path: node.id
        })
      }
      return
    }
    out.push(node)
    for (const cid of node.children) visit(cid, false)
  }
  for (const rid of doc.rootNodes) visit(rid, true)
  return out
}

function encodeBoneHeader(
  doc: SceneDocument,
  bone: BoneGroupNode,
  emitMirror: boolean
): Record<string, unknown> {
  const parentNode = bone.parentId ? doc.nodes[bone.parentId] : undefined
  const out: Record<string, unknown> = { name: bone.name }
  if (parentNode && parentNode.kind === 'group') out['parent'] = parentNode.name
  out['pivot'] = [...invertBedrockPivot(bone.origin)]
  if (hasNonZeroVec(bone.rotation)) out['rotation'] = [...invertBedrockRotation(bone.rotation)]
  if (bone.bedrockBinding) out['binding'] = bone.bedrockBinding
  if (emitMirror) out['mirror'] = true
  if (bone.reset) out['reset'] = true
  if (bone.inflate !== undefined && bone.inflate !== 0) out['inflate'] = bone.inflate
  if (bone.material) out['material'] = bone.material
  return out
}

function encodeBone(
  doc: SceneDocument,
  bone: BoneGroupNode,
  isLegacy: boolean
): Record<string, unknown> {
  const hasBoxUvCubes = bone.children.some((cid) => {
    const child = doc.nodes[cid]
    return child?.kind === 'cube' && (isLegacy || child.boxUv)
  })
  const effectiveMirror = bone.mirrorUv && hasBoxUvCubes
  const out = encodeBoneHeader(doc, bone, effectiveMirror)
  const cubes: Record<string, unknown>[] = []
  const locators: Record<string, unknown> = {}
  const textureMeshes: Record<string, unknown>[] = []
  for (const cid of bone.children) {
    const child = doc.nodes[cid]
    if (!child) continue
    if (child.kind === 'cube')
      cubes.push(encodeCube(child, { boneMirror: effectiveMirror, isLegacy }))
    else if (child.kind === 'locator') locators[child.name] = encodeLocator(child)
    else if (child.kind === 'null_object') {
      locators[`_null_${child.name}`] = [...invertBedrockPivot(child.position)]
    } else if (child.kind === 'texture_mesh') {
      textureMeshes.push(encodeTextureMesh(child, bone.origin[1]))
    }
  }
  if (cubes.length > 0) out['cubes'] = cubes
  if (Object.keys(locators).length > 0) out['locators'] = locators
  if (textureMeshes.length > 0) out['texture_meshes'] = textureMeshes
  return out
}

function extractLegacyRawVersion(doc: SceneDocument): string | null {
  const raw = doc.rawSource?.text
  if (!raw) return null
  const parsed = asObject(parseJsonc(raw))
  const fv = parsed ? readString(parsed['format_version']).trim() : ''
  return fv && compareVersions(fv, '1.12.0') < 0 ? fv : null
}

function hasAnyPerFaceUvCube(doc: SceneDocument): boolean {
  for (const node of Object.values(doc.nodes)) {
    if (node.kind === 'cube' && !node.boxUv) return true
  }
  return false
}

/** 计算满足当前场景特性集的最小兼容 Bedrock format_version。 */
export function resolveMinimalBedrockGeoVersion(
  doc: SceneDocument,
  forced?: string,
  requirePerFaceUv?: boolean
): string {
  if (forced) return forced
  if (Object.keys(doc.displaySlots).length > 0) return '1.21.110'
  const nodes = Object.values(doc.nodes)
  const hasUvRotOrAdvancedLocator = nodes.some((n) => {
    if (n.kind === 'cube') return CUBE_FACE_DIRS.some((d) => n.faces[d].rotation !== 0)
    if (n.kind === 'locator') return n.ignoreInheritedScale || hasNonZeroVec(n.rotation)
    return false
  })
  if (hasUvRotOrAdvancedLocator) return '1.21.0'
  const hasTexMeshOrBinding = nodes.some(
    (n) => n.kind === 'texture_mesh' || (n.kind === 'group' && Boolean(n.bedrockBinding))
  )
  if (hasTexMeshOrBinding) return '1.16.0'
  if (doc.formatId === 'bedrock_old') {
    if (requirePerFaceUv || hasAnyPerFaceUvCube(doc)) return '1.12.0'
    return extractLegacyRawVersion(doc) ?? '1.8.0'
  }
  return '1.12.0'
}

/** 导出 Bedrock .geo.json，并在可用时通过 JSONC Span 保留未改动注释与格式。 */
export function encodeBedrockGeo(
  doc: SceneDocument,
  options: CodecEncodeOptions = {}
): CodecEncodeResult {
  const diagnostics: SceneDiagnostic[] = []
  const version = resolveMinimalBedrockGeoVersion(doc, options.formatVersion)
  const isLegacy = compareVersions(version, '1.12.0') < 0
  const bones = collectOrderedBones(doc, diagnostics).map((b) => encodeBone(doc, b, isLegacy))
  const displayTransforms = encodeDisplaySlotsMap(doc.displaySlots)
  const description: Record<string, unknown> = {
    identifier: doc.modelIdentifier || 'geometry.model',
    texture_width: doc.textureWidth,
    texture_height: doc.textureHeight,
    visible_bounds_width: doc.visibleBox[0],
    visible_bounds_height: doc.visibleBox[1],
    visible_bounds_offset: [...doc.visibleBoxOffset]
  }
  const rawText = options.rawText ?? doc.rawSource?.text
  if (options.preserveJsonc !== false && rawText) {
    const patched = patchBedrockGeoJsonc(rawText, {
      identifier: doc.modelIdentifier,
      isLegacy,
      formatVersion: version,
      description: isLegacy ? undefined : description,
      bones,
      displayTransforms
    })
    if (patched !== null) return { text: patched, diagnostics }
  }
  const legacyKey = doc.modelIdentifier.startsWith('geometry.')
    ? doc.modelIdentifier
    : `geometry.${doc.modelIdentifier}`
  const rootObj: Record<string, unknown> = isLegacy
    ? {
        format_version: version,
        [legacyKey]: {
          texturewidth: doc.textureWidth,
          textureheight: doc.textureHeight,
          visible_bounds_width: doc.visibleBox[0],
          visible_bounds_height: doc.visibleBox[1],
          visible_bounds_offset: [...doc.visibleBoxOffset],
          bones
        }
      }
    : {
        format_version: version,
        'minecraft:geometry': [
          {
            description,
            bones,
            ...(Object.keys(displayTransforms).length > 0
              ? { item_display_transforms: displayTransforms }
              : {})
          }
        ]
      }
  return { text: `${format(rootObj, '')}\n`, diagnostics }
}
