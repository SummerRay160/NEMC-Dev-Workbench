/** Blockbench 渲染、Gizmo、预览恢复与停靠优先级的回归与边界测试。 */
import {
  createEmptyCubeFaces,
  getFormatProfile,
  type CubeNode,
  type SceneDocument
} from '@workbench/mc-model-anim-engine'
import * as THREE from 'three'
import { describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick, ref } from 'vue'
import type { EditorSubmode } from '../../../../../../shared/dto/studio-editor'
import { createUseDockLayout, type DockLayoutState } from '../../dock/use-dock-layout'
import {
  applyPreviewNodesToGraph,
  restoreNodesInGraph
} from './composables/viewport-eval/gizmo-node-apply'
import { useModelAnimDockSync } from './composables/viewport-runtime/use-model-anim-dock-sync'
import { CustomTransformGizmo } from './gizmo'
import { buildSceneGraphController, type SceneDocumentLike } from './rendering'
import { GLSL3_MC_LIGHTING_FN } from './rendering/shaders/shader-prelude'
import type { PerTab3DState } from './rendering/types'

function makeSceneDoc(cube: CubeNode, textures: SceneDocument['textures']): SceneDocument {
  return {
    id: 'doc_1',
    formatId: 'bedrock_old',
    name: 'doc_1',
    modelIdentifier: 'geometry.test',
    textureWidth: 16,
    textureHeight: 16,
    visibleBox: [1, 1, 1],
    visibleBoxOffset: [0, 0, 0],
    ambientOcclusion: true,
    frontGuiLight: false,
    textures,
    rootNodes: [cube.id],
    nodes: { [cube.id]: cube },
    displaySlots: {},
    animations: [],
    controllers: []
  }
}

function makeCube(overrides: Partial<CubeNode> = {}): CubeNode {
  return {
    kind: 'cube',
    id: 'c1',
    name: 'c1',
    parentId: null,
    from: [0, 0, 0],
    to: [4, 4, 4],
    origin: [2, 2, 2],
    rotation: [0, 0, 0],
    inflate: 0,
    stretch: [1, 1, 1],
    boxUv: false,
    uvOffset: [0, 0],
    mirrorUv: false,
    faces: createEmptyCubeFaces(null),
    colorIndex: 0,
    visible: true,
    locked: false,
    export: true,
    ...overrides
  }
}

