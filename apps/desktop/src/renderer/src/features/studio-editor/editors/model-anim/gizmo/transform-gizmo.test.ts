import {
  buildProceduralPlayerRigDocument,
  expandSingleSegmentBendRig,
  getFormatProfile,
  inferRigPhysicsMeta,
  type CubePivotTarget
} from '@workbench/mc-model-anim-engine'
import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { DEFAULT_BEND_CONFIG } from '../composables/rig-physics-helpers'
import { buildSceneGraphController } from '../rendering'
import { buildCubeBufferGeometry } from '../rendering/nodes/cube-geometry'
import type { CubeNode } from '../rendering/nodes/node-types'
import { updateDqsGeometryHighlight } from '../rendering/nodes/pose-binding'
import { createViewportMaterialFactory } from '../rendering/shaders/material-factory'
import {
  computeCubeResize,
  CustomTransformGizmo,
  pickNodesAtNdc,
  resolveGizmoSpaceQuaternion,
  selectNodesInMarquee,
  selectWithClickThrough,
  snapTransformValue,
  transferCubeOrigin
} from './index'

function makeTestCube(id: string, xOffset: number): { node: CubeNode; mesh: THREE.Mesh } {
  const face = { uv: [0, 0, 4, 4] as const, textureId: 't' }
  const node: CubeNode = {
    kind: 'cube',
    id,
    name: id,
    from: [-2 + xOffset, -2, -2],
    to: [2 + xOffset, 2, 2],
    origin: [xOffset, 0, 0],
    rotation: [0, 0, 0],
    inflate: 0,
    stretch: [1, 1, 1],
    boxUv: true,
    uvOffset: [0, 0],
    mirrorUv: false,
    faces: { east: face, west: face, up: face, down: face, south: face, north: face }
  }
  const { geometry } = buildCubeBufferGeometry(node, { textureWidth: 64, textureHeight: 64 })
  const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial())
  mesh.position.set(xOffset, 0, 0)
  mesh.userData = { nodeId: id, nodeKind: 'cube' }
  return { node, mesh }
}

