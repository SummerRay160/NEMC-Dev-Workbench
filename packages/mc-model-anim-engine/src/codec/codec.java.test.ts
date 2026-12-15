import { describe, expect, it } from 'vitest'
import {
  buildBendGeoDocument,
  buildProceduralPlayerRigDocument,
  DEG_TO_RAD,
  eulerFromQuat,
  expandSingleSegmentBendRig,
  inferRigPhysicsMeta,
  quatFromEuler,
  quatRotateVec3,
  RAD_TO_DEG,
  solveSceneForwardKinematics,
  vec3Length,
  vec3Sub,
  type AnimationClip,
  type BoneGroupNode,
  type Vec3
} from '../index'
import {
  bakeHierarchicalClipToFlatSixBone,
  decodeGeckoLib4Animation,
  decodeGeckoLib4Geo,
  decodeJavaBlock,
  decodeJavaModdedEntity,
  encodeGeckoLib4Animation,
  encodeGeckoLib4Geo,
  encodeJavaBlock,
  encodeJavaModdedEntity,
  encodePlayerAnimator,
  JAVA_MAX_PARENT_DEPTH,
  resolveJavaTextureRef
} from './index'

describe('Java Block/Item 编解码、32 层 parent 合并与环检测', () => {
  it('合并 parent 继承、解析 #texture 变量链并保留 overrides 与 display', () => {
    const parents: Record<string, string> = {
      'minecraft:block/cube_base': JSON.stringify({
        ambientocclusion: false,
        textures: { base: 'minecraft:block/stone', particle: '#side' },
        elements: [
          {
            from: [0, 0, 0],
            to: [16, 16, 16],
            rotation: { origin: [8, 8, 8], axis: 'y', angle: 22.5, rescale: true },
            faces: {
              north: { uv: [0, 0, 16, 16], texture: '#side', cullface: 'north', tintindex: 0 }
            }
          }
        ],
        display: {
          gui: { rotation: [30, 225, 0], translation: [0, 0, 0], scale: [0.625, 0.625, 0.625] }
        }
      })
    }
    const child = JSON.stringify({
      parent: 'minecraft:block/cube_base',
      gui_light: 'front',
      textures: { side: '#base' },
      overrides: [{ predicate: { custom_model_data: 1 }, model: 'demo:item/alt_stone' }]
    })
    const decoded = decodeJavaBlock(child, { parentLookup: (id) => parents[id] })
    expect(decoded.diagnostics).toEqual([])
    expect(decoded.document.ambientOcclusion).toBe(false)
    expect(decoded.document.frontGuiLight).toBe(true)
    expect(decoded.document.overrides).toHaveLength(1)
    expect(
      resolveJavaTextureRef('#particle', {
        particle: '#side',
        side: '#base',
        base: 'minecraft:block/stone'
      })
    ).toBe('minecraft:block/stone')
    const encoded = encodeJavaBlock(decoded.document)
    expect(decodeJavaBlock(encoded.text).document.overrides?.[0]?.model).toBe('demo:item/alt_stone')
  })

  it('检测 parent 循环引用并中止递归而不栈溢出', () => {
    const ring: Record<string, string> = {
      'demo:a': JSON.stringify({ parent: 'demo:b' }),
      'demo:b': JSON.stringify({ parent: 'demo:a' })
    }
    const res = decodeJavaBlock(JSON.stringify({ parent: 'demo:a' }), {
      parentLookup: (id) => ring[id]
    })
    expect(res.diagnostics.some((d) => d.code === 'java_parent_cycle')).toBe(true)
  })

  it('支持最多 32 层 parent 链并在超过 32 层时产出告警诊断', () => {
    const chain: Record<string, string> = {}
    for (let i = 1; i <= JAVA_MAX_PARENT_DEPTH + 2; i++) {
      chain[`demo:layer_${i}`] = JSON.stringify({
        parent: i < JAVA_MAX_PARENT_DEPTH + 2 ? `demo:layer_${i + 1}` : undefined,
        textures: { [`t${i}`]: `demo:tex/${i}` }
      })
    }
    const ok32 = decodeJavaBlock(JSON.stringify({ parent: 'demo:layer_3' }), {
      parentLookup: (id) => chain[id]
    })
    expect(ok32.diagnostics.some((d) => d.code === 'java_parent_depth_exceeded')).toBe(false)

    const over32 = decodeJavaBlock(JSON.stringify({ parent: 'demo:layer_1' }), {
      parentLookup: (id) => chain[id]
    })
    expect(over32.diagnostics.some((d) => d.code === 'java_parent_depth_exceeded')).toBe(true)
  })

  it('Java Block 省略面解码为 enabled:false 且不产出幽灵面', () => {
    const javaJson = JSON.stringify({
      textures: { all: 'minecraft:block/stone' },
      elements: [
        {
          from: [0, 0, 0],
          to: [16, 16, 16],
          faces: {
            north: { uv: [0, 0, 16, 16], texture: '#all' }
          }
        }
      ]
    })
    const dec = decodeJavaBlock(javaJson)
    const cube = Object.values(dec.document.nodes).find((n) => n.kind === 'cube')
    expect(cube?.kind).toBe('cube')
    if (cube?.kind === 'cube') {
      expect(cube.faces.north.enabled).toBe(true)
      expect(cube.faces.east.enabled).toBe(false)
      expect(cube.faces.up.enabled).toBe(false)
    }
    const enc = encodeJavaBlock(dec.document)
    const parsed = JSON.parse(enc.text) as { elements: { faces: Record<string, unknown> }[] }
    expect(Object.keys(parsed.elements[0]?.faces ?? {})).toEqual(['north'])
  })

  it('Java Block 支持 texture_size UV 缩放、Relative Auto-UV、#missing、inflate 烘焙、多轴旋转与光照覆盖', () => {
    const javaJson = JSON.stringify({
      texture_size: [64, 32],
      textures: { side: 'demo:block/panel' },
      elements: [
        {
          from: [2, 4, 0],
          to: [10, 12, 8],
          rotation: { origin: [8, 8, 8], x: 15, y: -30, z: 60, rescale: true },
          light_emission: 12,
          shade_direction_override: 'down',
          faces: {
            north: { uv: [0, 0, 8, 8], texture: '#side' },
            south: { texture: '#missing' }
          }
        }
      ]
    })
    const dec = decodeJavaBlock(javaJson)
    expect(dec.document.textureWidth).toBe(64)
    expect(dec.document.textureHeight).toBe(32)
    expect(dec.document.textures[0]?.uvWidth).toBe(64)
    expect(dec.document.textures[0]?.uvHeight).toBe(32)
    const cube = Object.values(dec.document.nodes).find((n) => n.kind === 'cube')
    expect(cube?.kind).toBe('cube')
    if (cube?.kind === 'cube') {
      // [0, 0, 8, 8] * [64/16, 32/16] = [0, 0, 32, 16]
      expect(cube.faces.north.uv).toEqual([0, 0, 32, 16])
      // south 省略 uv 时计算 [0..16] Relative Auto-UV 并按 [texW/16, texH/16] 缩放为 [8, 8, 40, 24]
      expect(cube.faces.south.uv).toEqual([8, 8, 40, 24])
      expect(cube.faces.south.enabled).toBe(true)
      expect(cube.faces.south.textureId).toBeNull()
      expect(cube.rotation).toEqual([15, -30, 60])
      expect(cube.lightEmission).toBe(12)
      expect(cube.shadeDirectionOverride).toBe(1)

      const inflatedDoc = {
        ...dec.document,
        nodes: { ...dec.document.nodes, [cube.id]: { ...cube, inflate: 0.5 } }
      }
      const enc = encodeJavaBlock(inflatedDoc)
      const parsed = JSON.parse(enc.text) as {
        texture_size?: number[]
        elements: {
          from: number[]
          to: number[]
          light_emission?: number
          shade_direction_override?: string
          rotation?: { x?: number; y?: number; z?: number; rescale?: boolean }
          faces: Record<string, { uv: number[]; texture: string }>
        }[]
      }
      expect(parsed.texture_size).toEqual([64, 32])
      const el = parsed.elements[0]!
      expect(el.from).toEqual([1.5, 3.5, -0.5])
      expect(el.to).toEqual([10.5, 12.5, 8.5])
      expect(el.rotation?.x).toBe(15)
      expect(el.rotation?.y).toBe(-30)
      expect(el.rotation?.z).toBe(60)
      expect(el.rotation?.rescale).toBe(true)
      expect(el.light_emission).toBe(12)
      expect(el.shade_direction_override).toBe('down')
      expect(el.faces['north']?.uv).toEqual([0, 0, 8, 8])
      expect(el.faces['south']?.texture).toBe('#missing')
    }
  })
})