describe('Gizmo local 空间旋转与 Dock 子模式优先级边界', () => {
  it('rotated targetObject 在 local 空间下绕 X/Y/Z 旋转输出精确签名角度', () => {
    const gizmo = new CustomTransformGizmo()
    gizmo.setMode('rotate')
    gizmo.setSpace('local')
    const target = new THREE.Group()
    target.rotation.y = Math.PI * 0.5
    target.updateMatrixWorld(true)
    gizmo.setTarget([0, 0, 0], target)

    // 局部 X 轴对应世界 -Z 轴：从 +Y 拖向 +X（沿局部 +X 观测为 +90°）
    const startRay = new THREE.Ray(new THREE.Vector3(0, 1, -5), new THREE.Vector3(0, 0, 1))
    expect(gizmo.beginDrag('x', startRay)).toBe(true)
    const endRay = new THREE.Ray(new THREE.Vector3(1, 0, -5), new THREE.Vector3(0, 0, 1))
    const res = gizmo.updateDrag(endRay)
    expect(res?.deltaScalar).toBe(90)
    expect(res?.deltaVector).toEqual([90, 0, 0])
    gizmo.dispose()
  })

  it('useModelAnimDockSync 在 model <-> animation 切换、手动 toggleRegion(bottom) 与 resetLayout 下保持优先级', async () => {
    const defaults: DockLayoutState<'outliner' | 'textures' | 'timeline' | 'inspector'> = {
      slots: {
        leftTop: 'outliner',
        leftBottom: 'textures',
        bottom: 'timeline',
        right: 'inspector'
      },
      leftWidth: 276,
      leftTopRatio: 0.56,
      bottomHeight: 244,
      rightWidth: 344,
      showLeft: true,
      showBottom: true,
      showRight: true,
      collapsed: { outliner: false, textures: false, timeline: true, inspector: false }
    }
    const useDock = createUseDockLayout({
      storageKey: 'nw.test.modelAnim.dockSync.v3',
      panels: ['outliner', 'textures', 'timeline', 'inspector'],
      defaults
    })
    let sync!: ReturnType<typeof useModelAnimDockSync>
    let dock!: ReturnType<typeof useDock>
    const submode = ref<EditorSubmode>('model')
    const scope = effectScope()
    scope.run(() => {
      dock = useDock()
      const tabState = ref<PerTab3DState>({
        tabId: 't1',
        camera: {
          projection: 'perspective',
          preset: 'free',
          position: [28, 24, 28],
          target: [0, 8, 0],
          fov: 45,
          orthoZoom: 1
        },
        layoutMode: 'single',
        viewportMode: 'textured',
        gizmoMode: 'resize',
        gizmoSpace: 'global',
        gizmoSnap: 1,
        displayModeActive: false,
        activeDisplaySlot: 'thirdperson_righthand',
        showGrid: true,
        showSubGrid: false,
        showBoundsWarning: true,
        timeline: {
          clipId: null,
          playing: false,
          currentTime: 0,
          duration: 2,
          fps: 30,
          playbackRate: 1,
          loopMode: 'loop'
        },
        selectedNodeIds: [],
        selectedFaceDir: null,
        referenceImages: [],
        referenceVideo: null
      })
      const updateTabState = vi.fn((patch: Partial<PerTab3DState>) => {
        tabState.value = { ...tabState.value, ...patch }
      })
      sync = useModelAnimDockSync({ dock, submode, tabState, updateTabState })
    })

    expect(dock.layout.value.collapsed.timeline).toBe(true)
    submode.value = 'animation'
    await nextTick()
    expect(dock.layout.value.collapsed.timeline).toBe(false)

    sync.handleToggleRegion('bottom')
    expect(dock.layout.value.showBottom).toBe(false)

    sync.handleResetLayout()
    expect(dock.layout.value.showBottom).toBe(true)
    expect(dock.layout.value.collapsed.timeline).toBe(false)

    // 未在 model 手动切换过 bottom 时，切回 model 自动折叠 timeline
    submode.value = 'model'
    await nextTick()
    expect(dock.layout.value.collapsed.timeline).toBe(true)

    // 在 model 手动展开 timeline 后，再切到 animation 并切回 model 应保留用户展开状态
    sync.handleToggleCollapse('timeline')
    expect(dock.layout.value.collapsed.timeline).toBe(false)
    submode.value = 'animation'
    await nextTick()
    submode.value = 'model'
    await nextTick()
    expect(dock.layout.value.collapsed.timeline).toBe(false)

    scope.stop()
  })
})

