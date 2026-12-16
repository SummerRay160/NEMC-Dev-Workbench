import {
  buildProceduralPlayerRigDocument,
  createEmptySceneDocument,
  expandSingleSegmentBendRig,
  getFormatProfile,
  inferRigPhysicsMeta
} from '@workbench/mc-model-anim-engine'
import * as THREE from 'three'
import { describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_BEND_CONFIG,
  resolveEffectiveDeformationMode,
  sanitizeBendConfig
} from '../../composables/rig/rig-sidecar-codec'
import {
  alignAttachedBoneToTarget,
  applyLinearBlendSkinning,
  buildSceneGraphController,
  compensateLocatorInheritedScale,
  resetAndApplyGroupPose,
  resolveBedrockBindingTarget,
  type SceneDocumentLike
} from './index'
import { computeCoreRangeY, computeSourceBoneBindWorldMatrix } from './pose-binding'

function createAllNodesScene(): SceneDocumentLike {
  const defaultFace = { uv: [0, 0, 4, 4] as const, textureId: 'main' }
  return {
    textureWidth: 64,
    textureHeight: 64,
    textures: [{ id: 'main', name: 'main', width: 64, height: 64 }],
    rootNodes: ['grp_root', 'arm_1', 'mesh_1', 'bbox_1'],
    nodes: {
      grp_root: {
        kind: 'group',
        id: 'grp_root',
        name: 'root_bone',
        origin: [0, 10, 0],
        rotation: [0, 0, 0],
        bedrockBinding: "q.item_slot_to_bone_name('righthand')",
        mirrorUv: false,
        reset: false,
        colorIndex: 0,
        visible: true,
        locked: false,
        export: true,
        children: ['cube_1', 'loc_1', 'null_1', 'texmesh_1']
      },
      cube_1: {
        kind: 'cube',
        id: 'cube_1',
        name: 'body',
        from: [-2, 10, -2],
        to: [2, 18, 2],
        origin: [0, 10, 0],
        rotation: [0, 0, 0],
        inflate: 0,
        stretch: [1, 1, 1],
        boxUv: true,
        uvOffset: [0, 0],
        mirrorUv: false,
        faces: {
          east: defaultFace,
          west: defaultFace,
          up: defaultFace,
          down: defaultFace,
          south: defaultFace,
          north: defaultFace
        }
      },
      loc_1: {
        kind: 'locator',
        id: 'loc_1',
        name: 'muzzle',
        position: [0, 14, -4],
        rotation: [0, 0, 0],
        ignoreInheritedScale: true
      },
      null_1: {
        kind: 'null_object',
        id: 'null_1',
        name: 'ik_pole',
        position: [0, 12, 6],
        ikTarget: 'hand_r'
      },
      texmesh_1: {
        kind: 'texture_mesh',
        id: 'texmesh_1',
        name: 'blade',
        textureId: 'main',
        position: [0, 12, 0],
        rotation: [0, 0, 0],
        scale: [1, 1, 1],
        localPivot: [0, 0, 0]
      },
      bbox_1: {
        kind: 'bounding_box',
        id: 'bbox_1',
        name: 'hitbox',
        from: [-4, 0, -4],
        to: [4, 24, 4],
        colorIndex: 1
      },
      arm_1: {
        kind: 'armature',
        id: 'arm_1',
        name: 'rig',
        origin: [0, 0, 0],
        rotation: [0, 0, 0],
        children: ['bone_1']
      },
      bone_1: {
        kind: 'armature_bone',
        id: 'bone_1',
        name: 'spine',
        origin: [0, 0, 0],
        rotation: [0, 0, 0],
        length: 8,
        width: 2,
        connected: false,
        children: []
      },
      mesh_1: {
        kind: 'mesh',
        id: 'mesh_1',
        name: 'cape_mesh',
        origin: [0, 0, 0],
        rotation: [0, 0, 0],
        vertices: {
          v0: [0, 0, 0],
          v1: [4, 0, 0],
          v2: [0, 4, 0]
        },
        faces: {
          f0: {
            vertices: ['v0', 'v1', 'v2'],
            uv: { v0: [0, 0], v1: [16, 0], v2: [0, 16] },
            textureId: 'main'
          }
        },
        skinWeights: {
          v2: [{ boneId: 'bone_1', weight: 1 }]
        }
      }
    }
  }
}

