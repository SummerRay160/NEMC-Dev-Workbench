import * as THREE from 'three'
import { describe, expect, it, vi } from 'vitest'
import {
  buildBrushOutlineShaderSource,
  buildDirectionHelperShaderSource,
  buildLayeredShaderSource,
  buildMarkerShaderSource,
  buildSolidShaderSource,
  buildTextureShaderSource,
  buildUvHelperShaderSource,
  createBrushOutlineShaderMaterial,
  createDqsPoseUniformBlock,
  createMarkerShaderMaterial,
  createViewportMaterialFactory,
  uploadDqsPoseBlockToMaterial
} from './index'

describe('7 对 MC GLSL ES 3.00 着色器与视口材质工厂', () => {
  it('全部 7 对着色器均符合 GLSL3 语法（out fragColor、texture、centroid）', () => {
    const texSrc = buildTextureShaderSource(true)
    expect(texSrc.vertexShader).toContain('centroid out vec2 vUv;')
    expect(texSrc.fragmentShader).toContain('centroid in vec2 vUv;')
    expect(texSrc.fragmentShader).toContain('out vec4 fragColor;')
    expect(texSrc.fragmentShader).toContain('texture(map, vUv)')
    expect(texSrc.fragmentShader).toContain('color.a < 0.01')
    expect(texSrc.fragmentShader).toContain('1.0 - color.a')
    expect(texSrc.fragmentShader).toContain('outAlpha = 1.0;')
    expect(texSrc.fragmentShader).toContain('sRGBTransferOETF(')
    expect(texSrc.fragmentShader).toContain('sRGBTransferEOTF(')
    expect(texSrc.fragmentShader).toContain('linearToOutputTexel(')
    expect(texSrc.fragmentShader).not.toContain('#include <colorspace_fragment>')
    expect(texSrc.vertexShader).toContain('0.15 * ln.x * ln.x')
    expect(texSrc.vertexShader).not.toContain('clamp(')
    const compactVert = texSrc.vertexShader.replace(/\s+/g, '')
    expect(compactVert).toContain('if(side==1)returnvec3(n.x,-n.z,n.y);')
    expect(compactVert).toContain('if(side==2)returnvec3(n.y,n.x,n.z);')
    expect(compactVert).toContain('if(side==3)returnvec3(n.x,-n.y,n.z);')
    expect(compactVert).toContain('if(side==4)returnvec3(n.x,n.z,n.y);')
    expect(compactVert).toContain('if(side==5)returnvec3(n.y,-n.x,n.z);')

    const texNoCentroid = buildTextureShaderSource(false)
    expect(texNoCentroid.vertexShader).not.toContain('centroid')

    const layered = buildLayeredShaderSource(true)
    expect(layered.fragmentShader).toContain('alpha < 0.05')
    expect(layered.fragmentShader).toContain('texture(t2, vUv)')
    expect(layered.fragmentShader).toContain('linearToOutputTexel(')
    expect(layered.fragmentShader).toContain('sRGBTransferOETF(')

    const solid = buildSolidShaderSource()
    expect(solid.fragmentShader).toContain('uniform float BRIGHTNESS;')
    expect(solid.fragmentShader).toContain('applySolidHighlightLift')
    expect(solid.fragmentShader).toContain('outRgb.b *= 1.16')
    expect(solid.fragmentShader).toContain('linearToOutputTexel(')

    const uvHelper = buildUvHelperShaderSource(true)
    expect(uvHelper.fragmentShader).toContain('centroid in vec2 vUv;')
    expect(uvHelper.fragmentShader).toContain('linearToOutputTexel(')

    const dirHelper = buildDirectionHelperShaderSource()
    expect(dirHelper.fragmentShader).toContain('gl_FrontFacing')
    expect(dirHelper.fragmentShader).toContain('linearToOutputTexel(')

    const marker = buildMarkerShaderSource()
    expect(marker.fragmentShader).toContain('out vec4 fragColor;')
    expect(marker.fragmentShader).toContain('linearToOutputTexel(')

    const brush = buildBrushOutlineShaderSource()
    expect(brush.fragmentShader).toContain('dFdx(dist)')
    expect(brush.fragmentShader).toContain('dFdy(dist)')
    expect(brush.fragmentShader).toContain('linearToOutputTexel(')
  })

  it('材质工厂支持全部 6 种视口模式且全部采用 THREE.GLSL3', () => {
    const factory = createViewportMaterialFactory()
    const modes = ['textured', 'solid', 'colored_solid', 'wireframe', 'normal', 'uv'] as const
    const mats = modes.map((mode, idx) =>
      factory.createMaterial({
        mode,
        colorIndex: idx,
        emissive: mode === 'textured',
        aoShade: 0.8,
        lightEmission: 0.2
      })
    )
    for (const mat of mats) {
      expect(mat.glslVersion).toBe(THREE.GLSL3)
      expect(factory.ownsMaterial(mat)).toBe(true)
    }
    expect(mats[3]?.wireframe).toBe(true)

    factory.updateSharedUniforms({ shade: false, lightSide: 2, lightColor: 0xffaa00 })
    expect(mats[0]?.uniforms.SHADE?.value).toBe(false)
    expect(mats[0]?.uniforms.LIGHTSIDE?.value).toBe(2)

    const markerMat = createMarkerShaderMaterial({ circular: true })
    const brushMat = createBrushOutlineShaderMaterial({ shape: 'circle' })
    expect(markerMat.glslVersion).toBe(THREE.GLSL3)
    expect(brushMat.glslVersion).toBe(THREE.GLSL3)
    expect(factory.ownsMaterial(markerMat)).toBe(false)
    markerMat.dispose()
    brushMat.dispose()
    factory.dispose()
  })

  it('无贴图时绑定工厂实例自有兜底纹理并施加柔和色板染色，同时在 dispose 时释放', () => {
    const f1 = createViewportMaterialFactory()
    const f2 = createViewportMaterialFactory()

    const m1 = f1.createMaterial({ mode: 'textured', map: null, colorIndex: 1 })
    const m2 = f2.createMaterial({ mode: 'textured', map: null, colorIndex: 1 })
    const fb1 = f1.getFallbackTexture()
    const fb2 = f2.getFallbackTexture()
    expect(fb1).not.toBe(fb2)
    expect(m1.uniforms.map?.value).toBe(fb1)
    expect(m1.uniforms.HAS_MAP?.value).toBe(true)
    expect(m2.uniforms.map?.value).toBe(fb2)
    const tint1 = (m1.uniforms.TINT_COLOR?.value as THREE.Color).getHex()
    expect(tint1).not.toBe(0xffffff)

    const fbDisposeSpy = vi.spyOn(fb1, 'dispose')
    const matDisposeSpy = vi.spyOn(m1, 'dispose')
    f1.dispose()
    f2.dispose()
    expect(fbDisposeSpy).toHaveBeenCalledTimes(1)
    expect(matDisposeSpy).toHaveBeenCalledTimes(1)
  })

  it('按完整着色器参数池化复用材质并在参数不同时隔离实例', () => {
    const factory = createViewportMaterialFactory()
    const texA = new THREE.DataTexture(new Uint8Array(4), 1, 1)
    const texB = new THREE.DataTexture(new Uint8Array(4), 1, 1)

    const a1 = factory.createMaterial({ mode: 'textured', map: texA, shade: true, lightSide: 0 })
    const a2 = factory.createMaterial({ mode: 'textured', map: texA, shade: true, lightSide: 0 })
    expect(a1).toBe(a2)

    const diffMap = factory.createMaterial({ mode: 'textured', map: texB, shade: true })
    const diffSide = factory.createMaterial({
      mode: 'textured',
      map: texA,
      side: THREE.DoubleSide
    })
    const diffEmissive = factory.createMaterial({
      mode: 'textured',
      map: texA,
      emissive: true
    })
    const diffTint = factory.createMaterial({
      mode: 'textured',
      map: texA,
      tintColor: 0xff0000
    })
    const diffCentroid = factory.createMaterial({
      mode: 'textured',
      map: texA,
      useCentroid: false
    })
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0)
    const diffClip = factory.createMaterial({
      mode: 'textured',
      map: texA,
      clippingPlanes: [plane]
    })

    const diffWrap = factory.createMaterial({
      mode: 'textured',
      map: texA,
      wrapMode: 'repeat'
    })
    const diffBlending = factory.createMaterial({
      mode: 'textured',
      map: texA,
      blending: THREE.AdditiveBlending
    })
    const layeredMat = factory.createMaterial({
      mode: 'textured',
      layers: [texA, texB, null]
    })
    expect(diffBlending.transparent).toBe(true)
    expect(diffBlending.blending).toBe(THREE.AdditiveBlending)

    expect(
      new Set([
        a1,
        diffMap,
        diffSide,
        diffEmissive,
        diffTint,
        diffCentroid,
        diffClip,
        diffWrap,
        diffBlending,
        layeredMat
      ]).size
    ).toBe(10)

    // 共享光照更新后重键池化，旧参数不再命中已变更材质
    factory.updateSharedUniforms({ shade: false })
    const afterUpdateOld = factory.createMaterial({ mode: 'textured', map: texA, shade: true })
    const afterUpdateNew = factory.createMaterial({ mode: 'textured', map: texA, shade: false })
    expect(afterUpdateOld).not.toBe(a1)
    expect(afterUpdateNew).toBe(a1)

    factory.dispose()
    texA.dispose()
    texB.dispose()
  })

  it('全部 5 套主着色器支持 DQS 蒙皮、材质池化维度隔离与每对象姿态块上传', () => {
    const texDqs = buildTextureShaderSource(true, true)
    expect(texDqs.vertexShader).toContain('in vec4 skinIndex;')
    expect(texDqs.vertexShader).toContain('in vec4 skinWeight;')
    expect(texDqs.vertexShader).toContain('uniform float uDqsEnabled;')
    expect(texDqs.vertexShader).toContain('uniform vec4 uDqsReal[16];')
    expect(texDqs.vertexShader).toContain('uniform vec4 uDqsDual[16];')
    expect(texDqs.vertexShader).toContain('len <= 1e-6')
    expect(texDqs.vertexShader).not.toContain('clamp(')

    const dqsSources = [
      texDqs,
      buildLayeredShaderSource(true, true),
      buildSolidShaderSource(true),
      buildDirectionHelperShaderSource(true),
      buildUvHelperShaderSource(true, true)
    ]
    for (const src of dqsSources) {
      expect(src.vertexShader).toContain('applyDqsSkinning(skinnedPos, skinnedNormal);')
      expect(src.vertexShader).toContain('uniform vec4 uDqsReal[16];')
      expect(src.vertexShader).not.toContain('clamp(')
    }

    const factory = createViewportMaterialFactory()
    const rigidMat = factory.createMaterial({ mode: 'solid', useDqsSkinning: false })
    const dqsMat1 = factory.createMaterial({ mode: 'solid', useDqsSkinning: true })
    const dqsMat2 = factory.createMaterial({ mode: 'solid', useDqsSkinning: true })
    const dqsGhost = factory.createMaterial({
      mode: 'solid',
      useDqsSkinning: true,
      ghostTint: [1, 0, 0],
      ghostOpacity: 0.28,
      depthWrite: false
    })
    expect(dqsMat1).toBe(dqsMat2)
    expect(dqsMat1).not.toBe(rigidMat)
    expect(dqsMat1).not.toBe(dqsGhost)
    expect(dqsGhost.uniforms.GHOST_OPACITY?.value).toBeCloseTo(0.28, 4)
    expect(dqsGhost.uniforms.uDqsEnabled?.value).toBe(1)

    const blockA = createDqsPoseUniformBlock(true)
    const blockB = createDqsPoseUniformBlock(true)
    blockA.real[0] = 0.5
    blockB.real[0] = -0.25
    uploadDqsPoseBlockToMaterial(dqsMat1, blockA)
    expect((dqsMat1.uniforms.uDqsReal?.value as Float32Array)[0]).toBeCloseTo(0.5, 5)
    uploadDqsPoseBlockToMaterial(dqsMat1, blockB)
    expect((dqsMat1.uniforms.uDqsReal?.value as Float32Array)[0]).toBeCloseTo(-0.25, 5)

    // 全部 5 套主着色器与多层贴图模式均通过正式 GHOST_OPACITY 与 TINT_COLOR uniform 支持半透明虚影
    const texA = new THREE.DataTexture(new Uint8Array(4), 1, 1)
    const texB = new THREE.DataTexture(new Uint8Array(4), 1, 1)
    const layeredGhost = factory.createMaterial({
      mode: 'textured',
      layers: [texA, texB, null],
      ghostTint: [0.2, 0.4, 0.8],
      ghostOpacity: 0.35
    })
    const layeredNormal = factory.createMaterial({
      mode: 'textured',
      layers: [texA, texB, null]
    })
    expect(layeredGhost).not.toBe(layeredNormal)
    expect(layeredGhost.uniforms.GHOST_OPACITY?.value).toBeCloseTo(0.35, 4)
    expect((layeredGhost.uniforms.TINT_COLOR?.value as THREE.Color).b).toBeCloseTo(0.8, 4)
    for (const mode of ['textured', 'solid', 'uv', 'normal'] as const) {
      const m = factory.createMaterial({ mode, ghostOpacity: 0.4, ghostTint: [0.5, 0.6, 0.7] })
      expect(m.uniforms.GHOST_OPACITY?.value).toBeCloseTo(0.4, 4)
      expect(m.transparent).toBe(true)
      expect(m.fragmentShader).toContain('uniform float GHOST_OPACITY;')
    }
    texA.dispose()
    texB.dispose()
    factory.dispose()
  })
})
