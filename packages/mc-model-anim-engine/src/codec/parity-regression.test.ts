/** Blockbench 引擎与编解码器边界及回归测试。 */
import { describe, expect, it } from 'vitest'
import { CUBE_FACE_DIRS, createEmptyCubeFaces, type CubeNode } from '../ir'
import { FORMAT_PROFILES } from '../profile'
import { buildCubeGeometryData, buildTextureMeshGeometryData } from '../render-data'
import {
  decodeBbmodel,
  decodeBedrockAnimation,
  decodeBedrockGeo,
  decodeGeckoLib4Animation,
  decodeJavaBlock,
  encodeBbmodel,
  encodeBedrockGeo,
  encodeGeckoLib4Animation,
  encodeJavaBlock
} from './index'

function makePerFaceCube(overrides: Partial<CubeNode> = {}): CubeNode {
  return {
    kind: 'cube',
    id: 'c-edge',
    name: 'c-edge',
    parentId: null,
    from: [0, 0, 0],
    to: [4, 4, 4],
    origin: [0, 0, 0],
    rotation: [0, 0, 0],
    inflate: 0,
    stretch: [1, 1, 1],
    boxUv: false,
    uvOffset: [0, 0],
    mirrorUv: false,
    faces: createEmptyCubeFaces('t0'),
    colorIndex: 0,
    visible: true,
    locked: false,
    export: true,
    ...overrides
  }
}