describe('Java Modded Entity / GeckoLib 4 / PlayerAnimator', () => {
  it('Java Modded Entity LayerDefinition 与 AnimationDefinition 往返一致', () => {
    const input = JSON.stringify({
      format: 'java_modded_entity',
      className: 'KnightModel',
      textureWidth: 64,
      textureHeight: 64,
      parts: [
        {
          name: 'head',
          parent: null,
          pose: { x: 0, y: 0, z: 0, rx: 0, ry: 0, rz: 0 },
          cubes: [
            {
              texOffX: 0,
              texOffY: 0,
              origin: [-4, -8, -4],
              dimensions: [8, 8, 8],
              mirror: false,
              inflate: 0
            }
          ]
        }
      ],
      animations: [
        {
          name: 'wave',
          lengthInSeconds: 1.0,
          looping: true,
          boneAnimations: [
            {
              boneName: 'head',
              target: 'rotation',
              keyframes: [{ timestamp: 0.5, target: [15, 0, 0], interpolation: 'linear' }]
            }
          ]
        }
      ]
    })
    const decoded = decodeJavaModdedEntity(input)
    expect(decoded.document.name).toBe('KnightModel')
    const encoded = encodeJavaModdedEntity(decoded.document)
    const round = decodeJavaModdedEntity(encoded.text)
    expect(round.document.animations[0]?.name).toBe('wave')
  })

  it('GeckoLib 4 geo 与 animation easing 往返一致且 PAL 导出角度转弧度正确', () => {
    const geoText = JSON.stringify({
      format_version: '1.12.0',
      'minecraft:geometry': [
        {
          description: { identifier: 'geometry.gecko_mob', texture_width: 64, texture_height: 64 },
          bones: [{ name: 'body', pivot: [0, 0, 0], cubes: [] }]
        }
      ]
    })
    const geo = decodeGeckoLib4Geo(geoText)
    expect(geo.document.formatId).toBe('geckolib4')
    expect(encodeGeckoLib4Geo(geo.document).text).toContain('geometry.gecko_mob')

    const partialGecko = decodeGeckoLib4Geo(
      JSON.stringify({
        format_version: '1.12.0',
        'minecraft:geometry': [
          {
            description: {
              identifier: 'geometry.gecko_partial',
              texture_width: 64,
              texture_height: 64
            },
            bones: [
              {
                name: 'body',
                pivot: [0, 0, 0],
                cubes: [
                  {
                    origin: [0, 0, 0],
                    size: [4, 4, 4],
                    uv: { north: { uv: [0, 0], uv_size: [4, 4] } }
                  }
                ]
              }
            ]
          }
        ]
      })
    )
    const gCube = Object.values(partialGecko.document.nodes).find((n) => n.kind === 'cube')
    expect(gCube?.kind).toBe('cube')
    if (gCube?.kind === 'cube') {
      expect(gCube.faces.north.enabled).toBe(true)
      expect(gCube.faces.south.enabled).toBe(false)
    }

    const animText = JSON.stringify({
      format_version: '1.8.0',
      animations: {
        walk: {
          loop: true,
          animation_length: 1,
          bones: {
            right_arm: {
              rotation: {
                '0.5': { vector: [-90, 0, 0], easing: 'easeInOutSine', easingArgs: [1.5] }
              }
            }
          }
        }
      }
    })
    const animDecoded = decodeGeckoLib4Animation(animText)
    expect(animDecoded.animations[0]?.tracks[0]?.keyframes[0]?.easing).toBe('easeInOutSine')
    const animEncoded = encodeGeckoLib4Animation(animDecoded.animations)
    expect(animEncoded.text).toContain('easeInOutSine')

    const clip = animDecoded.animations[0]
    expect(clip).toBeDefined()
    if (clip) {
      const pal = encodePlayerAnimator(clip)
      expect(pal.text).toContain('"rightArm"')
      expect(pal.text).toContain('"pitch": 1.570796')
    }

    const zeroEasingText = JSON.stringify({
      format_version: '1.8.0',
      animations: {
        pose: {
          animation_length: 1.0,
          bones: {
            head: {
              rotation: {
                '0.0': { vector: [0, 15, 0], easing: 'easeInSine' },
                '1.0': {
                  post: [0, 45, 0],
                  lerp_mode: 'bezier',
                  bezier_left_time: [-0.2, -0.2, -0.2],
                  bezier_left_value: [1, 2, 3]
                }
              }
            }
          }
        }
      }
    })
    const zDec = decodeGeckoLib4Animation(zeroEasingText)
    const zEnc = encodeGeckoLib4Animation(zDec.animations)
    const zParsed = JSON.parse(zEnc.text) as {
      animations: { pose: { bones: { head: { rotation: Record<string, unknown> } } } }
    }
    const rotKeys = Object.keys(zParsed.animations.pose.bones.head.rotation)
    expect(rotKeys).toContain('0.0')
    expect(rotKeys).toContain('1.0')
    const zRound = decodeGeckoLib4Animation(zEnc.text)
    expect(zRound.animations[0]?.tracks[0]?.keyframes[0]?.easing).toBe('easeInSine')
    expect(zRound.animations[0]?.tracks[0]?.keyframes[1]?.interpolation).toBe('bezier')
  })

  it('PlayerAnimator 导出默认将 forearm/shin rotation X 折合为父肢体 bend，忽略 position/scale 并支持禁用开关', () => {
    const mkKf = (id: string, time: number, pre: [number, number, number]) => ({
      id,
      time,
      interpolation: 'linear' as const,
      uniform: true,
      dataPoints: [{ pre }]
    })

    const clip: AnimationClip = {
      id: 'bend_clip',
      name: 'sword_slash',
      loop: 'once',
      override: false,
      length: 1.0,
      snapping: 20,
      effects: [],
      tracks: [
        {
          boneName: 'rightArm',
          channel: 'rotation',
          keyframes: [mkKf('ra_10', 0.5, [-30, 15, 0])]
        },
        {
          boneName: 'rightForearm',
          channel: 'rotation',
          keyframes: [mkKf('rf_10', 0.5, [90, 25, -10])]
        },
        {
          boneName: 'rightForearm',
          channel: 'position',
          keyframes: [mkKf('rf_pos', 0.5, [4, 8, 12])]
        },
        {
          boneName: 'rightForearm',
          channel: 'scale',
          keyframes: [mkKf('rf_scl', 0.5, [2, 2, 2])]
        },
        {
          boneName: 'leftForearm',
          channel: 'rotation',
          keyframes: [mkKf('lf_5', 0.25, [45, 0, 0])]
        },
        {
          boneName: 'forearm_l',
          channel: 'rotation',
          keyframes: [mkKf('fl_15', 0.75, [60, 0, 0])]
        },
        {
          boneName: 'forearm_r',
          channel: 'rotation',
          keyframes: [mkKf('fr_20', 1.0, [30, 0, 0])]
        },
        {
          boneName: 'rightShin',
          channel: 'rotation',
          keyframes: [mkKf('rs_5', 0.25, [-60, 10, 0])]
        },
        {
          boneName: 'leftShin',
          channel: 'rotation',
          keyframes: [mkKf('ls_15', 0.75, [-45, 0, 0])]
        },
        {
          boneName: 'shin_l',
          channel: 'position',
          keyframes: [mkKf('sl_pos', 0.25, [1, 2, 3])]
        },
        {
          boneName: 'shin_r',
          channel: 'rotation',
          keyframes: [mkKf('sr_20', 1.0, [-90, 0, 0])]
        }
      ]
    }

    const resDefault = encodePlayerAnimator(clip)
    const parsedDefault = JSON.parse(resDefault.text) as {
      moves: Array<Record<string, unknown> & { tick: number }>
    }

    expect(parsedDefault.moves.map((m) => m.tick)).toEqual([5, 10, 15, 20])

    // 非匹配时间戳：产出仅含 bend 的 tick，且不包含 position/scale 残留
    const t5 = parsedDefault.moves[0]!
    expect(t5['leftArm']).toEqual({ bend: Number((45 * DEG_TO_RAD).toFixed(6)) })
    expect(t5['rightLeg']).toEqual({ bend: Number((-60 * DEG_TO_RAD).toFixed(6)) })
    expect(t5['leftLeg']).toBeUndefined()
    expect(t5['rightForearm']).toBeUndefined()

    // 匹配时间戳：合并至同 tick 的 rightArm 对象中，忽略 rightForearm 的 position/scale 与 Y/Z 旋转
    const t10 = parsedDefault.moves[1]!
    expect(t10['rightArm']).toEqual({
      pitch: Number((-30 * DEG_TO_RAD).toFixed(6)),
      yaw: Number((15 * DEG_TO_RAD).toFixed(6)),
      roll: 0,
      bend: Number((90 * DEG_TO_RAD).toFixed(6))
    })
    expect(t10['rightForearm']).toBeUndefined()

    const t15 = parsedDefault.moves[2]!
    expect(t15['leftArm']).toEqual({ bend: Number((60 * DEG_TO_RAD).toFixed(6)) })
    expect(t15['leftLeg']).toEqual({ bend: Number((-45 * DEG_TO_RAD).toFixed(6)) })

    const t20 = parsedDefault.moves[3]!
    expect(t20['rightArm']).toEqual({ bend: Number((30 * DEG_TO_RAD).toFixed(6)) })
    expect(t20['rightLeg']).toEqual({ bend: Number((-90 * DEG_TO_RAD).toFixed(6)) })

    // mapForearmShinToBend: false 保留原始骨骼而不折合进 bend
    const resDisabled = encodePlayerAnimator(clip, { mapForearmShinToBend: false })
    const parsedDisabled = JSON.parse(resDisabled.text) as {
      moves: Array<Record<string, Record<string, number>> & { tick: number }>
    }
    const d10 = parsedDisabled.moves.find((m) => m.tick === 10)!
    expect(d10['rightArm']?.['bend']).toBeUndefined()
    expect(d10['rightForearm']?.['pitch']).toBeCloseTo(90 * DEG_TO_RAD, 5)
    expect(d10['rightForearm']?.['scaleX']).toBe(2)
  })

  it('PlayerAnimator 导出支持 post-only Bezier 关键帧并免疫原型链同名骨骼', () => {
    const clip: AnimationClip = {
      id: 'pal_edge',
      name: 'pal_edge',
      loop: 'once',
      override: false,
      length: 1.0,
      snapping: 20,
      effects: [],
      tracks: [
        {
          boneName: 'rightForearm',
          channel: 'rotation',
          keyframes: [
            {
              id: 'rf_post',
              time: 0.5,
              interpolation: 'bezier',
              uniform: true,
              dataPoints: [{ post: [90, 0, 0] }]
            } as unknown as AnimationClip['tracks'][number]['keyframes'][number]
          ]
        },
        {
          boneName: 'toString',
          channel: 'rotation',
          keyframes: [
            {
              id: 'ts_0',
              time: 0.5,
              interpolation: 'catmullrom',
              uniform: true,
              dataPoints: [{ pre: [15, 0, 0] }]
            }
          ]
        }
      ]
    }
    const res = encodePlayerAnimator(clip)
    const parsed = JSON.parse(res.text) as {
      moves: Array<Record<string, unknown> & { tick: number }>
    }
    const tick10 = parsed.moves.find((m) => m.tick === 10)!
    const rightArm = tick10['rightArm'] as Record<string, number> | undefined
    const toStringBone = Object.getOwnPropertyDescriptor(tick10, 'toString')?.value as
      Record<string, number> | undefined
    expect(rightArm?.['bend']).toBeCloseTo(90 * DEG_TO_RAD, 5)
    expect(toStringBone?.['pitch']).toBeCloseTo(15 * DEG_TO_RAD, 5)
  })

  it('.bend.geo.json（含双段躯干与四肢）通过 GeckoLib 4 geo 与 animation 双向往返无损', () => {
    const steve = buildProceduralPlayerRigDocument('steve')
    const meta = inferRigPhysicsMeta(steve)
    const bendGeo = buildBendGeoDocument(steve, meta, { enabled: true, splitTorso: true })

    const encodedGeo = encodeGeckoLib4Geo(bendGeo)
    expect(encodedGeo.diagnostics).toEqual([])
    const decodedGeo = decodeGeckoLib4Geo(encodedGeo.text)
    expect(decodedGeo.diagnostics).toEqual([])
    expect(decodedGeo.document.formatId).toBe('geckolib4')

    const findGroup = (name: string) =>
      Object.values(decodedGeo.document.nodes).find(
        (n): n is BoneGroupNode => n.kind === 'group' && n.name === name
      )
    const pelvis = findGroup('pelvis')!
    const waist = findGroup('waist')!
    const chest = findGroup('chest')!
    const head = findGroup('head')!
    const rightArm = findGroup('rightArm')!
    const rightForearm = findGroup('rightForearm')!
    const leftLeg = findGroup('leftLeg')!
    const leftShin = findGroup('leftShin')!
    expect(waist.parentId).toBe(pelvis.id)
    expect(chest.parentId).toBe(waist.id)
    expect(head.parentId).toBe(chest.id)
    expect(rightArm.parentId).toBe(chest.id)
    expect(rightForearm.parentId).toBe(rightArm.id)
    expect(leftLeg.parentId).toBe(pelvis.id)
    expect(leftShin.parentId).toBe(leftLeg.id)

    const geckoAnim: AnimationClip = {
      id: 'bend_combo',
      name: 'bend_combo',
      loop: 'once',
      override: false,
      length: 1.0,
      snapping: 20,
      effects: [],
      tracks: [
        {
          boneName: 'waist',
          channel: 'rotation',
          keyframes: [
            {
              id: 'w0',
              time: 0.5,
              interpolation: 'linear',
              uniform: false,
              easing: 'easeOutQuad',
              dataPoints: [{ pre: [25, -20, 10] }]
            }
          ]
        },
        {
          boneName: 'rightForearm',
          channel: 'rotation',
          keyframes: [
            {
              id: 'rf0',
              time: 0.5,
              interpolation: 'linear',
              uniform: false,
              dataPoints: [{ pre: [75, 0, 0] }]
            }
          ]
        }
      ]
    }
    const encAnim = encodeGeckoLib4Animation([geckoAnim])
    const decAnim = decodeGeckoLib4Animation(encAnim.text)
    expect(decAnim.animations[0]?.tracks).toHaveLength(2)
    expect(decAnim.animations[0]?.tracks[0]?.keyframes[0]?.easing).toBe('easeOutQuad')
    expect(decAnim.animations[0]?.tracks[1]?.keyframes[0]?.dataPoints[0]?.pre).toEqual([75, 0, 0])
  })

  it('bakeHierarchicalClipToFlatSixBone 零 6px 漂移、保留 Alex 21.5 臂枢轴、解缠欧拉角并隔离 firstPerson 手臂位移', () => {
    for (const variant of ['steve', 'alex'] as const) {
      const rig = buildProceduralPlayerRigDocument(variant)
      const expanded = expandSingleSegmentBendRig(rig, inferRigPhysicsMeta(rig), {
        enabled: true,
        splitTorso: true
      })
      const mkKf = (id: string, time: number, pre: Vec3) => ({
        id,
        time,
        interpolation: 'linear' as const,
        uniform: false,
        dataPoints: [{ pre }]
      })
      const clip: AnimationClip = {
        id: `slash_${variant}`,
        name: `slash_${variant}`,
        loop: 'once',
        override: false,
        length: 1.0,
        snapping: 20,
        effects: [],
        tracks: [
          {
            boneName: 'waist',
            channel: 'rotation',
            keyframes: [
              mkKf('w0', 0, [0, 0, 0]),
              mkKf('w1', 0.5, [20, 175, 0]),
              mkKf('w2', 1.0, [20, -175, 0])
            ]
          },
          {
            boneName: 'chest',
            channel: 'rotation',
            keyframes: [
              mkKf('c0', 0, [0, 0, 0]),
              mkKf('c1', 0.5, [15, -25, 10]),
              mkKf('c2', 1.0, [15, -25, 10])
            ]
          },
          {
            boneName: 'rightArm',
            channel: 'rotation',
            keyframes: [
              mkKf('ra0', 0, [0, 0, 0]),
              mkKf('ra1', 0.5, [-35, 30, -15]),
              mkKf('ra2', 1.0, [-35, 30, -15])
            ]
          },
          {
            boneName: 'rightForearm',
            channel: 'rotation',
            keyframes: [mkKf('rf0', 0.5, [80, 0, 0])]
          },
          {
            boneName: 'rightLeg',
            channel: 'rotation',
            keyframes: [mkKf('rl0', 0, [0, 0, 0]), mkKf('rl1', 0.5, [-25, 0, 0])]
          },
          {
            boneName: 'leftLeg',
            channel: 'rotation',
            keyframes: [mkKf('ll0', 0, [0, 0, 0]), mkKf('ll1', 0.5, [25, 0, 0])]
          },
          { boneName: 'leftShin', channel: 'rotation', keyframes: [mkKf('ls0', 0.5, [-40, 0, 0])] }
        ]
      }

      // 1. PAL 平级烘焙默认开启 firstPerson 手臂位移隔离
      const bakedPal = bakeHierarchicalClipToFlatSixBone(clip, expanded.doc, { target: 'pal' })
      expect(
        bakedPal.diagnostics.some((d) => d.code === 'pal_first_person_arm_translation_isolated')
      ).toBe(true)
      expect(
        bakedPal.clip.tracks.some((t) => t.boneName === 'rightArm' && t.channel === 'position')
      ).toBe(false)
      // t=0 未旋转时 body position 严格为 [0, 0, 0]（无 6px 原点漂移）
      const bodyPos0 = bakedPal.clip.tracks.find(
        (t) => t.boneName === 'body' && t.channel === 'position'
      )?.keyframes[0]?.dataPoints[0]?.pre
      expect(bodyPos0).toEqual([0, 0, 0])

      // 欧拉角连续解缠：t=0.5 -> t=1.0 不出现 > 180° 的 yaw 跳变
      const bodyRotKfs = bakedPal.clip.tracks.find(
        (t) => t.boneName === 'body' && t.channel === 'rotation'
      )!.keyframes
      const yawJump = Math.abs(
        Number(bodyRotKfs[2]!.dataPoints[0]!.pre[1]) - Number(bodyRotKfs[1]!.dataPoints[0]!.pre[1])
      )
      expect(yawJump).toBeLessThan(180)

      // 2. 禁用 firstPerson 隔离时保留手臂世界空间位置并触发风险告警，且与原始分层 FK 世界坐标严格吻合
      const bakedFull = bakeHierarchicalClipToFlatSixBone(clip, expanded.doc, {
        target: 'pal',
        isolateFirstPersonArms: false
      })
      expect(bakedFull.diagnostics.some((d) => d.code === 'pal_first_person_arm_offset_risk')).toBe(
        true
      )
      const armPosAt05 = bakedFull.clip.tracks.find(
        (t) => t.boneName === 'rightArm' && t.channel === 'position'
      )?.keyframes[1]?.dataPoints[0]?.pre as Vec3
      const fkAt05 = solveSceneForwardKinematics(expanded.doc, {
        poses: new Map([
          ['waist', { rotationDeg: [20, 175, 0] }],
          ['chest', { rotationDeg: [15, -25, 10] }],
          ['rightArm', { rotationDeg: [-35, 30, -15] }]
        ])
      })
      const expectedArmOrigin = expanded.doc.virtualTorsoMeta!.originalOrigins['rightArm']!
      expect(expectedArmOrigin[1]).toBe(variant === 'alex' ? 21.5 : 22)
      const fkArm = [...fkAt05.values()].find((e) => e.boneName === 'rightArm')!
      expect(
        vec3Length(vec3Sub(vec3Sub(fkArm.worldPos, expectedArmOrigin), armPosAt05))
      ).toBeLessThan(1e-3)

      // 3. bedrock_6 严格输出 6 根骨骼并产出 bend 扁平化告警
      const bakedBedrock = bakeHierarchicalClipToFlatSixBone(clip, expanded.doc, {
        target: 'bedrock_6'
      })
      expect(bakedBedrock.diagnostics.some((d) => d.code === 'bedrock_6_bend_flattened')).toBe(true)
      expect(new Set(bakedBedrock.clip.tracks.map((t) => t.boneName))).toEqual(
        new Set(['head', 'body', 'rightArm', 'leftArm', 'rightLeg', 'leftLeg'])
      )
    }
  })

  it('PAL 自动烘焙、多轴 (pitch, yaw, roll) ZYX 符号一致性、XYZ/rotationGlobal 转换与能力诊断全覆盖', () => {
    const steve = buildProceduralPlayerRigDocument('steve')
    const expanded = expandSingleSegmentBendRig(steve, inferRigPhysicsMeta(steve), {
      enabled: true,
      splitTorso: true
    })
    const mkKf = (id: string, time: number, pre: Vec3) => ({
      id,
      time,
      interpolation: 'linear' as const,
      uniform: false,
      dataPoints: [{ pre }]
    })

    // 1. 多轴分层动作自动烘焙并核验 PAL ModelPart Z->Y->X (ZYX) 四元数与基向量完全等价
    const multiAxisClip: AnimationClip = {
      id: 'pal_multi_axis',
      name: 'pal_multi_axis',
      loop: 'once',
      override: false,
      length: 1.0,
      snapping: 20,
      effects: [],
      tracks: [
        { boneName: 'waist', channel: 'rotation', keyframes: [mkKf('w0', 0.5, [25, -40, 15])] },
        { boneName: 'chest', channel: 'rotation', keyframes: [mkKf('c0', 0.5, [-10, 30, -20])] },
        {
          boneName: 'rightArm',
          channel: 'rotation',
          keyframes: [mkKf('ra0', 0.5, [-35, 50, -20])]
        },
        {
          boneName: 'rightForearm',
          channel: 'rotation',
          keyframes: [mkKf('rf0', 0.5, [75, 12, 0])]
        }
      ]
    }
    const palAuto = encodePlayerAnimator(multiAxisClip, { sourceDoc: expanded.doc })
    expect(palAuto.diagnostics.some((d) => d.code === 'pal_bend_lossy_axes')).toBe(true)
    const palJson = JSON.parse(palAuto.text) as {
      moves: Array<Record<string, Record<string, number>> & { tick: number }>
    }
    const tick10 = palJson.moves.find((m) => m.tick === 10)!
    const bodyPart = tick10['body']!
    const armPart = tick10['rightArm']!
    expect(armPart['bend']).toBeCloseTo(75 * DEG_TO_RAD, 5)

    // 对比 PAL ModelPart 内禀 Z->Y->X 旋转与引擎分层 FK 世界四元数/基向量一致性
    const fkMulti = solveSceneForwardKinematics(expanded.doc, {
      poses: new Map([
        ['waist', { rotationDeg: [25, -40, 15] }],
        ['chest', { rotationDeg: [-10, 30, -20] }],
        ['rightArm', { rotationDeg: [-35, 50, -20] }]
      ])
    })
    const chestFk = [...fkMulti.values()].find((e) => e.boneName === 'chest')!
    const armFk = [...fkMulti.values()].find((e) => e.boneName === 'rightArm')!
    const palBodyQuat = quatFromEuler(
      [
        bodyPart['pitch']! * RAD_TO_DEG,
        bodyPart['yaw']! * RAD_TO_DEG,
        bodyPart['roll']! * RAD_TO_DEG
      ],
      'ZYX'
    )
    const palArmQuat = quatFromEuler(
      [armPart['pitch']! * RAD_TO_DEG, armPart['yaw']! * RAD_TO_DEG, armPart['roll']! * RAD_TO_DEG],
      'ZYX'
    )
    for (const basis of [
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, -1]
    ] as const) {
      expect(
        vec3Length(
          vec3Sub(quatRotateVec3(palBodyQuat, basis), quatRotateVec3(chestFk.worldQuat, basis))
        )
      ).toBeLessThan(1e-4)
      expect(
        vec3Length(
          vec3Sub(quatRotateVec3(palArmQuat, basis), quatRotateVec3(armFk.worldQuat, basis))
        )
      ).toBeLessThan(1e-4)
    }

    // 2. 未提供 sourceDoc 时对分段躯干产出 pal_unbaked_split_torso 告警
    const unbaked = encodePlayerAnimator(multiAxisClip)
    expect(unbaked.diagnostics.some((d) => d.code === 'pal_unbaked_split_torso')).toBe(true)

    // 3. eulerOrder: 'XYZ' 与 rotationGlobal: true 在输出到 PAL 时均统一为 ZYX
    const xyzClip: AnimationClip = {
      id: 'xyz_global',
      name: 'xyz_global',
      loop: 'once',
      override: false,
      length: 1.0,
      snapping: 20,
      effects: [],
      tracks: [
        {
          boneName: 'rightArm',
          channel: 'rotation',
          keyframes: [mkKf('xyz0', 0.5, [40, -35, 25])]
        }
      ]
    }
    const xyzPal = JSON.parse(encodePlayerAnimator(xyzClip, { eulerOrder: 'XYZ' }).text) as {
      moves: Array<{ rightArm: { pitch: number; yaw: number; roll: number } }>
    }
    const xyzOut = xyzPal.moves[0]!.rightArm
    const qFromXyz = quatFromEuler([40, -35, 25], 'XYZ')
    const expectedZyx = eulerFromQuat(qFromXyz, 'ZYX')
    expect(xyzOut.pitch).toBeCloseTo(expectedZyx[0] * DEG_TO_RAD, 5)
    expect(xyzOut.yaw).toBeCloseTo(expectedZyx[1] * DEG_TO_RAD, 5)
    expect(xyzOut.roll).toBeCloseTo(expectedZyx[2] * DEG_TO_RAD, 5)

    // rotationGlobal 在有父骨骼旋转时转换为局部 ZYX
    const globalClip: AnimationClip = {
      id: 'global_arm',
      name: 'global_arm',
      loop: 'once',
      override: false,
      length: 1.0,
      snapping: 20,
      effects: [],
      tracks: [
        { boneName: 'chest', channel: 'rotation', keyframes: [mkKf('c', 0.5, [0, 30, 0])] },
        {
          boneName: 'rightArm',
          channel: 'rotation',
          rotationGlobal: true,
          keyframes: [mkKf('ra', 0.5, [0, 30, 0])]
        }
      ]
    }
    const globalPal = encodePlayerAnimator(globalClip, {
      sourceDoc: expanded.doc,
      bakeHierarchyToFlat: false
    })
    const globalArm = (
      JSON.parse(globalPal.text) as {
        moves: Array<{ rightArm: { pitch: number; yaw: number; roll: number } }>
      }
    ).moves[0]!.rightArm
    // chest 绕 Y 转 30° 且 rightArm 全局也朝 Y 30°，则 rightArm 局部应接近 0
    expect(Math.abs(globalArm.yaw)).toBeLessThan(1e-4)
  })

  it('GeckoLib 4 对非零 face.rotation 与 displaySlots 发射警告，平级烘焙对分段躯干弯曲发射阶梯差异警告', () => {
    const steve = buildProceduralPlayerRigDocument('steve')
    const bodyCube = steve.nodes['cube:body']!
    if (bodyCube.kind === 'cube') {
      const warnDoc = {
        ...steve,
        displaySlots: {
          gui: {
            rotation: [0, 0, 0] as const,
            translation: [0, 0, 0] as const,
            scale: [1, 1, 1] as const
          }
        },
        nodes: {
          ...steve.nodes,
          'cube:body': {
            ...bodyCube,
            boxUv: false,
            faces: {
              ...bodyCube.faces,
              north: { ...bodyCube.faces.north, enabled: true, rotation: 90 as const }
            }
          }
        }
      }
      const geckoRes = encodeGeckoLib4Geo(warnDoc)
      expect(geckoRes.diagnostics.some((d) => d.code === 'geckolib_uv_rotation_unsupported')).toBe(
        true
      )
      expect(geckoRes.diagnostics.some((d) => d.code === 'geckolib_display_slots_not_in_geo')).toBe(
        true
      )
    }

    // 三段虚拟躯干包含弯腰动作时，pal 与 bedrock_6 平级烘焙均发射 flat_bake_torso_step_diff 非阻断警告
    const expanded3 = expandSingleSegmentBendRig(steve, inferRigPhysicsMeta(steve), {
      enabled: true,
      splitTorso: true,
      torsoSplitMode: 'three_seg'
    })
    const bendClip: AnimationClip = {
      id: 'torso_step_diff',
      name: 'torso_step_diff',
      loop: 'once',
      override: false,
      length: 1,
      snapping: 20,
      effects: [],
      tracks: [
        {
          boneName: 'waist',
          channel: 'rotation',
          keyframes: [
            {
              id: 'w0',
              time: 0.5,
              interpolation: 'linear',
              uniform: false,
              dataPoints: [{ pre: [15, 0, 0] }]
            }
          ]
        },
        {
          boneName: 'chest',
          channel: 'rotation',
          keyframes: [
            {
              id: 'c0',
              time: 0.5,
              interpolation: 'linear',
              uniform: false,
              dataPoints: [{ pre: [15, 0, 0] }]
            }
          ]
        }
      ]
    }
    const palBaked = bakeHierarchicalClipToFlatSixBone(bendClip, expanded3.doc, { target: 'pal' })
    expect(palBaked.diagnostics.some((d) => d.code === 'flat_bake_torso_step_diff')).toBe(true)
    const bedrockBaked = bakeHierarchicalClipToFlatSixBone(bendClip, expanded3.doc, {
      target: 'bedrock_6'
    })
    expect(bedrockBaked.diagnostics.some((d) => d.code === 'flat_bake_torso_step_diff')).toBe(true)
  })

  it('Java Block 64x32 贴图省略 UV 双向往返无缩放漂移', () => {
    const raw = JSON.stringify({
      texture_size: [64, 32],
      textures: { all: 'demo:block/all' },
      elements: [{ from: [2, 4, 2], to: [10, 12, 6], faces: { south: { texture: '#all' } } }]
    })
    const dec = decodeJavaBlock(raw)
    const enc = encodeJavaBlock(dec.document)
    const round = decodeJavaBlock(enc.text)
    const cubeA = Object.values(dec.document.nodes).find((n) => n.kind === 'cube')
    const cubeB = Object.values(round.document.nodes).find((n) => n.kind === 'cube')
    expect(cubeA?.kind).toBe('cube')
    expect(cubeB?.kind).toBe('cube')
    if (cubeA?.kind === 'cube' && cubeB?.kind === 'cube') {
      expect(cubeA.faces.south.uv).toEqual([8, 8, 40, 24])
      expect(cubeB.faces.south.uv).toEqual([8, 8, 40, 24])
    }
  })

  it('PlayerAnimator 保留零缩放、正确处理 XYZ 全局旋转且默认隔离未烘焙手臂位移', () => {
    const clip: AnimationClip = {
      id: 'pal_zero_scale',
      name: 'pal_zero_scale',
      loop: 'once',
      override: false,
      length: 1,
      snapping: 20,
      effects: [],
      tracks: [
        {
          boneName: 'head',
          channel: 'scale',
          keyframes: [
            {
              id: 's0',
              time: 0.5,
              interpolation: 'linear',
              uniform: false,
              dataPoints: [{ pre: [0, 0, 2] }]
            }
          ]
        },
        {
          boneName: 'body',
          channel: 'rotation',
          rotationGlobal: true,
          keyframes: [
            {
              id: 'r0',
              time: 0.5,
              interpolation: 'linear',
              uniform: false,
              dataPoints: [{ pre: [20, 35, -15] }]
            }
          ]
        },
        {
          boneName: 'rightArm',
          channel: 'position',
          keyframes: [
            {
              id: 'p0',
              time: 0.5,
              interpolation: 'linear',
              uniform: false,
              dataPoints: [{ pre: [0, 4, 0] }]
            }
          ]
        }
      ]
    }
    const res = encodePlayerAnimator(clip, { eulerOrder: 'XYZ', tickRate: 20 })
    const parsed = JSON.parse(res.text) as {
      moves: Array<{
        head?: { scaleX?: number; scaleY?: number; scaleZ?: number }
        body?: { pitch?: number; yaw?: number; roll?: number }
        rightArm?: { y?: number }
      }>
    }
    const move = parsed.moves[0]!
    expect(move.head?.scaleX).toBe(0)
    expect(move.head?.scaleY).toBe(0)
    expect(move.head?.scaleZ).toBe(2)
    expect(move.rightArm?.y).toBeUndefined()
    const expectedZyx = eulerFromQuat(quatFromEuler([20, 35, -15], 'XYZ'), 'ZYX')
    expect(move.body?.pitch).toBeCloseTo(expectedZyx[0] * DEG_TO_RAD, 5)
    expect(move.body?.yaw).toBeCloseTo(expectedZyx[1] * DEG_TO_RAD, 5)
    expect(move.body?.roll).toBeCloseTo(expectedZyx[2] * DEG_TO_RAD, 5)
  })

  it('Java Modded Entity 嵌套父子零件按父节点相对坐标往返且无循环崩溃', () => {
    const input = JSON.stringify({
      format: 'java_modded_entity',
      className: 'NestedModel',
      textureWidth: 64,
      textureHeight: 64,
      parts: [
        {
          name: 'arm',
          parent: 'torso',
          pose: { x: 5, y: 2, z: 0, rx: 0, ry: 0, rz: 0 },
          cubes: []
        },
        {
          name: 'torso',
          parent: null,
          pose: { x: 0, y: 0, z: 0, rx: 0, ry: 0, rz: 0 },
          cubes: []
        }
      ],
      animations: []
    })
    const dec = decodeJavaModdedEntity(input)
    const torso = dec.document.nodes['part:torso'] as BoneGroupNode
    const arm = dec.document.nodes['part:arm'] as BoneGroupNode
    expect(torso.origin).toEqual([0, 24, 0])
    expect(arm.origin).toEqual([5, 22, 0])
    const enc = JSON.parse(encodeJavaModdedEntity(dec.document).text) as {
      parts: { name: string; parent: string | null; pose: { x: number; y: number; z: number } }[]
    }
    const armOut = enc.parts.find((p) => p.name === 'arm')
    expect(armOut?.parent).toBe('torso')
    expect(armOut?.pose.x).toBe(5)
    expect(armOut?.pose.y).toBe(2)
    expect(armOut?.pose.z).toBe(0)
  })

  it('无 virtualTorsoMeta 的手动分段躯干平级烘焙回退至标准 [0, 24, 0] body 枢轴', () => {
    const steve = buildProceduralPlayerRigDocument('steve')
    const expanded = expandSingleSegmentBendRig(steve, inferRigPhysicsMeta(steve), {
      enabled: true,
      splitTorso: true
    })
    const { virtualTorsoMeta: _omit, ...manualSplitDoc } = expanded.doc
    const clip: AnimationClip = {
      id: 'manual_torso',
      name: 'manual_torso',
      loop: 'once',
      override: false,
      length: 0.5,
      snapping: 20,
      effects: [],
      tracks: [
        {
          boneName: 'chest',
          channel: 'rotation',
          keyframes: [
            {
              id: 'c0',
              time: 0,
              interpolation: 'linear',
              uniform: false,
              dataPoints: [{ pre: [0, 0, 0] }]
            }
          ]
        }
      ]
    }
    const baked = bakeHierarchicalClipToFlatSixBone(clip, manualSplitDoc, { target: 'bedrock_6' })
    const bodyPos = baked.clip.tracks.find((t) => t.boneName === 'body' && t.channel === 'position')
    expect(bodyPos).toBeUndefined()
  })
})