describe('Blockbench 渲染与预览已捕获缺陷回归', () => {
  it('applyLightSide(1..5) 与 Blockbench texture.vert.glsl LIGHTSIDE 置换矩阵完全一致', () => {
    const compact = GLSL3_MC_LIGHTING_FN.replace(/\s+/g, '')
    expect(compact).toContain('if(side==1)returnvec3(n.x,-n.z,n.y);')
    expect(compact).toContain('if(side==2)returnvec3(n.y,n.x,n.z);')
    expect(compact).toContain('if(side==3)returnvec3(n.x,-n.y,n.z);')
    expect(compact).toContain('if(side==4)returnvec3(n.x,n.z,n.y);')
    expect(compact).toContain('if(side==5)returnvec3(n.y,-n.x,n.z);')
  })

  it('singleTexture 格式存在任一 layered 纹理时默认面也应装配 layered 叠加着色器', () => {
    const texBase = new THREE.DataTexture(new Uint8Array(4), 1, 1)
    const texOverlay = new THREE.DataTexture(new Uint8Array(4), 1, 1)
    const doc: SceneDocumentLike = makeSceneDoc(makeCube({ faces: createEmptyCubeFaces(null) }), [
      {
        id: 'base',
        name: 'base.png',
        path: 'base.png',
        relativePath: 'base.png',
        width: 16,
        height: 16,
        uvWidth: 16,
        uvHeight: 16,
        wrapMode: 'clamp',
        renderSides: 'front',
        renderMode: 'default',
        frameCount: 1,
        frameTime: 1
      },
      {
        id: 'overlay',
        name: 'overlay.png',
        path: 'overlay.png',
        relativePath: 'overlay.png',
        width: 16,
        height: 16,
        uvWidth: 16,
        uvHeight: 16,
        wrapMode: 'clamp',
        renderSides: 'front',
        renderMode: 'layered',
        frameCount: 1,
        frameTime: 1
      }
    ])
    const graph = buildSceneGraphController(doc, {
      profile: getFormatProfile('bedrock_old'),
      viewportMode: 'textured',
      texturesById: new Map([
        ['base.png', texBase],
        ['overlay.png', texOverlay]
      ])
    })
    const mesh = graph.nodeObjects.get('c1') as THREE.Mesh
    const mat = (
      Array.isArray(mesh.material) ? mesh.material[0] : mesh.material
    ) as THREE.ShaderMaterial
    expect(mat.uniforms.t0?.value).toBe(texOverlay)
    expect(mat.uniforms.t1?.value).toBe(texBase)
    graph.dispose()
    texBase.dispose()
    texOverlay.dispose()
  })

  it('旋转 Cube 的实时 resize 预览沿自身局部轴平移，且取消拖拽保留 rescale=true 缩放', () => {
    const baseCube = makeCube({
      from: [0, 0, 0],
      to: [4, 4, 4],
      origin: [2, 2, 2],
      rotation: [0, 90, 0],
      rescale: true
    })
    const resizedCube: CubeNode = { ...baseCube, to: [6, 4, 4] }
    const doc = makeSceneDoc(baseCube, [])
    const graph = buildSceneGraphController(doc, {
      profile: { eulerOrder: 'ZYX', renderSides: 'front', rotateCubes: true },
      viewportMode: 'solid'
    })
    const obj = graph.nodeObjects.get('c1') as THREE.Mesh

    applyPreviewNodesToGraph({
      graph,
      baseDoc: doc,
      previewNodes: { c1: resizedCube },
      ids: ['c1']
    })
    // 绕 Y 旋转 90° 后，局部 +X 偏移 (+1) 应映射到父空间 -Z 偏移 (-1)，而非 +X (+1)
    expect(obj.position.x).toBeCloseTo(2, 4)
    expect(obj.position.z).toBeCloseTo(1, 4)

    const diagCube = makeCube({
      id: 'c_diag',
      from: [0, 0, 0],
      to: [4, 4, 4],
      origin: [2, 2, 2],
      rotation: [45, 0, 0],
      rescale: true
    })
    const diagDoc = makeSceneDoc(diagCube, [])
    const diagGraph = buildSceneGraphController(diagDoc, {
      profile: { eulerOrder: 'XYZ', renderSides: 'front', rotateCubes: true },
      viewportMode: 'solid'
    })
    const diagObj = diagGraph.nodeObjects.get('c_diag') as THREE.Mesh
    const expectedFactor = 1 / Math.cos((45 * Math.PI) / 180)
    expect(diagObj.scale.y).toBeCloseTo(expectedFactor, 5)
    diagObj.position.set(5, 5, 5)
    restoreNodesInGraph(diagGraph, diagDoc, ['c_diag'])
    expect(diagObj.scale.y).toBeCloseTo(expectedFactor, 5)

    graph.dispose()
    diagGraph.dispose()
  })
})