describe('3D 拾取、框选与定制 TransformGizmo', () => {
  it('三角形级拾取精确返回 nodeId 与 Cube 面方向，并支持穿透循环与框选', () => {
    const scene = new THREE.Scene()
    const front = makeTestCube('front', 0)
    const back = makeTestCube('back', 0)
    back.mesh.position.z = -10
    scene.add(front.mesh, back.mesh)
    scene.updateMatrixWorld(true)

    const cam = new THREE.PerspectiveCamera(45, 1, 0.1, 100)
    cam.position.set(0, 0, 15)
    cam.lookAt(0, 0, 0)
    cam.updateMatrixWorld(true)

    const hits = pickNodesAtNdc(0, 0, { camera: cam, root: scene })
    expect(hits.length).toBe(2)
    expect(hits[0]?.nodeId).toBe('front')
    expect(hits[0]?.faceDir).toBe('south')

    const cycled = selectWithClickThrough(hits, 'front', true)
    expect(cycled?.nodeId).toBe('back')

    const map = new Map<string, THREE.Object3D>([
      ['front', front.mesh],
      ['back', back.mesh]
    ])
    const boxed = selectNodesInMarquee(map, cam, {
      startNdcX: -0.5,
      startNdcY: -0.5,
      endNdcX: 0.5,
      endNdcY: 0.5
    })
    expect(boxed).toEqual(['front', 'back'])

    front.mesh.geometry.dispose()
    back.mesh.geometry.dispose()
  })

  it('Gizmo 具备 handles/pickers/planes、depthTest=false、renderOrder=999、恒定尺寸缩放与 4 档吸附', () => {
    const gizmo = new CustomTransformGizmo()
    expect(gizmo.root.renderOrder).toBe(999)
    expect(gizmo.handlesGroup.children.length).toBe(3)
    expect(gizmo.pickersGroup.children.length).toBe(3)
    expect(gizmo.planesGroup.children.length).toBe(4)

    const firstHandleMesh = gizmo.handlesGroup.children[0]?.children[0] as THREE.Mesh
    expect((firstHandleMesh.material as THREE.Material).depthTest).toBe(false)

    const cam = new THREE.PerspectiveCamera(45, 1, 0.1, 1000)
    cam.position.set(0, 0, 50)
    const scaleNear = gizmo.updateScaleForCamera(cam)
    cam.position.set(0, 0, 100)
    const scaleFar = gizmo.updateScaleForCamera(cam)
    expect(scaleFar).toBeCloseTo(scaleNear * 2, 4)

    expect(snapTransformValue(1.37, 1)).toBe(1)
    expect(snapTransformValue(1.37, 0.25)).toBeCloseTo(1.25, 5)
    expect(snapTransformValue(1.37, 0.1)).toBeCloseTo(1.4, 5)
    expect(snapTransformValue(1.376, 0.01)).toBeCloseTo(1.38, 5)
    expect(snapTransformValue(1.376, 1, { ctrl: true })).toBeCloseTo(1.38, 5)
    gizmo.dispose()
  })

  it('旋转 Cube transferOrigin 保持几何体世界中心严格不变，并验证 Resize 与空间切换', () => {
    const cube: CubePivotTarget = {
      from: [0, 0, 0],
      to: [4, 6, 4],
      origin: [2, 0, 2],
      rotation: [35, -45, 20]
    }
    const worldCenter = (c: CubePivotTarget): THREE.Vector3 => {
      const center = new THREE.Vector3(
        (c.from[0] + c.to[0]) * 0.5 - c.origin[0],
        (c.from[1] + c.to[1]) * 0.5 - c.origin[1],
        (c.from[2] + c.to[2]) * 0.5 - c.origin[2]
      )
      const euler = new THREE.Euler(
        (c.rotation[0] * Math.PI) / 180,
        (c.rotation[1] * Math.PI) / 180,
        (c.rotation[2] * Math.PI) / 180,
        'ZYX'
      )
      return center.applyEuler(euler).add(new THREE.Vector3(...c.origin))
    }

    const before = worldCenter(cube)
    const moved = transferCubeOrigin(cube, [10, 5, -3], 'ZYX')
    const after = worldCenter({ ...cube, ...moved })
    expect(after.x).toBeCloseTo(before.x, 5)
    expect(after.y).toBeCloseTo(before.y, 5)
    expect(after.z).toBeCloseTo(before.z, 5)

    // Resize 单边扩展与对称双向拉伸
    const single = computeCubeResize(
      { from: [0, 0, 0], to: [4, 4, 4] },
      { axisIndex: 0, sign: 1, delta: 2 }
    )
    expect(single).toEqual({ from: [0, 0, 0], to: [6, 4, 4] })
    const sym = computeCubeResize(
      { from: [0, 0, 0], to: [4, 4, 4] },
      { axisIndex: 1, sign: 1, delta: 1, symmetric: true }
    )
    expect(sym).toEqual({ from: [0, -1, 0], to: [4, 5, 4] })

    const bone = new THREE.Group()
    bone.rotation.y = Math.PI * 0.5
    const node = new THREE.Group()
    node.rotation.x = Math.PI * 0.25
    bone.add(node)
    expect(
      resolveGizmoSpaceQuaternion('global', node, bone).angleTo(new THREE.Quaternion())
    ).toBeCloseTo(0, 5)
    expect(resolveGizmoSpaceQuaternion('bone', node, bone).angleTo(bone.quaternion)).toBeCloseTo(
      0,
      5
    )
  })

  it('Rotate 模式沿轴垂直平面计算精确签名角度，支持 15°/Shift5°/Ctrl0.1° 与近掠射回退', () => {
    const gizmo = new CustomTransformGizmo()
    gizmo.setMode('rotate')
    gizmo.setTarget([0, 0, 0], null)
    expect(gizmo.handlesGroup.children.length).toBe(3)

    // Y 轴旋转：俯视从 +Z 拖向 +X（绕 Y 轴逆时针/正角度 +90° 或 -90°：cross([0,0,1],[1,0,0]) = [0,-1,0] => -90°；从 +X 拖向 -Z => +90°）
    const startRay = new THREE.Ray(new THREE.Vector3(1, 5, 0), new THREE.Vector3(0, -1, 0))
    expect(gizmo.beginDrag('y', startRay)).toBe(true)
    const drag45 = gizmo.updateDrag(
      new THREE.Ray(new THREE.Vector3(Math.SQRT1_2, 5, -Math.SQRT1_2), new THREE.Vector3(0, -1, 0))
    )
    expect(drag45?.mode).toBe('rotate')
    expect(drag45?.deltaScalar).toBe(45)
    expect(drag45?.deltaVector).toEqual([0, 45, 0])

    // Shift = 5° 吸附、Ctrl = 0.1° 吸附
    const near17 = new THREE.Ray(
      new THREE.Vector3(Math.cos((17.3 * Math.PI) / 180), 5, -Math.sin((17.3 * Math.PI) / 180)),
      new THREE.Vector3(0, -1, 0)
    )
    expect(gizmo.updateDrag(near17)?.deltaScalar).toBe(15)
    expect(gizmo.updateDrag(near17, { shift: true })?.deltaScalar).toBe(15)
    expect(gizmo.updateDrag(near17, { ctrl: true })?.deltaScalar).toBeCloseTo(17.3, 4)

    // 近掠射视角（|rayDir · axis| < 0.08）回退视平面仍可完成旋转拖拽
    gizmo.endDrag()
    const grazingStart = new THREE.Ray(new THREE.Vector3(0, 1, 5), new THREE.Vector3(0, 0, -1))
    expect(gizmo.beginDrag('z', grazingStart)).toBe(true)
    const grazingMove = new THREE.Ray(new THREE.Vector3(-1, 0, 5), new THREE.Vector3(0, 0, -1))
    const grazingRes = gizmo.updateDrag(grazingMove)
    expect(grazingRes?.deltaScalar).toBe(90)
    expect(grazingRes?.deltaVector).toEqual([0, 0, 90])
    gizmo.dispose()
  })

  it('Resize 模式构建 6 向轴柄并在拾取拖拽时输出精确 handleSign（+1 / -1）', () => {
    const gizmo = new CustomTransformGizmo()
    gizmo.setMode('resize')
    gizmo.setTarget([0, 0, 0], null)
    expect(gizmo.handlesGroup.children.length).toBe(6)
    expect(gizmo.pickersGroup.children.length).toBe(6)

    const cam = new THREE.PerspectiveCamera(45, 1, 0.1, 100)
    cam.position.set(0, 0, 10)
    cam.lookAt(0, 0, 0)
    cam.updateMatrixWorld(true)
    gizmo.updateScaleForCamera(cam)

    // 拾取 +X 轴柄与 -X 轴柄
    const posXWorld = new THREE.Vector3(0.8 * gizmo.root.scale.x, 0, 0).project(cam)
    const negXWorld = new THREE.Vector3(-0.8 * gizmo.root.scale.x, 0, 0).project(cam)
    expect(gizmo.pickAxis(posXWorld.x, posXWorld.y, cam)).toBe('x')
    expect(
      gizmo.beginDrag(
        'x',
        new THREE.Ray(new THREE.Vector3(0.8, 0, 10), new THREE.Vector3(0, 0, -1))
      )
    ).toBe(true)
    const dragInward = gizmo.updateDrag(
      new THREE.Ray(new THREE.Vector3(-0.2, 0, 10), new THREE.Vector3(0, 0, -1))
    )
    expect(dragInward?.handleSign).toBe(1)
    expect(dragInward?.deltaVector[0]).toBeLessThan(0)
    gizmo.endDrag()

    expect(gizmo.pickAxis(negXWorld.x, negXWorld.y, cam)).toBe('x')
    expect(
      gizmo.beginDrag(
        'x',
        new THREE.Ray(new THREE.Vector3(-0.8, 0, 10), new THREE.Vector3(0, 0, -1))
      )
    ).toBe(true)
    const dragNeg = gizmo.updateDrag(
      new THREE.Ray(new THREE.Vector3(-1.8, 0, 10), new THREE.Vector3(0, 0, -1))
    )
    expect(dragNeg?.handleSign).toBe(-1)
    gizmo.dispose()
  })

  it('正交相机拾取支持相机前后任意深度命中，并跳过 locked=true 节点', () => {
    const scene = new THREE.Scene()
    const lockedCube = makeTestCube('locked_front', 0)
    lockedCube.mesh.userData.locked = true
    lockedCube.mesh.position.z = 10
    const behindCamCube = makeTestCube('behind_cam', 0)
    behindCamCube.mesh.position.z = 50
    scene.add(lockedCube.mesh, behindCamCube.mesh)
    scene.updateMatrixWorld(true)

    const ortho = new THREE.OrthographicCamera(-20, 20, 20, -20, -500, 2000)
    ortho.position.set(0, 0, 20)
    ortho.lookAt(0, 0, 0)
    ortho.updateMatrixWorld(true)

    const hits = pickNodesAtNdc(0, 0, { camera: ortho, root: scene })
    expect(hits.map((h) => h.nodeId)).toEqual(['behind_cam'])

    // 框选同样跳过 locked=true 节点
    const map = new Map<string, THREE.Object3D>([
      ['locked_front', lockedCube.mesh],
      ['behind_cam', behindCamCube.mesh]
    ])
    const boxed = selectNodesInMarquee(map, ortho, {
      startNdcX: -0.5,
      startNdcY: -0.5,
      endNdcX: 0.5,
      endNdcY: 0.5
    })
    expect(boxed).toEqual(['behind_cam'])

    lockedCube.mesh.geometry.dispose()
    behindCamCube.mesh.geometry.dispose()
  })

  it('在柔性 DQS 弯曲后按 poseEpoch 懒同步 CPU 局部顶点，精准点选与框选并映射回源 Cube ID', () => {
    const sourceDoc = buildProceduralPlayerRigDocument('steve')
    const profile = getFormatProfile('bedrock_entity')
    const meta = inferRigPhysicsMeta(sourceDoc, profile)
    const bendConfig = {
      ...DEFAULT_BEND_CONFIG,
      enabled: true,
      splitTorso: true,
      torsoSplitMode: 'three_seg' as const,
      deformationMode: 'flexible_dqs' as const,
      dqsRingCount: 7 as const
    }
    const expanded = expandSingleSegmentBendRig(sourceDoc, meta, bendConfig)
    const graph = buildSceneGraphController(expanded.doc, {
      profile,
      viewportMode: 'solid',
      sourceDoc,
      bendConfig
    })

    const torsoEntry = graph.dqsController!.entries.find((e) =>
      e.boundBoneIds.includes('bone:chest')
    )!
    expect(torsoEntry).toBeDefined()
    expect(torsoEntry.lastSyncedPoseEpoch).toBe(-1)
    const bindGpuPos = new Float32Array(
      torsoEntry.mesh.geometry.getAttribute('position').array as Float32Array
    )
    const bindGpuNorm = new Float32Array(
      torsoEntry.mesh.geometry.getAttribute('normal').array as Float32Array
    )

    // 弯曲腰胸骨骼使上躯干显著向前偏移（+Z/+Y）
    const waistObj = graph.nodeObjects.get('bone:waist') as THREE.Group
    const chestObj = graph.nodeObjects.get('bone:chest') as THREE.Group
    waistObj.rotation.x = (25 * Math.PI) / 180
    chestObj.rotation.x = (25 * Math.PI) / 180
    graph.dqsController!.syncPoses()
    expect(torsoEntry.lastSyncedPoseEpoch).toBe(-1)

    const cam = new THREE.PerspectiveCamera(45, 1, 0.1, 200)
    cam.position.set(0, 18, 40)
    cam.lookAt(0, 18, 0)
    cam.updateMatrixWorld(true)

    // 首次点选触发 poseEpoch=2 的懒 CPU 蒙皮同步并命中 DQS 网格（跳过隐藏刚性片段）
    const hits = pickNodesAtNdc(0, 0, { camera: cam, root: graph.root, poseEpoch: 2 })
    expect(torsoEntry.lastSyncedPoseEpoch).toBe(2)
    expect(
      hits.some((h) => h.nodeId === torsoEntry.sourceCubeId && h.object === torsoEntry.mesh)
    ).toBe(true)
    expect(hits.every((h) => h.object.userData?.dqsHiddenRigid !== true)).toBe(true)

    // 关键回归守卫：CPU 拾取严禁覆盖 GPU 绑定态 VBO，防止 GPU Shader 二次蒙皮
    expect(torsoEntry.cpuPickGeo).not.toBeNull()
    expect(torsoEntry.cpuPickGeo).not.toBe(torsoEntry.mesh.geometry)
    expect(
      Array.from(torsoEntry.mesh.geometry.getAttribute('position').array as Float32Array)
    ).toEqual(Array.from(bindGpuPos))
    expect(
      Array.from(torsoEntry.mesh.geometry.getAttribute('normal').array as Float32Array)
    ).toEqual(Array.from(bindGpuNorm))
    const cpuPos = torsoEntry.cpuPickGeo!.getAttribute('position').array as Float32Array
    let maxDeformDelta = 0
    for (let i = 0; i < bindGpuPos.length; i++) {
      maxDeformDelta = Math.max(maxDeformDelta, Math.abs(cpuPos[i]! - bindGpuPos[i]!))
    }
    expect(maxDeformDelta).toBeGreaterThan(0.5)

    // 相同 poseEpoch 下再次框选命中 dqsReplacementMesh 且不重算 CPU 蒙皮
    const boxed = selectNodesInMarquee(graph.nodeObjects, cam, {
      startNdcX: -0.5,
      startNdcY: -0.5,
      endNdcX: 0.5,
      endNdcY: 0.5,
      poseEpoch: 2
    })
    expect(boxed).toContain(torsoEntry.sourceCubeId)
    expect(torsoEntry.lastSyncedPoseEpoch).toBe(2)
    expect(
      Array.from(torsoEntry.mesh.geometry.getAttribute('position').array as Float32Array)
    ).toEqual(Array.from(bindGpuPos))

    graph.dispose()
  })

  it('局部空间 Gizmo 旋转后按旋转后世界轴构造拖拽平面且 DQS 按面高亮及线框不覆写 SHADE', () => {
    const gizmo = new CustomTransformGizmo()
    gizmo.setMode('move')
    gizmo.setSpace('local')
    const boneObj = new THREE.Group()
    boneObj.rotation.y = Math.PI * 0.25
    gizmo.setTarget([0, 0, 0], boneObj)

    // 绕 Y 旋转 45° 后局部 X 指向 (sqrt(1/2), 0, -sqrt(1/2))，移动 3 单位对应世界 [3*sqrt(1/2), 0, -3*sqrt(1/2)]
    const dir = new THREE.Vector3(0, -1, -1).normalize()
    const startRay = new THREE.Ray(new THREE.Vector3(0, 10, 10), dir)
    expect(gizmo.beginDrag('x', startRay)).toBe(true)
    const step = 3 * Math.SQRT1_2
    const moveRay = new THREE.Ray(new THREE.Vector3(step, 10, 10 - step), dir)
    const res = gizmo.updateDrag(moveRay)
    expect(res?.deltaVector[0]).toBeCloseTo(step, 3)
    expect(res?.deltaVector[2]).toBeCloseTo(-step, 3)
    gizmo.endDrag()
    gizmo.dispose()

    const steve = buildProceduralPlayerRigDocument('steve')
    const profile = getFormatProfile('bedrock_entity')
    const bendConfig = {
      ...DEFAULT_BEND_CONFIG,
      enabled: true,
      splitTorso: true,
      torsoSplitMode: 'three_seg' as const,
      deformationMode: 'flexible_dqs' as const,
      dqsRingCount: 7 as const
    }
    const expanded = expandSingleSegmentBendRig(
      steve,
      inferRigPhysicsMeta(steve, profile),
      bendConfig
    )
    const graph = buildSceneGraphController(expanded.doc, {
      profile,
      viewportMode: 'textured',
      texturesById: new Map(),
      pixelDataByTextureId: new Map(),
      flipbookTime: 0,
      sourceDoc: steve,
      bendConfig
    })
    const chestEntry = graph.dqsController!.entries.find((e) =>
      e.boundBoneIds.includes('bone:chest')
    )!
    updateDqsGeometryHighlight(chestEntry.mesh.geometry, chestEntry.skinnedData, {
      isSel: true,
      selectedFaceDir: 'north'
    })
    const hlAttr = chestEntry.mesh.geometry.getAttribute('highlight') as THREE.BufferAttribute
    const idxAttr = chestEntry.mesh.geometry.getIndex()!
    let northMarked = 0
    let nonNorthMarked = 0
    for (let tri = 0; tri < chestEntry.skinnedData.triToFaceDir.length; tri++) {
      const val = hlAttr.getX(idxAttr.getX(tri * 3))
      if (chestEntry.skinnedData.triToFaceDir[tri] === 'north') {
        if (val === 2) northMarked++
      } else if (val === 2) nonNorthMarked++
    }
    expect(northMarked).toBeGreaterThan(0)
    expect(nonNorthMarked).toBe(0)
    graph.dispose()

    const factory = createViewportMaterialFactory()
    const wfMat = factory.createMaterial({ mode: 'wireframe', shade: false })
    factory.updateSharedUniforms({ shade: true })
    expect(wfMat.wireframe).toBe(true)
    expect(wfMat.uniforms.SHADE?.value).not.toBe(1)
    factory.dispose()
  })
})