describe('全节点 3D 控制器装配与运动变换', () => {
  it('装配全部 8 类节点并验证 Group 基准姿态、Locator 缩放补偿与 LBS 蒙皮', () => {
    const doc = createAllNodesScene()
    const sceneGraph = buildSceneGraphController(doc, {
      profile: { eulerOrder: 'ZYX', renderSides: 'front' },
      viewportMode: 'textured',
      showSurfaceWireframe: true
    })

    expect(sceneGraph.nodeObjects.size).toBe(8)
    const groupObj = sceneGraph.nodeObjects.get('grp_root') as THREE.Group
    expect(groupObj.rotation.order).toBe('ZYX')
    expect(groupObj.position.y).toBe(10)

    // Group 动画叠加与复位
    resetAndApplyGroupPose(groupObj, {
      position: [2, 3, 0],
      rotationDeg: [0, 90, 0],
      scale: [2, 2, 2]
    })
    expect(groupObj.position.x).toBe(2)
    expect(groupObj.position.y).toBe(13)
    resetAndApplyGroupPose(groupObj)
    expect(groupObj.position.x).toBe(0)
    expect(groupObj.position.y).toBe(10)

    // Locator Sprite sizeAttenuation === false 与 ignoreInheritedScale 补偿
    const locGroup = sceneGraph.nodeObjects.get('loc_1') as THREE.Group
    const sprite = locGroup.children[0] as THREE.Sprite
    expect(sprite.material.sizeAttenuation).toBe(false)
    groupObj.scale.set(2, 4, 2)
    groupObj.updateMatrixWorld(true)
    compensateLocatorInheritedScale(locGroup)
    expect(locGroup.scale.x).toBeCloseTo(0.5, 4)
    expect(locGroup.scale.y).toBeCloseTo(0.25, 4)

    // ArmatureBone 旋转触发 Mesh LBS 蒙皮顶点变形
    const arm = sceneGraph.armatures.get('arm_1')
    const meshBuild = sceneGraph.meshBuilds.get('mesh_1')
    expect(arm).toBeDefined()
    expect(meshBuild).toBeDefined()
    if (arm && meshBuild) {
      const bone = arm.bonesById.get('bone_1')
      expect(bone).toBeDefined()
      if (bone) {
        bone.position.x += 5
        applyLinearBlendSkinning(meshBuild, arm)
        const posArr = meshBuild.mesh.geometry.getAttribute('position').array as Float32Array
        // v2 绑定到 bone_1 权重为 1，X 坐标应平移 +5
        expect(posArr[6]).toBeCloseTo(5, 4)
      }
    }

    // bedrockBinding 解析与玩家挂接 y -= 24 补偿
    expect(resolveBedrockBindingTarget("q.item_slot_to_bone_name('righthand')")).toBe('rightitem')
    const targetBone = new THREE.Group()
    targetBone.position.set(1, 24, 3)
    targetBone.updateMatrixWorld(true)
    const attached = new THREE.Group()
    alignAttachedBoneToTarget(attached, targetBone, true)
    expect(attached.position.y).toBeCloseTo(0, 4)

    sceneGraph.dispose()
  })

  it('与 @workbench/mc-model-anim-engine 的 SceneDocument 与 ModelFormatProfile 无缝兼容', () => {
    const engineDoc = createEmptySceneDocument({ formatId: 'bedrock_entity' })
    const profile = getFormatProfile('bedrock_entity')
    const graph = buildSceneGraphController(engineDoc, {
      profile,
      viewportMode: 'textured'
    })
    expect(graph.root.rotation.order).toBe(profile.eulerOrder)
    graph.dispose()
  })

  it('正确解析基岩版 null 纹理回退、Java #var 链与 bbmodel path/id 映射', () => {
    const texNull = new THREE.DataTexture(new Uint8Array(4), 1, 1)
    const texJava = new THREE.DataTexture(new Uint8Array(4), 1, 1)
    const texBb = new THREE.DataTexture(new Uint8Array(4), 1, 1)
    const makeCube = (id: string, textureId: string | null) => {
      const f = { uv: [0, 0, 4, 4] as const, textureId }
      return {
        kind: 'cube' as const,
        id,
        name: id,
        from: [0, 0, 0] as const,
        to: [4, 4, 4] as const,
        origin: [0, 0, 0] as const,
        rotation: [0, 0, 0] as const,
        inflate: 0,
        stretch: [1, 1, 1] as const,
        boxUv: false,
        uvOffset: [0, 0] as const,
        mirrorUv: false,
        faces: { east: f, west: f, up: f, down: f, south: f, north: f }
      }
    }
    const doc: SceneDocumentLike = {
      textureWidth: 16,
      textureHeight: 16,
      textures: [
        {
          id: 'default_tex',
          name: 'default',
          path: 'textures/entity/default.png',
          width: 16,
          height: 16
        },
        { id: 'side', name: 'side', path: '#all', width: 16, height: 16 },
        { id: 'all', name: 'all', path: 'minecraft:block/planks', width: 16, height: 16 },
        { id: 'tex-0', name: 'bb', relativePath: 'textures/bb_item.png', width: 16, height: 16 }
      ],
      rootNodes: ['c_null', 'c_java', 'c_bb'],
      nodes: {
        c_null: makeCube('c_null', null),
        c_java: makeCube('c_java', '#side'),
        c_bb: makeCube('c_bb', 'tex-0')
      }
    }
    const texturesById = new Map<string, THREE.Texture>([
      ['textures/entity/default.png', texNull],
      ['minecraft:block/planks', texJava],
      ['textures/bb_item.png', texBb]
    ])
    const graph = buildSceneGraphController(doc, {
      profile: { eulerOrder: 'ZYX', renderSides: 'front' },
      viewportMode: 'textured',
      texturesById
    })
    const getMap = (id: string): THREE.Texture | null => {
      const mesh = graph.nodeObjects.get(id) as THREE.Mesh
      const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material
      return ((mat as THREE.ShaderMaterial).uniforms.map?.value as THREE.Texture | null) ?? null
    }
    expect(getMap('c_null')).toBe(texNull)
    expect(getMap('c_java')).toBe(texJava)
    expect(getMap('c_bb')).toBe(texBb)
    graph.dispose()
    texNull.dispose()
    texJava.dispose()
    texBb.dispose()
  })

  it('无贴图 Cube/Mesh/TextureMesh 与零面积 UV 面均回退程序化棋盘格并池化复用材质', () => {
    const validFace = { uv: [0, 0, 4, 4] as const, textureId: 'main' }
    const zeroUvFace = { uv: [0, 0, 0, 0] as const, textureId: 'main' }
    const texMain = new THREE.DataTexture(new Uint8Array(4), 1, 1)
    const doc: SceneDocumentLike = {
      textureWidth: 16,
      textureHeight: 16,
      textures: [{ id: 'main', name: 'main', path: 'textures/main.png', width: 16, height: 16 }],
      rootNodes: ['cube_a', 'cube_b', 'cube_zero_uv', 'mesh_untex', 'texmesh_untex'],
      nodes: {
        cube_a: {
          kind: 'cube',
          id: 'cube_a',
          name: 'cube_a',
          from: [0, 0, 0],
          to: [4, 4, 4],
          origin: [0, 0, 0],
          rotation: [0, 0, 0],
          inflate: 0,
          stretch: [1, 1, 1],
          boxUv: false,
          uvOffset: [0, 0],
          mirrorUv: false,
          colorIndex: 2,
          faces: {
            east: validFace,
            west: validFace,
            up: validFace,
            down: validFace,
            south: validFace,
            north: validFace
          }
        },
        cube_b: {
          kind: 'cube',
          id: 'cube_b',
          name: 'cube_b',
          from: [4, 0, 0],
          to: [8, 4, 4],
          origin: [0, 0, 0],
          rotation: [0, 0, 0],
          inflate: 0,
          stretch: [1, 1, 1],
          boxUv: false,
          uvOffset: [0, 0],
          mirrorUv: false,
          colorIndex: 2,
          faces: {
            east: validFace,
            west: validFace,
            up: validFace,
            down: validFace,
            south: validFace,
            north: validFace
          }
        },
        cube_zero_uv: {
          kind: 'cube',
          id: 'cube_zero_uv',
          name: 'cube_zero_uv',
          from: [0, 4, 0],
          to: [4, 8, 4],
          origin: [0, 0, 0],
          rotation: [0, 0, 0],
          inflate: 0,
          stretch: [1, 1, 1],
          boxUv: false,
          uvOffset: [0, 0],
          mirrorUv: false,
          colorIndex: 3,
          faces: {
            east: zeroUvFace,
            west: zeroUvFace,
            up: zeroUvFace,
            down: zeroUvFace,
            south: zeroUvFace,
            north: zeroUvFace
          }
        },
        mesh_untex: {
          kind: 'mesh',
          id: 'mesh_untex',
          name: 'mesh_untex',
          origin: [0, 0, 0],
          rotation: [0, 0, 0],
          colorIndex: 1,
          vertices: { v0: [0, 0, 0], v1: [2, 0, 0], v2: [0, 2, 0] },
          faces: {
            f0: {
              vertices: ['v0', 'v1', 'v2'],
              uv: { v0: [0, 0], v1: [1, 0], v2: [0, 1] },
              textureId: 'missing'
            }
          }
        },
        texmesh_untex: {
          kind: 'texture_mesh',
          id: 'texmesh_untex',
          name: 'texmesh_untex',
          textureId: 'missing',
          position: [0, 0, 0],
          rotation: [0, 0, 0],
          scale: [1, 1, 1],
          localPivot: [0, 0, 0]
        }
      }
    }
    const graph = buildSceneGraphController(doc, {
      profile: { eulerOrder: 'ZYX', renderSides: 'front' },
      viewportMode: 'textured',
      texturesById: new Map([['textures/main.png', texMain]])
    })

    const meshA = graph.nodeObjects.get('cube_a') as THREE.Mesh
    const meshB = graph.nodeObjects.get('cube_b') as THREE.Mesh
    expect(Array.isArray(meshA.material)).toBe(false)
    expect(meshA.material).toBe(meshB.material)

    const fallbackTex = graph.materialFactory.getFallbackTexture()
    const zeroMesh = graph.nodeObjects.get('cube_zero_uv') as THREE.Mesh
    const untexMesh = graph.nodeObjects.get('mesh_untex') as THREE.Mesh
    const untexTexMesh = graph.nodeObjects.get('texmesh_untex') as THREE.Mesh
    expect((zeroMesh.material as THREE.ShaderMaterial).uniforms.map?.value).toBe(fallbackTex)
    expect((untexMesh.material as THREE.ShaderMaterial).uniforms.map?.value).toBe(fallbackTex)
    expect((untexTexMesh.material as THREE.ShaderMaterial).uniforms.map?.value).toBe(fallbackTex)

    const sharedMat = meshA.material as THREE.ShaderMaterial
    const disposeSpy = vi.spyOn(sharedMat, 'dispose')
    graph.dispose()
    expect(disposeSpy).toHaveBeenCalledTimes(1)
    texMain.dispose()
  })

  it('非连续多纹理分组按 materialIndex 正确对齐材质数组并共用池化材质', () => {
    const texA = new THREE.DataTexture(new Uint8Array(4), 1, 1)
    const texB = new THREE.DataTexture(new Uint8Array(4), 1, 1)
    const fA = { uv: [0, 0, 4, 4] as const, textureId: 'a' }
    const fB = { uv: [0, 0, 4, 4] as const, textureId: 'b' }
    const doc: SceneDocumentLike = {
      textureWidth: 16,
      textureHeight: 16,
      textures: [
        { id: 'a', name: 'a', path: 'a.png', width: 16, height: 16 },
        { id: 'b', name: 'b', path: 'b.png', width: 16, height: 16 }
      ],
      rootNodes: ['multi'],
      nodes: {
        multi: {
          kind: 'cube',
          id: 'multi',
          name: 'multi',
          from: [0, 0, 0],
          to: [4, 4, 4],
          origin: [0, 0, 0],
          rotation: [0, 0, 0],
          inflate: 0,
          stretch: [1, 1, 1],
          boxUv: false,
          uvOffset: [0, 0],
          mirrorUv: false,
          faces: { east: fA, west: fA, up: fB, down: fA, south: fA, north: fA }
        }
      }
    }
    const graph = buildSceneGraphController(doc, {
      profile: { eulerOrder: 'ZYX', renderSides: 'front' },
      viewportMode: 'textured',
      texturesById: new Map([
        ['a.png', texA],
        ['b.png', texB]
      ])
    })
    const mesh = graph.nodeObjects.get('multi') as THREE.Mesh
    expect(Array.isArray(mesh.material)).toBe(true)
    const mats = mesh.material as THREE.ShaderMaterial[]
    expect(mats).toHaveLength(2)
    expect(mats[0]?.uniforms.map?.value).toBe(texA)
    expect(mats[1]?.uniforms.map?.value).toBe(texB)
    graph.dispose()
    texA.dispose()
    texB.dispose()
  })

  it('挂载于父级容器内的场景图在脱离并销毁后不会被父级遍历重复释放池化材质', () => {
    const face = { uv: [0, 0, 4, 4] as const, textureId: null }
    const doc: SceneDocumentLike = {
      textureWidth: 16,
      textureHeight: 16,
      textures: [],
      rootNodes: ['c1', 'c2'],
      nodes: {
        c1: {
          kind: 'cube',
          id: 'c1',
          name: 'c1',
          from: [0, 0, 0],
          to: [4, 4, 4],
          origin: [0, 0, 0],
          rotation: [0, 0, 0],
          inflate: 0,
          stretch: [1, 1, 1],
          boxUv: false,
          uvOffset: [0, 0],
          mirrorUv: false,
          colorIndex: 0,
          faces: { east: face, west: face, up: face, down: face, south: face, north: face }
        },
        c2: {
          kind: 'cube',
          id: 'c2',
          name: 'c2',
          from: [4, 0, 0],
          to: [8, 4, 4],
          origin: [0, 0, 0],
          rotation: [0, 0, 0],
          inflate: 0,
          stretch: [1, 1, 1],
          boxUv: false,
          uvOffset: [0, 0],
          mirrorUv: false,
          colorIndex: 0,
          faces: { east: face, west: face, up: face, down: face, south: face, north: face }
        }
      }
    }
    const graph = buildSceneGraphController(doc, {
      profile: { eulerOrder: 'ZYX', renderSides: 'front' },
      viewportMode: 'textured'
    })
    const parentRig = new THREE.Group()
    parentRig.add(graph.root)

    const mesh1 = graph.nodeObjects.get('c1') as THREE.Mesh
    const sharedMat = mesh1.material as THREE.ShaderMaterial
    const matDisposeSpy = vi.spyOn(sharedMat, 'dispose')

    // 先从父级脱离并销毁场景图，再模拟父级遍历销毁
    graph.dispose()
    expect(graph.root.parent).toBeNull()
    expect(matDisposeSpy).toHaveBeenCalledTimes(1)

    parentRig.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        const m = obj.material
        if (Array.isArray(m)) m.forEach((x) => x.dispose())
        else m.dispose()
      }
    })
    expect(matDisposeSpy).toHaveBeenCalledTimes(1)
  })

  it('支持 perTextureUvSize、Cube rescale、非递归骨骼 inflate 与分组递归高亮', () => {
    const faceA = { uv: [0, 0, 16, 16] as const, textureId: 'tex_a' }
    const faceB = { uv: [0, 0, 16, 16] as const, textureId: 'tex_b' }
    const doc: SceneDocumentLike = {
      textureWidth: 16,
      textureHeight: 16,
      textures: [
        { id: 'tex_a', name: 'tex_a', width: 32, height: 32, uvWidth: 32, uvHeight: 32 },
        { id: 'tex_b', name: 'tex_b', width: 64, height: 32, uvWidth: 64, uvHeight: 32 }
      ],
      rootNodes: ['parent_grp'],
      nodes: {
        parent_grp: {
          kind: 'group',
          id: 'parent_grp',
          name: 'parent_grp',
          origin: [0, 0, 0],
          rotation: [0, 0, 0],
          mirrorUv: false,
          reset: false,
          inflate: 2,
          colorIndex: 0,
          visible: true,
          locked: false,
          export: true,
          children: ['direct_cube', 'child_grp']
        },
        direct_cube: {
          kind: 'cube',
          id: 'direct_cube',
          name: 'direct_cube',
          parentId: 'parent_grp',
          from: [0, 0, 0],
          to: [4, 4, 4],
          origin: [2, 2, 2],
          rotation: [22.5, 0, 0],
          rescale: true,
          inflate: 0,
          stretch: [1, 1, 1],
          boxUv: false,
          uvOffset: [0, 0],
          mirrorUv: false,
          faces: { east: faceA, west: faceA, up: faceB, down: faceA, south: faceA, north: faceA }
        },
        child_grp: {
          kind: 'group',
          id: 'child_grp',
          name: 'child_grp',
          parentId: 'parent_grp',
          origin: [0, 0, 0],
          rotation: [0, 0, 0],
          mirrorUv: false,
          reset: false,
          colorIndex: 0,
          visible: true,
          locked: false,
          export: true,
          children: ['nested_cube']
        },
        nested_cube: {
          kind: 'cube',
          id: 'nested_cube',
          name: 'nested_cube',
          parentId: 'child_grp',
          from: [0, 0, 0],
          to: [4, 4, 4],
          origin: [0, 0, 0],
          rotation: [0, 0, 0],
          inflate: 0,
          stretch: [1, 1, 1],
          boxUv: false,
          uvOffset: [0, 0],
          mirrorUv: false,
          faces: { east: faceA, west: faceA, up: faceA, down: faceA, south: faceA, north: faceA }
        }
      }
    }
    const graph = buildSceneGraphController(doc, {
      profile: { eulerOrder: 'XYZ', perTextureUvSize: true, rotateCubes: true },
      viewportMode: 'textured'
    })
    const directMesh = graph.nodeObjects.get('direct_cube') as THREE.Mesh
    const nestedMesh = graph.nodeObjects.get('nested_cube') as THREE.Mesh
    // direct_cube 继承 parent_grp.inflate=2 -> 尺寸变为 8；nested_cube 不继承祖父骨骼 inflate=2 -> 尺寸保持 4
    directMesh.geometry.computeBoundingBox()
    nestedMesh.geometry.computeBoundingBox()
    expect(directMesh.geometry.boundingBox?.max.x).toBeCloseTo(4, 4)
    expect(nestedMesh.geometry.boundingBox?.max.x).toBeCloseTo(4, 4)
    expect(nestedMesh.geometry.boundingBox?.min.x).toBeCloseTo(0, 4)

    // Cube rescale (22.5 度 X 轴旋转 -> Y/Z 轴缩放 1/cos(22.5°))
    const factor = 1 / Math.cos((22.5 * Math.PI) / 180)
    expect(directMesh.scale.x).toBeCloseTo(1, 5)
    expect(directMesh.scale.y).toBeCloseTo(factor, 5)
    expect(directMesh.scale.z).toBeCloseTo(factor, 5)

    // perTextureUvSize: east(tex_a 32x32) uv=[0,0,16,16] -> u2=0.5; up(tex_b 64x32) -> u2=0.25
    const uvArr = directMesh.geometry.getAttribute('uv').array as Float32Array
    expect(uvArr[2]).toBeCloseTo(0.5, 5)
    expect(uvArr[2 * 4 * 2 + 2]).toBeCloseTo(0.25, 5)

    // 选中 BoneGroupNode 递归高亮所有后代 Cube
    graph.applySelectionHighlight(['parent_grp'], null)
    const directHl = directMesh.geometry.getAttribute('highlight').array as Uint8Array
    const nestedHl = nestedMesh.geometry.getAttribute('highlight').array as Uint8Array
    expect(directHl[0]).toBe(1)
    expect(nestedHl[0]).toBe(1)

    graph.dispose()
  })

  it('Mesh 支持多材质分组、parentOrigin 减法与 eulerOrder，纹理支持 renderSides 与 emissive/additive/layered', () => {
    const texBottom = new THREE.DataTexture(new Uint8Array(4), 1, 1)
    const texMid = new THREE.DataTexture(new Uint8Array(4), 1, 1)
    const texTop = new THREE.DataTexture(new Uint8Array(4), 1, 1)
    const faceEmissive = { uv: [0, 0, 4, 4] as const, textureId: 'tex_emissive' }
    const faceLayered = { uv: [0, 0, 4, 4] as const, textureId: 'tex_top' }
    const doc: SceneDocumentLike = {
      textureWidth: 16,
      textureHeight: 16,
      textures: [
        {
          id: 'tex_emissive',
          name: 'tex_emissive',
          width: 16,
          height: 16,
          renderMode: 'emissive',
          renderSides: 'double'
        },
        {
          id: 'tex_mid',
          name: 'tex_mid',
          width: 16,
          height: 16,
          renderMode: 'additive'
        },
        {
          id: 'tex_top',
          name: 'tex_top',
          width: 16,
          height: 16,
          renderMode: 'layered'
        }
      ],
      rootNodes: ['grp_host', 'cube_modes'],
      nodes: {
        grp_host: {
          kind: 'group',
          id: 'grp_host',
          name: 'grp_host',
          origin: [10, 5, -2],
          rotation: [0, 0, 0],
          mirrorUv: false,
          reset: false,
          colorIndex: 0,
          visible: true,
          locked: false,
          export: true,
          children: ['mesh_multi']
        },
        mesh_multi: {
          kind: 'mesh',
          id: 'mesh_multi',
          name: 'mesh_multi',
          parentId: 'grp_host',
          origin: [12, 8, 1],
          rotation: [10, 20, 30],
          vertices: { v0: [0, 0, 0], v1: [4, 0, 0], v2: [4, 4, 0], v3: [0, 4, 0] },
          faces: {
            f0: {
              vertices: ['v0', 'v1', 'v2'],
              uv: { v0: [0, 0], v1: [4, 0], v2: [4, 4] },
              textureId: 'tex_emissive'
            },
            f1: {
              vertices: ['v0', 'v2', 'v3'],
              uv: { v0: [0, 0], v2: [4, 4], v3: [0, 4] },
              textureId: 'tex_mid'
            }
          }
        },
        cube_modes: {
          kind: 'cube',
          id: 'cube_modes',
          name: 'cube_modes',
          from: [0, 0, 0],
          to: [4, 4, 4],
          origin: [0, 0, 0],
          rotation: [0, 0, 0],
          inflate: 0,
          stretch: [1, 1, 1],
          boxUv: false,
          uvOffset: [0, 0],
          mirrorUv: false,
          faces: {
            east: faceEmissive,
            west: faceLayered,
            up: faceEmissive,
            down: faceEmissive,
            south: faceEmissive,
            north: faceEmissive
          }
        }
      }
    }
    const graph = buildSceneGraphController(doc, {
      profile: { eulerOrder: 'XYZ', renderSides: 'front' },
      viewportMode: 'textured',
      texturesById: new Map<string, THREE.Texture>([
        ['tex_emissive', texBottom],
        ['tex_mid', texMid],
        ['tex_top', texTop]
      ])
    })

    const meshBuild = graph.meshBuilds.get('mesh_multi')
    expect(meshBuild).toBeDefined()
    expect(meshBuild?.mesh.position.toArray()).toEqual([2, 3, 3])
    expect(meshBuild?.mesh.rotation.order).toBe('XYZ')
    expect(Array.isArray(meshBuild?.mesh.material)).toBe(true)
    const meshMats = meshBuild?.mesh.material as THREE.ShaderMaterial[]
    expect(meshMats).toHaveLength(2)
    expect(meshMats[0]?.side).toBe(THREE.DoubleSide)
    expect(meshMats[0]?.uniforms.EMISSIVE?.value).toBe(true)
    expect(meshMats[1]?.blending).toBe(THREE.AdditiveBlending)

    const cubeMesh = graph.nodeObjects.get('cube_modes') as THREE.Mesh
    const cubeMats = cubeMesh.material as THREE.ShaderMaterial[]
    expect(cubeMats).toHaveLength(2)
    expect(cubeMats[0]?.uniforms.EMISSIVE?.value).toBe(true)
    // layered 纹理按 [top, mid, bottom] 顺序装配 t0, t1, t2
    expect(cubeMats[1]?.uniforms.t0?.value).toBe(texTop)
    expect(cubeMats[1]?.uniforms.t1?.value).toBe(texMid)
    expect(cubeMats[1]?.uniforms.t2?.value).toBe(texBottom)

    graph.dispose()
    texBottom.dispose()
    texMid.dispose()
    texTop.dispose()
  })

  it('singleTexture / singleTextureDefault 格式在多纹理含 layered 时全局应用 layered 着色器并透传 Mesh locked', () => {
    const texBase = new THREE.DataTexture(new Uint8Array(4), 1, 1)
    const texTop = new THREE.DataTexture(new Uint8Array(4), 1, 1)
    const faceNull = { uv: [0, 0, 4, 4] as const, textureId: null }
    const doc: SceneDocumentLike = {
      textureWidth: 16,
      textureHeight: 16,
      textures: [
        {
          id: 'base',
          name: 'base',
          path: 'base.png',
          width: 16,
          height: 16,
          renderMode: 'default'
        },
        { id: 'top', name: 'top', path: 'top.png', width: 16, height: 16, renderMode: 'layered' }
      ],
      rootNodes: ['c_default', 'm_locked'],
      nodes: {
        c_default: {
          kind: 'cube',
          id: 'c_default',
          name: 'c_default',
          from: [0, 0, 0],
          to: [4, 4, 4],
          origin: [0, 0, 0],
          rotation: [0, 0, 0],
          inflate: 0,
          stretch: [1, 1, 1],
          boxUv: false,
          uvOffset: [0, 0],
          mirrorUv: false,
          faces: {
            east: faceNull,
            west: faceNull,
            up: faceNull,
            down: faceNull,
            south: faceNull,
            north: faceNull
          }
        },
        m_locked: {
          kind: 'mesh',
          id: 'm_locked',
          name: 'm_locked',
          origin: [0, 0, 0],
          rotation: [0, 0, 0],
          locked: true,
          vertices: { v0: [0, 0, 0], v1: [4, 0, 0], v2: [0, 4, 0] },
          faces: {
            f0: {
              vertices: ['v0', 'v1', 'v2'],
              uv: { v0: [0, 0], v1: [4, 0], v2: [0, 4] },
              textureId: 'base'
            }
          }
        }
      }
    }
    const graph = buildSceneGraphController(doc, {
      profile: { eulerOrder: 'ZYX', singleTextureDefault: true },
      viewportMode: 'textured',
      texturesById: new Map<string, THREE.Texture>([
        ['base.png', texBase],
        ['top.png', texTop]
      ])
    })
    const cubeMat = (graph.nodeObjects.get('c_default') as THREE.Mesh)
      .material as THREE.ShaderMaterial
    expect(cubeMat.uniforms.t0?.value).toBe(texTop)
    expect(cubeMat.uniforms.t1?.value).toBe(texBase)
    const meshObj = graph.nodeObjects.get('m_locked') as THREE.Mesh
    expect(meshObj.userData.locked).toBe(true)

    graph.dispose()
    texBase.dispose()
    texTop.dispose()
  })

  it('在柔性 DQS 模式下为未切分源方块构建连续细分蒙皮网格并隐藏刚性片段，同时保持虚拟骨与挂件连续', () => {
    expect(DEFAULT_BEND_CONFIG.deformationMode).toBe('flexible_dqs')
    expect(DEFAULT_BEND_CONFIG.torsoSplitMode).toBe('three_seg')
    expect(DEFAULT_BEND_CONFIG.dqsRingCount).toBe(7)
    expect(resolveEffectiveDeformationMode({ enabled: true })).toBe('rigid_approx')
    expect(resolveEffectiveDeformationMode({ enabled: false })).toBe('flexible_dqs')
    expect(sanitizeBendConfig({ enabled: true, seamOverlap: 2.6 }).seamOverlap).toBeCloseTo(2.6, 4)

    const sourceDoc = buildProceduralPlayerRigDocument('alex')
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
    expect(expanded.applied).toBe(true)

    const graph = buildSceneGraphController(expanded.doc, {
      profile,
      viewportMode: 'textured',
      sourceDoc,
      bendConfig
    })
    expect(graph.dqsController).not.toBeNull()
    expect(graph.dqsController!.entries.length).toBeGreaterThanOrEqual(5)

    // 虚拟脊柱骨与肘膝子骨保持在 nodeObjects 中，rightItem 仍挂接在 rightForearm 下
    for (const name of ['pelvis', 'waist', 'chest', 'rightForearm', 'leftForearm', 'rightShin']) {
      const obj = [...graph.nodeObjects.values()].find((o) => o.name === name)
      expect(obj).toBeDefined()
    }
    const rightForearm = [...graph.nodeObjects.values()].find((o) => o.name === 'rightForearm')
    const rightItem = [...graph.nodeObjects.values()].find((o) => o.name === 'rightItem')
    expect(rightItem?.parent).toBe(rightForearm)

    // 刚性切分盒被隐藏并标记 dqsHiddenRigid，DQS 连续网格启用 frustumCulled=false 与 onBeforeRender
    let hiddenCount = 0
    for (const obj of graph.nodeObjects.values()) {
      if (obj instanceof THREE.Mesh && obj.userData.dqsHiddenRigid === true) {
        hiddenCount += 1
        expect(obj.visible).toBe(false)
      }
    }
    expect(hiddenCount).toBeGreaterThanOrEqual(5)
    for (const entry of graph.dqsController!.entries) {
      expect(entry.mesh.visible).toBe(true)
      expect(entry.mesh.frustumCulled).toBe(false)
      expect(entry.mesh.userData.isDqsMesh).toBe(true)
      const skinIdxAttr = entry.mesh.geometry.getAttribute('skinIndex')
      const skinWAttr = entry.mesh.geometry.getAttribute('skinWeight')
      expect(skinIdxAttr).toBeDefined()
      expect(skinWAttr).toBeDefined()
    }

    // 选中虚拟腰骨高亮覆盖全部细分顶点
    graph.applySelectionHighlight(['bone:waist'], null)
    const torsoEntry = graph.dqsController!.entries.find((e) =>
      e.boundBoneIds.includes('bone:waist')
    )
    expect(torsoEntry).toBeDefined()
    const hlArr = torsoEntry!.mesh.geometry.getAttribute('highlight').array as Uint8Array
    expect(hlArr[0]).toBe(1)
    expect(hlArr[hlArr.length - 1]).toBe(1)

    graph.dispose()
  })

  it('45 度与 30 度旋转核心方块与外衣层在柔性 DQS 模式下通过全 8 角点计算 coreRangeY 并严格对齐内部截面环', () => {
    const buildRotatedTorsoGraph = (deg: number) => {
      const baseDoc = buildProceduralPlayerRigDocument('steve')
      const profile = getFormatProfile('bedrock_entity')
      const bodyGroup = baseDoc.nodes['bone:body']!
      if (bodyGroup.kind !== 'group') throw new Error('expected body group')
      const coreId = bodyGroup.children[0]!
      const baseCore = baseDoc.nodes[coreId]!
      if (baseCore.kind !== 'cube') throw new Error('expected core cube')
      const rotatedCore = {
        ...baseCore,
        from: [-2, 12, -2] as const,
        to: [2, 24, 2] as const,
        origin: [0, 18, 0] as const,
        rotation: [deg, 0, 0] as const,
        inflate: 0
      }
      const rotatedOuter = {
        ...rotatedCore,
        id: `${coreId}_outer`,
        name: `${baseCore.name}_outer`,
        inflate: 0.25
      }
      const sourceDoc = {
        ...baseDoc,
        nodes: {
          ...baseDoc.nodes,
          [coreId]: rotatedCore,
          [rotatedOuter.id]: rotatedOuter,
          'bone:body': { ...bodyGroup, children: [coreId, rotatedOuter.id] }
        }
      }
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
      return {
        graph,
        coreEntry: graph.dqsController!.entryByCubeId.get(coreId)!,
        outerEntry: graph.dqsController!.entryByCubeId.get(rotatedOuter.id)!
      }
    }

    const collectYLevels = (pos: Float32Array): number[] => {
      const ys = new Set<number>()
      for (let i = 1; i < pos.length; i += 3) ys.add(Number(pos[i]!.toFixed(3)))
      return [...ys].sort((a, b) => a - b)
    }

    // 1) 45° 旋转 4x12x4 方块：全 8 角点 coreRangeY 应为 18 ± (6+2)/sqrt(2) = [12.3431, 23.6569]
    const g45 = buildRotatedTorsoGraph(45)
    expect(g45.coreEntry).toBeDefined()
    expect(g45.outerEntry).toBeDefined()
    const coreYs45 = collectYLevels(g45.coreEntry.skinnedData.positions)
    const exp45Min = 18 - 8 * Math.SQRT1_2
    const exp45Max = 18 + 8 * Math.SQRT1_2
    expect(coreYs45[0]!).toBeCloseTo(exp45Min, 2)
    expect(coreYs45[coreYs45.length - 1]!).toBeCloseTo(exp45Max, 2)
    const baseDoc45 = buildProceduralPlayerRigDocument('steve')
    const profile45 = getFormatProfile('bedrock_entity')
    const body45 = baseDoc45.nodes['bone:body']!
    if (body45.kind !== 'group') throw new Error('expected body group')
    const cube45 = baseDoc45.nodes[body45.children[0]!]!
    if (cube45.kind !== 'cube') throw new Error('expected cube')
    const rotCube45 = {
      ...cube45,
      from: [-2, 12, -2] as const,
      to: [2, 24, 2] as const,
      origin: [0, 18, 0] as const,
      rotation: [45, 0, 0] as const,
      inflate: 0
    }
    const range45 = computeCoreRangeY([rotCube45], {
      parentBindMat: computeSourceBoneBindWorldMatrix(baseDoc45, body45, profile45.eulerOrder),
      parentOrigin: body45.origin,
      order: profile45.eulerOrder
    })
    expect(range45[0]).toBeCloseTo(exp45Min, 3)
    expect(range45[1]).toBeCloseTo(exp45Max, 3)
    g45.graph.dispose()

    // 2) 30° 旋转（主细分轴仍为 Y）：外衣层第 1 / 第 5 内环中心严格对齐全 8 角点 coreRangeY 的 1/6 与 5/6 分位
    const g30 = buildRotatedTorsoGraph(30)
    const cos30 = Math.sqrt(3) * 0.5
    const sin30 = 0.5
    const exp30Min = 18 - (6 * cos30 + 2 * sin30)
    const exp30Max = 18 + (6 * cos30 + 2 * sin30)
    const outerYs30 = collectYLevels(g30.outerEntry.skinnedData.positions)
    const k1CenterY = exp30Min + (exp30Max - exp30Min) / 6
    const k5CenterY = exp30Min + ((exp30Max - exp30Min) * 5) / 6
    const outerHalfZProj = 2.25 * sin30
    expect(outerYs30.some((y) => Math.abs(y - (k1CenterY - outerHalfZProj)) < 0.05)).toBe(true)
    expect(outerYs30.some((y) => Math.abs(y - (k5CenterY + outerHalfZProj)) < 0.05)).toBe(true)
    g30.graph.dispose()
  })
})