describe('Blockbench 几何、UV 与编解码器边界回归', () => {
  it('翻页帧与 90/180/270 UV 旋转、非正方形 perTextureUvSize 及负尺寸 Box-UV 对齐', () => {
    const cube = makePerFaceCube({
      faces: {
        ...createEmptyCubeFaces('t_rect'),
        north: { uv: [0, 0, 16, 8], rotation: 90, textureId: 't_rect', enabled: true },
        south: { uv: [0, 0, 16, 8], rotation: 180, textureId: 't_rect', enabled: true },
        east: { uv: [0, 0, 16, 8], rotation: 270, textureId: 't_rect', enabled: true }
      }
    })
    const geo = buildCubeGeometryData(cube, {
      profile: FORMAT_PROFILES.generic_mesh,
      textureWidth: 16,
      textureHeight: 16,
      uvSizeByTextureId: { t_rect: [64, 32] },
      flipbookByTextureId: { t_rect: { frameIndex: 1, frameCount: 2 } }
    })
    const northBase = CUBE_FACE_DIRS.indexOf('north') * 8
    // 64x32 下 [0,0,16,8] 归一化为 u in [0, 0.25], v in [0.75, 1.0]; 帧 1/2 映射为 [0.375, 0.5]
    // 旋转 90 度：[TL, TR, BL, BR] = [BL_raw, TL_raw, BR_raw, TR_raw]
    expect(geo.uvs[northBase]).toBeCloseTo(0, 6)
    expect(geo.uvs[northBase + 1]).toBeCloseTo(0.375, 6)
    expect(geo.uvs[northBase + 2]).toBeCloseTo(0, 6)
    expect(geo.uvs[northBase + 3]).toBeCloseTo(0.5, 6)
    expect(geo.uvs[northBase + 4]).toBeCloseTo(0.25, 6)
    expect(geo.uvs[northBase + 5]).toBeCloseTo(0.375, 6)
    expect(geo.uvs[northBase + 6]).toBeCloseTo(0.25, 6)
    expect(geo.uvs[northBase + 7]).toBeCloseTo(0.5, 6)

    // 负尺寸、零厚度与 inflate 叠加 Box-UV
    const negBox = makePerFaceCube({
      from: [2, 0, 2],
      to: [-1.5, 0, 6],
      boxUv: true,
      mirrorUv: true,
      uvOffset: [4, 4],
      inflate: 0.25
    })
    const negGeo = buildCubeGeometryData(negBox, {
      profile: FORMAT_PROFILES.bedrock_entity,
      textureWidth: 64,
      textureHeight: 64
    })
    expect(negGeo.indices.length).toBe(36)
  })

  it('TextureMesh 支持非正方形贴图、动画帧切片、scale 与 localPivot 变换', () => {
    // 2x4 两帧贴图（每帧 2x2）：第 0 帧左上像素实心，第 1 帧右下像素实心
    const rgba = new Uint8Array(2 * 4 * 4)
    rgba[3] = 255
    rgba[(3 * 2 + 1) * 4 + 3] = 255
    const mesh = buildTextureMeshGeometryData(rgba, {
      width: 2,
      height: 4,
      uvWidth: 8,
      uvHeight: 4,
      frameIndex: 1,
      frameCount: 2,
      scale: [2, 3, 1],
      localPivot: [4, 1, -2]
    })
    expect(mesh.quadCount).toBe(10)
    // 顶部表面在第 1 帧采样 V in [0, 0.5]
    expect(mesh.uvs[1]).toBeCloseTo(0.5, 6)
    expect(mesh.uvs[3]).toBeCloseTo(0, 6)
  })

  it('缺少 format_version 的旧版 geometry.* 文件识别为 bedrock_old 并保留混合 mirror 约束', () => {
    const noFvLegacy = JSON.stringify({
      'geometry.legacy_nofv': {
        texturewidth: 32,
        textureheight: 32,
        bones: [
          {
            name: 'MixedBone',
            pivot: [0, 0, 0],
            mirror: true,
            cubes: [
              { origin: [0, 0, 0], size: [2, 2, 2], uv: [0, 0] },
              { origin: [2, 0, 0], size: [2, 2, 2], uv: { north: { uv: [0, 0], uv_size: [2, 2] } } }
            ]
          },
          {
            name: 'Child',
            parent: 'mixedbone',
            pivot: [0, 2, 0]
          }
        ]
      }
    })
    const dec = decodeBedrockGeo(noFvLegacy)
    expect(dec.document.formatId).toBe('bedrock_old')
    expect(dec.document.nodes['bone:Child']?.parentId).toBe('bone:MixedBone')
    const enc = encodeBedrockGeo(dec.document, { preserveJsonc: false })
    const parsed = JSON.parse(enc.text) as {
      format_version: string
      'minecraft:geometry': { bones: { mirror?: boolean; cubes?: { uv: unknown }[] }[] }[]
    }
    expect(parsed.format_version).toBe('1.12.0')
    expect(parsed['minecraft:geometry'][0]?.bones[0]?.mirror).toBe(true)
    expect(Array.isArray(parsed['minecraft:geometry'][0]?.bones[0]?.cubes?.[1]?.uv)).toBe(false)

    const forcedLegacy = encodeBedrockGeo(dec.document, {
      preserveJsonc: false,
      formatVersion: '1.8.0'
    })
    const legacyParsed = JSON.parse(forcedLegacy.text) as {
      format_version: string
      'geometry.legacy_nofv': { bones: { mirror?: boolean; cubes?: { uv: unknown }[] }[] }
    }
    expect(legacyParsed.format_version).toBe('1.8.0')
    expect(legacyParsed['geometry.legacy_nofv'].bones[0]?.mirror).toBe(true)
    expect(Array.isArray(legacyParsed['geometry.legacy_nofv'].bones[0]?.cubes?.[1]?.uv)).toBe(true)
  })

  it('Java Block 支持 texture_size、#missing、inflate 烘焙与多轴旋转往返，GeckoLib4 保留 0.0 与 bezier', () => {
    const javaJson = JSON.stringify({
      texture_size: [64, 32],
      textures: { a: 'demo:block/a' },
      elements: [
        {
          from: [0, 0, 0],
          to: [8, 8, 8],
          rotation: { origin: [4, 4, 4], x: 22.5, y: 45, z: 0, rescale: true },
          faces: { up: { texture: '#missing' } }
        }
      ]
    })
    const jDec = decodeJavaBlock(javaJson)
    const jEnc = encodeJavaBlock(jDec.document)
    const jParsed = JSON.parse(jEnc.text) as {
      texture_size: number[]
      elements: { faces: { up: { texture: string; uv: number[] } } }[]
    }
    expect(jParsed.texture_size).toEqual([64, 32])
    expect(jParsed.elements[0]?.faces.up.texture).toBe('#missing')
    expect(jParsed.elements[0]?.faces.up.uv).toEqual([0, 0, 8, 8])

    const gAnim = JSON.stringify({
      format_version: '1.8.0',
      animations: {
        idle: {
          animation_length: 1,
          bones: {
            head: {
              rotation: {
                '0.0': {
                  post: [0, 15, 0],
                  lerp_mode: 'bezier',
                  bezier_left_time: [-0.1, -0.1, -0.1],
                  bezier_left_value: [1, 2, 3]
                }
              }
            }
          }
        }
      }
    })
    const gDec = decodeGeckoLib4Animation(gAnim)
    const gEnc = encodeGeckoLib4Animation(gDec.animations)
    const gParsed = JSON.parse(gEnc.text) as {
      animations: { idle: { bones: { head: { rotation: Record<string, unknown> } } } }
    }
    expect(Object.keys(gParsed.animations.idle.bones.head.rotation)).toContain('0.0')
    expect(encodeBbmodel(decodeBbmodel(encodeBbmodel(jDec.document).text).document).text).toContain(
      '"format_version": "5.0"'
    )
  })

  it('Bedrock animation 通道直接携带单点 { post, lerp_mode } 对象时不拆分为伪造时间戳关键帧', () => {
    const raw = JSON.stringify({
      format_version: '1.8.0',
      animations: {
        'animation.single_post': {
          bones: {
            head: {
              rotation: {
                post: [-30, 15, 0],
                lerp_mode: 'catmullrom'
              }
            }
          }
        }
      }
    })
    const decoded = decodeBedrockAnimation(raw)
    const track = decoded.animations[0]?.tracks[0]
    expect(track?.keyframes).toHaveLength(1)
    expect(track?.keyframes[0]?.time).toBe(0)
    expect(track?.keyframes[0]?.interpolation).toBe('catmullrom')
    expect(track?.keyframes[0]?.dataPoints[0]?.pre).toEqual([30, -15, 0])
  })
})
