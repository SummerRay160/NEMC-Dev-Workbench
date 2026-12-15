/** 双端 9 槽位 Display Mode、程序化 MIT 参考人偶、多模型挂件装配与 1P/3P 分屏预览。 */
import { DEG_TO_RAD } from '@workbench/mc-model-anim-engine'
import * as THREE from 'three'
import { buildCubeBufferGeometry } from '../rendering/nodes/cube-geometry'
import type { CubeNode } from '../rendering/nodes/node-types'
import {
  alignAttachedBoneToTarget,
  resolveBedrockBindingTarget
} from '../rendering/nodes/node-controllers'
import type {
  DisplaySlotId,
  DisplaySlotTransform,
  Vec3Tuple,
  ViewportRenderPass
} from '../rendering/types'

export const DISPLAY_SLOT_IDS: readonly DisplaySlotId[] = [
  'thirdperson_righthand',
  'thirdperson_lefthand',
  'firstperson_righthand',
  'firstperson_lefthand',
  'ground',
  'gui',
  'head',
  'fixed',
  'on_shelf'
]

export type MannequinVariant = 'steve' | 'alex'

interface VanillaPlayerAssetOverride {
  readonly available: boolean
  readonly skinTexture?: THREE.Texture | null
}

interface ProceduralMannequinRig {
  readonly root: THREE.Group
  readonly bones: ReadonlyMap<string, THREE.Group>
  dispose(): void
}

export interface ModelAttachmentSpec {
  readonly id: string
  readonly object: THREE.Object3D
  readonly targetBone?: string
  readonly bedrockBinding?: string
  readonly applyPlayerRootOffset?: boolean
  readonly offset?: Vec3Tuple
  readonly rotationDeg?: Vec3Tuple
  readonly scale?: Vec3Tuple
}

export function createDefaultDisplayTransform(slot: DisplaySlotId): DisplaySlotTransform {
  switch (slot) {
    case 'thirdperson_righthand':
    case 'thirdperson_lefthand':
      return { translation: [0, 3, 1], rotation: [75, 45, 0], scale: [0.375, 0.375, 0.375] }
    case 'firstperson_righthand':
      return { translation: [0, 0, 0], rotation: [0, 45, 0], scale: [0.4, 0.4, 0.4] }
    case 'firstperson_lefthand':
      return { translation: [0, 0, 0], rotation: [0, 225, 0], scale: [0.4, 0.4, 0.4] }
    case 'ground':
      return { translation: [0, 3, 0], rotation: [0, 0, 0], scale: [0.25, 0.25, 0.25] }
    case 'gui':
      return {
        translation: [0, 0, 0],
        rotation: [30, 225, 0],
        scale: [0.625, 0.625, 0.625],
        guiLight: 'side'
      }
    case 'head':
      return { translation: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] }
    case 'fixed':
      return { translation: [0, 0, 0], rotation: [0, 0, 0], scale: [0.5, 0.5, 0.5] }
    case 'on_shelf':
      return { translation: [0, 0, 0], rotation: [0, 180, 0], scale: [0.5, 0.5, 0.5] }
  }
}

/** 对目标模型节点应用 9 槽位 Display Transform。 */
export function applyDisplaySlotTransform(
  modelNode: THREE.Object3D,
  slot: DisplaySlotId,
  transform: DisplaySlotTransform
): void {
  const mirrorSign = slot === 'thirdperson_lefthand' || slot === 'firstperson_lefthand' ? -1 : 1
  modelNode.position.set(
    transform.translation[0] * mirrorSign,
    transform.translation[1],
    transform.translation[2]
  )
  modelNode.rotation.set(
    transform.rotation[0] * DEG_TO_RAD,
    transform.rotation[1] * DEG_TO_RAD * mirrorSign,
    transform.rotation[2] * DEG_TO_RAD * mirrorSign,
    'YXZ'
  )
  modelNode.scale.set(transform.scale[0], transform.scale[1], transform.scale[2])
}

/** 计算 GUI fit_to_frame 自适应缩放与居中偏移，使模型完整落入 16x16 物品格。 */
export function computeGuiFitToFrame(box: THREE.Box3, paddingRatio = 0.85): DisplaySlotTransform {
  if (box.isEmpty()) return createDefaultDisplayTransform('gui')
  const size = new THREE.Vector3()
  const center = new THREE.Vector3()
  box.getSize(size)
  box.getCenter(center)
  const maxSpan = Math.max(0.01, size.x, size.y, size.z)
  const scaleVal = (16 * paddingRatio) / maxSpan
  return {
    translation: [-center.x * scaleVal, -center.y * scaleVal, -center.z * scaleVal],
    rotation: [30, 225, 0],
    scale: [scaleVal, scaleVal, scaleVal],
    guiLight: 'side'
  }
}

