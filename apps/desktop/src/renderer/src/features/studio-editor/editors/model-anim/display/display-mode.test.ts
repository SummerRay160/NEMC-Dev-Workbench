import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import {
  applyDisplaySlotTransform,
  assembleModelAttachments,
  buildDisplaySlotReferenceProp,
  buildDisplaySplitPreviewPasses,
  buildProceduralMannequin,
  computeGuiFitToFrame,
  createDefaultDisplayTransform,
  DISPLAY_SLOT_IDS,
  resolveGuiLightParams
} from './index'

describe('9 槽位 Display Mode 与参考人偶装配', () => {
  it('覆盖全部 9 个标准槽位并正确处理左手镜像与 GUI fit_to_frame', () => {
    expect(DISPLAY_SLOT_IDS).toEqual([
      'thirdperson_righthand',
      'thirdperson_lefthand',
      'firstperson_righthand',
      'firstperson_lefthand',
      'ground',
      'gui',
      'head',
      'fixed',
      'on_shelf'
    ])

    const rightObj = new THREE.Group()
    const leftObj = new THREE.Group()
    const tf = {
      translation: [4, 2, -1] as const,
      rotation: [30, 45, 10] as const,
      scale: [0.5, 0.5, 0.5] as const
    }
    applyDisplaySlotTransform(rightObj, 'thirdperson_righthand', tf)
    applyDisplaySlotTransform(leftObj, 'thirdperson_lefthand', tf)
    expect(rightObj.position.x).toBe(4)
    expect(leftObj.position.x).toBe(-4)

    const fit = computeGuiFitToFrame(
      new THREE.Box3(new THREE.Vector3(0, 0, 0), new THREE.Vector3(16, 32, 16))
    )
    expect(fit.scale[0]).toBeCloseTo((16 * 0.85) / 32, 5)
    expect(resolveGuiLightParams('front')).toEqual({ lightSide: 4, shade: true })
    expect(createDefaultDisplayTransform('on_shelf').rotation).toEqual([0, 180, 0])
  })

  it('构建 Steve/Alex 程序化 MIT 人偶与原版皮肤 64x64 Box UV 映射及挂件', () => {
    const skinTex = new THREE.DataTexture(new Uint8Array(64 * 64 * 4), 64, 64)
    const steve = buildProceduralMannequin('steve', { available: true, skinTexture: skinTex })
    const alex = buildProceduralMannequin('alex')
    expect(steve.bones.has('rightitem')).toBe(true)
    expect(alex.bones.has('leftitem')).toBe(true)

    const headMesh = steve.bones.get('head')?.children[0] as THREE.Mesh
    const uvAttr = headMesh.geometry.getAttribute('uv') as THREE.BufferAttribute
    expect(uvAttr.count).toBe(24)
    // head Box UV [0, 0] 在 64x64 中所有 U 应在 [0, 32/64]，V 应在 [48/64, 1]
    for (let i = 0; i < uvAttr.count; i++) {
      expect(uvAttr.getX(i)).toBeLessThanOrEqual(32 / 64 + 1e-4)
      expect(uvAttr.getY(i)).toBeGreaterThanOrEqual(48 / 64 - 1e-4)
    }
    skinTex.dispose()

    const sword = new THREE.Group()
    const bound = assembleModelAttachments(steve.bones, [
      {
        id: 'sword',
        object: sword,
        bedrockBinding: "q.item_slot_to_bone_name('righthand')",
        offset: [0, 1, 0]
      }
    ])
    expect(bound).toEqual(['sword'])

    const prop = buildDisplaySlotReferenceProp('gui')
    expect(prop.children.length).toBe(1)

    const passes = buildDisplaySplitPreviewPasses({
      totalWidth: 800,
      totalHeight: 400,
      thirdPersonScene: new THREE.Scene(),
      thirdPersonCamera: new THREE.PerspectiveCamera(),
      firstPersonScene: new THREE.Scene(),
      firstPersonCamera: new THREE.PerspectiveCamera()
    })
    expect(passes.length).toBe(2)
    expect(passes[0]?.width).toBe(400)
    expect(passes[1]?.x).toBe(400)

    steve.dispose()
    alex.dispose()
  })
})