/** 解析 GUI 光照方向（front / side）对应的着色器参数。 */
export function resolveGuiLightParams(guiLight: 'front' | 'side' = 'side'): {
  readonly lightSide: number
  readonly shade: boolean
} {
  return guiLight === 'front' ? { lightSide: 4, shade: true } : { lightSide: 0, shade: true }
}

interface MannequinPartSpec {
  readonly name: string
  readonly size: Vec3Tuple
  readonly offset: Vec3Tuple
  readonly pivot: Vec3Tuple
  readonly color: number
  readonly uvOffset: readonly [number, number]
}

function buildMannequinPartGeometry(spec: MannequinPartSpec): THREE.BufferGeometry {
  const [hx, hy, hz] = [spec.size[0] * 0.5, spec.size[1] * 0.5, spec.size[2] * 0.5]
  const dummyFace = { uv: [0, 0, 0, 0] as const, rotation: 0 as const, textureId: null }
  const cube: CubeNode = {
    kind: 'cube',
    id: `mannequin_${spec.name}`,
    name: spec.name,
    from: [-hx, -hy, -hz],
    to: [hx, hy, hz],
    origin: [0, 0, 0],
    rotation: [0, 0, 0],
    inflate: 0,
    stretch: [1, 1, 1],
    boxUv: true,
    uvOffset: spec.uvOffset,
    mirrorUv: false,
    faces: {
      east: dummyFace,
      west: dummyFace,
      up: dummyFace,
      down: dummyFace,
      south: dummyFace,
      north: dummyFace
    }
  }
  return buildCubeBufferGeometry(cube, {
    textureWidth: 64,
    textureHeight: 64,
    boxUvFloatSize: false
  }).geometry
}

function addMannequinPart(
  parent: THREE.Group,
  spec: MannequinPartSpec,
  material: THREE.Material
): THREE.Group {
  const bone = new THREE.Group()
  bone.name = spec.name
  bone.position.set(spec.pivot[0], spec.pivot[1], spec.pivot[2])
  const geo = buildMannequinPartGeometry(spec)
  const mesh = new THREE.Mesh(geo, material)
  mesh.position.set(spec.offset[0], spec.offset[1], spec.offset[2])
  const edges = new THREE.LineSegments(
    new THREE.EdgesGeometry(geo),
    new THREE.LineBasicMaterial({ color: spec.color, transparent: true, opacity: 0.65 })
  )
  edges.position.copy(mesh.position)
  bone.add(mesh, edges)
  parent.add(bone)
  return bone
}

function buildMannequinBoneSpecs(variant: MannequinVariant): readonly MannequinPartSpec[] {
  const armW = variant === 'alex' ? 3 : 4
  const armPivotX = variant === 'alex' ? 5.5 : 6
  return [
    {
      name: 'head',
      size: [8, 8, 8],
      offset: [0, 4, 0],
      pivot: [0, 24, 0],
      color: 0x94a3b8,
      uvOffset: [0, 0]
    },
    {
      name: 'body',
      size: [8, 12, 4],
      offset: [0, -6, 0],
      pivot: [0, 24, 0],
      color: 0x94a3b8,
      uvOffset: [16, 16]
    },
    {
      name: 'rightarm',
      size: [armW, 12, 4],
      offset: [0, -4, 0],
      pivot: [-armPivotX, 22, 0],
      color: 0x60a5fa,
      uvOffset: [40, 16]
    },
    {
      name: 'leftarm',
      size: [armW, 12, 4],
      offset: [0, -4, 0],
      pivot: [armPivotX, 22, 0],
      color: 0x34d399,
      uvOffset: [32, 48]
    },
    {
      name: 'rightleg',
      size: [4, 12, 4],
      offset: [0, -6, 0],
      pivot: [-2, 12, 0],
      color: 0x94a3b8,
      uvOffset: [0, 16]
    },
    {
      name: 'leftleg',
      size: [4, 12, 4],
      offset: [0, -6, 0],
      pivot: [2, 12, 0],
      color: 0x94a3b8,
      uvOffset: [16, 48]
    }
  ]
}

/** 构建程序化 MIT 极简方块人偶（6 骨 Steve/Alex 比例，含左右手持锚点）。 */
export function buildProceduralMannequin(
  variant: MannequinVariant = 'steve',
  vanillaOverride?: VanillaPlayerAssetOverride
): ProceduralMannequinRig {
  const root = new THREE.Group()
  root.name = `procedural_mannequin_${variant}`
  const bones = new Map<string, THREE.Group>()
  const mat =
    vanillaOverride?.available && vanillaOverride.skinTexture
      ? new THREE.MeshBasicMaterial({ map: vanillaOverride.skinTexture, transparent: true })
      : new THREE.MeshLambertMaterial({ color: 0x64748b, transparent: true, opacity: 0.55 })

  for (const s of buildMannequinBoneSpecs(variant)) {
    bones.set(s.name, addMannequinPart(root, s, mat))
  }
  for (const hand of ['right', 'left'] as const) {
    const item = new THREE.Group()
    item.name = `${hand}item`
    item.position.set(0, -10, -2)
    bones.get(`${hand}arm`)?.add(item)
    bones.set(item.name, item)
  }

  return {
    root,
    bones,
    dispose(): void {
      root.traverse((obj) => {
        if (obj instanceof THREE.Mesh || obj instanceof THREE.LineSegments) {
          obj.geometry.dispose()
          if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose())
          else obj.material.dispose()
        }
      })
    }
  }
}

/** 构建指定 Display 槽位对应的参考道具底座（地面阴影/GUI框格/展示框/货架）。 */
export function buildDisplaySlotReferenceProp(slot: DisplaySlotId): THREE.Group {
  const group = new THREE.Group()
  group.name = `display_prop_${slot}`
  const makeMat = () =>
    new THREE.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.7 })
  if (slot === 'gui') {
    const plane = new THREE.EdgesGeometry(new THREE.BoxGeometry(16, 16, 0.2))
    group.add(new THREE.LineSegments(plane, makeMat()))
  } else if (slot === 'fixed') {
    const frame = new THREE.EdgesGeometry(new THREE.BoxGeometry(12, 12, 1))
    group.add(new THREE.LineSegments(frame, makeMat()))
  } else if (slot === 'on_shelf') {
    const shelf = new THREE.EdgesGeometry(new THREE.BoxGeometry(16, 4, 8))
    const lines = new THREE.LineSegments(shelf, makeMat())
    lines.position.set(0, -4, 0)
    group.add(lines)
  } else if (slot === 'ground') {
    const base = new THREE.EdgesGeometry(new THREE.BoxGeometry(16, 0.2, 16))
    group.add(new THREE.LineSegments(base, makeMat()))
  }
  return group
}

/** 装配多模型挂件到参考人偶或主模型骨骼（支持 bedrockBinding 与目标骨骼对齐）。 */
export function assembleModelAttachments(
  bones: ReadonlyMap<string, THREE.Object3D>,
  attachments: readonly ModelAttachmentSpec[],
  evalMolang?: (expr: string) => string | number
): readonly string[] {
  const boundIds: string[] = []
  for (const att of attachments) {
    const resolved =
      att.targetBone ?? resolveBedrockBindingTarget(att.bedrockBinding, evalMolang) ?? 'rightitem'
    const targetBone = bones.get(resolved.toLowerCase()) ?? bones.get(resolved)
    if (!targetBone) continue
    alignAttachedBoneToTarget(att.object, targetBone, att.applyPlayerRootOffset ?? false)
    if (att.offset) {
      att.object.position.x += att.offset[0]
      att.object.position.y += att.offset[1]
      att.object.position.z += att.offset[2]
    }
    if (att.rotationDeg) {
      att.object.rotation.x += att.rotationDeg[0] * DEG_TO_RAD
      att.object.rotation.y += att.rotationDeg[1] * DEG_TO_RAD
      att.object.rotation.z += att.rotationDeg[2] * DEG_TO_RAD
    }
    if (att.scale) {
      att.object.scale.multiply(new THREE.Vector3(att.scale[0], att.scale[1], att.scale[2]))
    }
    boundIds.push(att.id)
  }
  return boundIds
}

interface DisplaySplitPreviewOptions {
  readonly totalWidth: number
  readonly totalHeight: number
  readonly thirdPersonScene: THREE.Scene
  readonly thirdPersonCamera: THREE.Camera
  readonly firstPersonScene: THREE.Scene
  readonly firstPersonCamera: THREE.Camera
}

/** 构造第一人称与第三人称左右分屏预览的 ViewportRenderPass 列表。 */
export function buildDisplaySplitPreviewPasses(
  options: DisplaySplitPreviewOptions
): readonly ViewportRenderPass[] {
  const w = Math.max(2, Math.round(options.totalWidth))
  const h = Math.max(1, Math.round(options.totalHeight))
  const leftW = Math.floor(w * 0.5)
  const rightW = w - leftW
  return [
    {
      scene: options.thirdPersonScene,
      camera: options.thirdPersonCamera,
      x: 0,
      y: 0,
      width: leftW,
      height: h,
      clear: true
    },
    {
      scene: options.firstPersonScene,
      camera: options.firstPersonCamera,
      x: leftW,
      y: 0,
      width: rightW,
      height: h,
      clear: true
    }
  ]
}
