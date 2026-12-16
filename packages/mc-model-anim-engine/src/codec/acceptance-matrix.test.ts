/** 核心编解码矩阵与 Molang 引擎黑盒验收测试（纯 TS 夹具，零 Node/DOM 依赖）。 */
import { describe, expect, it, vi } from 'vitest'
import {
  decodeBbmodel,
  decodeBedrockAnimation,
  decodeBedrockControllers,
  decodeBedrockEntity,
  decodeBedrockGeo,
  decodeGeckoLib4Animation,
  decodeGeckoLib4Geo,
  decodeJavaBlock,
  decodeJavaModdedEntity,
  encodeBbmodel,
  encodeBedrockAnimation,
  encodeBedrockControllers,
  encodeBedrockEntity,
  encodeBedrockGeo,
  encodeGeckoLib4Animation,
  encodeGeckoLib4Geo,
  encodeJavaBlock,
  encodeJavaModdedEntity,
  encodePlayerAnimator,
  evaluateMolang,
  evaluateMolangNumber,
  extractMolangVariables,
  FORMAT_PROFILES,
  invertMolang,
  JAVA_MAX_PARENT_DEPTH,
  MAX_AST_DEPTH,
  MAX_LOOP_ITERATIONS,
  MAX_STATEMENTS,
  MolangError,
  parseMolang,
  resolveJavaTextureRef,
  resolveMinimalBedrockGeoVersion,
  type BoneGroupNode,
  type CubeNode,
  type LocatorNode,
  type SceneDocument,
  type TextureMeshNode
} from '../index'

const findCubeByName = (doc: SceneDocument, name: string): CubeNode | undefined =>
  Object.values(doc.nodes).find((n): n is CubeNode => n.kind === 'cube' && n.name === name)

describe('Acceptance: Bedrock .geo.json 跨版本编解码、坐标/UV 互逆与 JSONC Span 保留', () => {
  it('1.8.0 旧版 geometry.<name> 往返无语义漂移且保留最低兼容版本', () => {
    const legacyGeo = `{
      // 旧版基岩模型夹具
      "format_version": "1.8.0",
      "geometry.sentinel_totem": {
        "texturewidth": 32,
        "textureheight": 32,
        "visible_bounds_width": 1.5,
        "visible_bounds_height": 2.0,
        "visible_bounds_offset": [0, 1.0, 0],
        "bones": [
          {
            "name": "pedestal",
            "pivot": [3, 4, -2],
            "rotation": [10, -20, 5],
            "cubes": [
              { "origin": [-4, 0, -2], "size": [6, 8, 4], "uv": [0, 0], "inflate": 0.25 }
            ]
          }
        ]
      }
    }`

    const decoded = decodeBedrockGeo(legacyGeo)
    expect(decoded.diagnostics).toEqual([])
    expect(decoded.document.formatId).toBe('bedrock_old')
    expect(decoded.document.textureWidth).toBe(32)
    expect(decoded.document.textureHeight).toBe(32)

    const bone = decoded.document.nodes['bone:pedestal'] as BoneGroupNode
    expect(bone.origin).toEqual([-3, 4, -2])
    expect(bone.rotation).toEqual([-10, 20, 5])

    const cube = decoded.document.nodes[bone.children[0] ?? ''] as CubeNode
    expect(cube.from).toEqual([-2, 0, -2])
    expect(cube.to).toEqual([4, 8, 2])
    expect(cube.inflate).toBe(0.25)

    expect(resolveMinimalBedrockGeoVersion(decoded.document)).toBe('1.8.0')
    const encoded = encodeBedrockGeo(decoded.document, { preserveJsonc: false })
    expect(encoded.text).toContain('"format_version": "1.8.0"')
    expect(encoded.text).toContain('"geometry.sentinel_totem"')

    const round = decodeBedrockGeo(encoded.text)
    const roundBone = round.document.nodes['bone:pedestal'] as BoneGroupNode
    const roundCube = round.document.nodes[roundBone.children[0] ?? ''] as CubeNode
    expect(roundBone.origin).toEqual(bone.origin)
    expect(roundBone.rotation).toEqual(bone.rotation)
    expect(roundCube.from).toEqual(cube.from)
    expect(roundCube.to).toEqual(cube.to)
  })

  it('1.12.0 标准格式支持骨骼层级、Box/Per-Face UV 与 UP/DOWN 翻转互逆', () => {
    const stdGeo = JSON.stringify({
      format_version: '1.12.0',
      'minecraft:geometry': [
        {
          description: {
            identifier: 'geometry.guardian_drone',
            texture_width: 128,
            texture_height: 64,
            visible_bounds_width: 2,
            visible_bounds_height: 2.5,
            visible_bounds_offset: [0, 1.25, 0]
          },
          bones: [
            {
              name: 'chassis',
              pivot: [2, 10, 0],
              rotation: [0, 15, -10],
              cubes: [
                {
                  origin: [-4, 6, -4],
                  size: [8, 8, 8],
                  uv: {
                    north: { uv: [8, 8], uv_size: [8, 8] },
                    up: { uv: [16, 8], uv_size: [-8, -8] },
                    down: { uv: [24, 0], uv_size: [-8, 8] }
                  }
                }
              ]
            },
            {
              name: 'turret',
              parent: 'chassis',
              pivot: [0, 16, 0],
              cubes: [{ origin: [-2, 16, -6], size: [4, 4, 8], uv: [32, 0], mirror: true }]
            }
          ]
        }
      ]
    })

    const decoded = decodeBedrockGeo(stdGeo)
    expect(decoded.diagnostics).toEqual([])
    expect(decoded.document.formatId).toBe('bedrock_entity')
    expect(decoded.document.textureWidth).toBe(128)
    expect(decoded.document.textureHeight).toBe(64)

    const chassis = decoded.document.nodes['bone:chassis'] as BoneGroupNode
    const turret = decoded.document.nodes['bone:turret'] as BoneGroupNode
    expect(turret.parentId).toBe('bone:chassis')
    expect(chassis.origin).toEqual([-2, 10, 0])
    expect(chassis.rotation).toEqual([0, -15, -10])

    const mainCube = decoded.document.nodes[chassis.children[0] ?? ''] as CubeNode
    expect(mainCube.from).toEqual([-4, 6, -4])
    expect(mainCube.to).toEqual([4, 14, 4])
    expect(mainCube.faces.north.uv).toEqual([8, 8, 16, 16])
    expect(mainCube.faces.up.uv).toEqual([8, 0, 16, 8])
    expect(mainCube.faces.down.uv).toEqual([16, 8, 24, 0])

    const encoded = encodeBedrockGeo(decoded.document, { preserveJsonc: false })
    const reParsed = JSON.parse(encoded.text) as {
      'minecraft:geometry': {
        bones: {
          name: string
          pivot: number[]
          rotation?: number[]
          cubes: {
            origin: number[]
            size: number[]
            uv: Record<string, { uv: number[]; uv_size: number[] }>
          }[]
        }[]
      }[]
    }
    const reChassis = reParsed['minecraft:geometry'][0]!.bones[0]!
    expect(reChassis.pivot).toEqual([2, 10, 0])
    expect(reChassis.rotation).toEqual([0, 15, -10])
    expect(reChassis.cubes[0]!.uv['up']).toEqual({ uv: [16, 8], uv_size: [-8, -8] })
    expect(reChassis.cubes[0]!.uv['down']).toEqual({ uv: [24, 0], uv_size: [-8, 8] })
  })

  it('1.21.110 完整保留 item_display_transforms、EMISSIVE/layered 材质、TextureMesh 与 Locator，且 JSONC 编辑保留注释与键序', () => {
    const geo121Jsonc = `{
      // 顶层说明注释
      "format_version": "1.21.110",
      "minecraft:geometry": [
        {
          /* 自定义键序：visible_bounds_offset 在前 */
          "description": {
            "visible_bounds_offset": [0, 1, 0],
            "identifier": "geometry.arcane_relic",
            "texture_width": 64,
            "texture_height": 64,
            "visible_bounds_width": 2,
            "visible_bounds_height": 2
          },
          "item_display_transforms": {
            "thirdperson_righthand": {
              "rotation": [15, -30, 5],
              "translation": [0, 2.5, -1],
              "scale": [0.85, 0.85, 0.85]
            },
            "gui": {
              "rotation": [30, 225, 0],
              "translation": [0, 0, 0],
              "scale": [0.75, 0.75, 0.75],
              "fit_to_frame": true
            },
            "on_shelf": {
              "rotation": [0, 180, 0],
              "translation": [0, 1, 0],
              "scale": [1, 1, 1]
            }
          },
          "bones": [
            {
              "name": "core",
              "pivot": [4, 8, -2],
              "rotation": [12, -24, 36],
              "binding": "q.item_slot_to_bone_name(c.item_slot)",
              "cubes": [
                {
                  "origin": [-2, 4, -2],
                  "size": [4, 8, 4],
                  "pivot": [0, 8, 0],
                  "rotation": [5, 10, -15],
                  "uv": {
                    "north": { "uv": [0, 0], "uv_size": [4, 8], "material_instance": "EMISSIVE" },
                    "south": { "uv": [4, 0], "uv_size": [4, 8], "material_instance": "layered" },
                    "up": { "uv": [8, 8], "uv_size": [-4, -4], "uv_rotation": 90 }
                  }
                }
              ],
              "locators": {
                "muzzle": [2, 10, -4],
                "spark": { "offset": [-3, 12, 1], "rotation": [15, -30, 0], "ignore_inherited_scale": true }
              },
              "texture_meshes": [
                {
                  "texture": "textures/entity/relic_runes",
                  "position": [3, 2, -1],
                  "rotation": [10, 20, 30],
                  "local_pivot": [8, 8, 2],
                  "scale": [1.5, 1.5, 1]
                }
              ]
            },
            {
              // 未改动骨骼注释必须原样保留
              "name": "halo_ring",
              "pivot": [0, 14, 0],
              "cubes": [{ "origin": [-3, 13, -3], "size": [6, 2, 6], "uv": [16, 16] }]
            }
          ]
        }
      ]
    }`

    const decoded = decodeBedrockGeo(geo121Jsonc)
    expect(decoded.diagnostics).toEqual([])
    expect(resolveMinimalBedrockGeoVersion(decoded.document)).toBe('1.21.110')
    expect(decoded.document.displaySlots.thirdperson_righthand?.rotation).toEqual([15, -30, 5])
    expect(decoded.document.displaySlots.gui?.fitToFrame).toBe(true)
    expect(decoded.document.displaySlots.on_shelf?.rotation).toEqual([0, 180, 0])

    const coreBone = decoded.document.nodes['bone:core'] as BoneGroupNode
    const coreCube = decoded.document.nodes[coreBone.children[0] ?? ''] as CubeNode
    expect(coreCube.faces.north.materialInstance).toBe('EMISSIVE')
    expect(coreCube.faces.south.materialInstance).toBe('layered')
    expect(coreCube.faces.up.rotation).toBe(90)

    const sparkLoc = Object.values(decoded.document.nodes).find(
      (n): n is LocatorNode => n.kind === 'locator' && n.name === 'spark'
    )
    expect(sparkLoc?.position).toEqual([3, 12, 1])
    expect(sparkLoc?.rotation).toEqual([-15, 30, 0])
    expect(sparkLoc?.ignoreInheritedScale).toBe(true)

    const texMesh = Object.values(decoded.document.nodes).find(
      (n): n is TextureMeshNode => n.kind === 'texture_mesh'
    )
    expect(texMesh?.position).toEqual([-3, 6, -1])
    expect(texMesh?.rotation).toEqual([-10, -20, 30])
    expect(texMesh?.localPivot).toEqual([8, 8, -2])

    // 仅编辑 core 骨骼的 cube 尺寸，验证顶层/块注释、键序及 halo_ring 注释完好保留
    const editedDoc: SceneDocument = {
      ...decoded.document,
      nodes: {
        ...decoded.document.nodes,
        [coreCube.id]: {
          ...coreCube,
          to: [coreCube.to[0] + 2, coreCube.to[1], coreCube.to[2]]
        }
      }
    }
    const patched = encodeBedrockGeo(editedDoc)
    expect(patched.text).toContain('// 顶层说明注释')
    expect(patched.text).toContain('/* 自定义键序：visible_bounds_offset 在前 */')
    expect(patched.text).toContain('// 未改动骨骼注释必须原样保留')
    expect(patched.text.indexOf('"visible_bounds_offset"')).toBeLessThan(
      patched.text.indexOf('"identifier"')
    )

    const redecoded = decodeBedrockGeo(patched.text)
    const reCoreCube = redecoded.document.nodes[coreCube.id] as CubeNode
    expect(reCoreCube.to[0]).toBe(coreCube.to[0] + 2)
    expect(reCoreCube.faces.north.materialInstance).toBe('EMISSIVE')
    expect(reCoreCube.faces.south.materialInstance).toBe('layered')
    expect(redecoded.document.displaySlots.on_shelf?.rotation).toEqual([0, 180, 0])
    expect(FORMAT_PROFILES.bedrock_entity.textureMeshes).toBe(true)
    expect(FORMAT_PROFILES.bedrock_entity.locators).toBe(true)
    expect(FORMAT_PROFILES.generic_mesh.boundingBoxes).toBe(true)
  })
})

describe('Acceptance: Bedrock .animation.json / controllers / entity / attachables / .bbmodel 往返', () => {
  it('.animation.json 保留 JSONC 注释、step 关键帧、Molang 正反转换及音画时间轴特效', () => {
    const animJsonc = `{
      // 武器挥砍动作定义
      "format_version": "1.8.0",
      "animations": {
        "animation.relic.slash": {
          "loop": "hold_on_last_frame",
          "override_previous_animation": true,
          "animation_length": 1.25,
          "anim_time_update": "q.anim_time * 1.2",
          "blend_weight": "v.blend_alpha",
          "bones": {
            "arm_r": {
              "rotation": {
                "0.0": [0, 0, 0],
                "0.25": { "pre": [0, 0, 0], "post": [-60, 30, 10] },
                "0.75": {
                  "vector": ["t.a = q.anim_time * 90; return t.a + 10;", "math.sin(q.anim_time * 180) * 20", 0],
                  "lerp_mode": "catmullrom"
                }
              },
              "position": {
                "0.0": ["v.offset_x", 2, -1],
                "0.5": [4, 6, 0]
              },
              "scale": {
                "0.0": 1,
                "0.5": [1.2, 0.9, 1.2]
              }
            },
            // 未修改骨骼的注释
            "cloak": {
              "rotation": { "0.0": [5, 0, 0] }
            }
          },
          "sound_effects": {
            "0.25": { "effect": "relic.swing", "locator": "muzzle" }
          },
          "particle_effects": {
            "0.3": { "effect": "relic:spark", "locator": "spark", "pre_effect_script": "v.emit = 1;" }
          },
          "timeline": {
            "0.5": "v.hit_window = 1;"
          }
        },
        "animation.relic.idle": {
          "loop": true,
          "animation_length": 2.0,
          "bones": {
            "core": { "position": [0, "math.sin(q.anim_time * 180)", 0] }
          }
        }
      }
    }`

    const decoded = decodeBedrockAnimation(animJsonc)
    expect(decoded.diagnostics).toEqual([])
    expect(decoded.animations).toHaveLength(2)

    const slash = decoded.animations[0]!
    expect(slash.loop).toBe('hold_on_last_frame')
    expect(slash.override).toBe(true)
    expect(slash.animTimeUpdate).toBe('q.anim_time * 1.2')
    expect(slash.blendWeight).toBe('v.blend_alpha')

    const rotTrack = slash.tracks.find((t) => t.boneName === 'arm_r' && t.channel === 'rotation')!
    expect(rotTrack.keyframes[0]!.interpolation).toBe('step')
    expect(rotTrack.keyframes[1]!.dataPoints[0]!.pre).toEqual([60, -30, 10])
    expect(rotTrack.keyframes[2]!.interpolation).toBe('catmullrom')
    expect(rotTrack.keyframes[2]!.dataPoints[0]!.pre[0]).toBe(
      't.a = q.anim_time * 90; return -(t.a + 10);'
    )
    expect(rotTrack.keyframes[2]!.dataPoints[0]!.pre[1]).toBe('-(math.sin(q.anim_time * 180) * 20)')

    const posTrack = slash.tracks.find((t) => t.boneName === 'arm_r' && t.channel === 'position')!
    expect(posTrack.keyframes[0]!.dataPoints[0]!.pre).toEqual(['-v.offset_x', 2, -1])
    expect(posTrack.keyframes[1]!.dataPoints[0]!.pre).toEqual([-4, 6, 0])

    expect(slash.effects).toHaveLength(3)

    // 修改 arm_r 的 scale 关键帧后 Span 写回，验证注释与 untouched 动画完好保留
    const editedClip = {
      ...slash,
      tracks: slash.tracks.map((tr) =>
        tr.boneName === 'arm_r' && tr.channel === 'scale'
          ? {
              ...tr,
              keyframes: tr.keyframes.map((kf, idx) =>
                idx === 1 ? { ...kf, dataPoints: [{ pre: [1.5, 1.0, 1.5] as const }] } : kf
              )
            }
          : tr
      )
    }
    const encoded = encodeBedrockAnimation([editedClip, decoded.animations[1]!], {
      rawText: animJsonc
    })
    expect(encoded.text).toContain('// 武器挥砍动作定义')
    expect(encoded.text).toContain('// 未修改骨骼的注释')
    expect(encoded.text).toContain('"animation.relic.idle"')

    const redecoded = decodeBedrockAnimation(encoded.text)
    const reSlash = redecoded.animations[0]!
    const reRot = reSlash.tracks.find((t) => t.boneName === 'arm_r' && t.channel === 'rotation')!
    expect(reRot.keyframes[0]!.interpolation).toBe('step')
    expect(reRot.keyframes[2]!.interpolation).toBe('catmullrom')
    const reCatVal =
      reRot.keyframes[2]!.dataPoints[0]!.post ?? reRot.keyframes[2]!.dataPoints[0]!.pre
    expect(reCatVal[0]).toBe('t.a = q.anim_time * 90; return -(t.a + 10);')
    const reScale = reSlash.tracks.find((t) => t.boneName === 'arm_r' && t.channel === 'scale')!
    expect(reScale.keyframes[1]!.dataPoints[0]!.pre).toEqual([1.5, 1, 1.5])
  })

  it('animation_controllers、.entity.json、attachables/*.json 与 .bbmodel 双向往返无损', () => {
    const ctrlJson = JSON.stringify({
      format_version: '1.10.0',
      animation_controllers: {
        'controller.animation.relic': {
          initial_state: 'idle',
          states: {
            idle: {
              animations: ['idle_anim', { glow: 'v.charged > 0' }],
              transitions: [{ attack: 'q.is_using_item' }],
              blend_transition: 0.2,
              on_entry: ['v.state = 0;']
            },
            attack: {
              animations: ['slash_anim'],
              transitions: [{ idle: 'q.any_animation_finished' }],
              blend_via_shortest_path: true,
              on_exit: ['v.state = 1;'],
              variables: {
                power: { input: 'q.anim_time', remap_curve: { '0.0': 0, '1.0': 2.5 } }
              }
            }
          }
        }
      }
    })
    const ctrlDecoded = decodeBedrockControllers(ctrlJson)
    expect(ctrlDecoded.diagnostics).toEqual([])
    const ctrlEncoded = encodeBedrockControllers(ctrlDecoded.controllers)
    const ctrlRound = decodeBedrockControllers(ctrlEncoded.text)
    expect(ctrlRound.controllers[0]?.initialState).toBe('idle')
    expect(ctrlRound.controllers[0]?.states['attack']?.blendViaShortestPath).toBe(true)
    expect(ctrlRound.controllers[0]?.states['attack']?.variables?.['power']?.remapCurve).toEqual({
      '0.0': 0,
      '1.0': 2.5
    })

    const entityJson = JSON.stringify({
      format_version: '1.10.0',
      'minecraft:client_entity': {
        description: {
          identifier: 'demo:arcane_guardian',
          materials: { default: 'entity_alphatest', emissive: 'entity_emissive' },
          textures: { default: 'textures/entity/guardian' },
          geometry: { default: 'geometry.arcane_relic' },
          animations: { slash: 'animation.relic.slash', ctrl: 'controller.animation.relic' },
          scripts: { animate: ['ctrl'] },
          render_controllers: ['controller.render.default'],
          spawn_egg: { base_color: '#1f2937', overlay_color: '#38bdf8' }
        }
      }
    })
    const entDec = decodeBedrockEntity(entityJson)
    expect(entDec.resource?.kind).toBe('entity')
    const entRound = decodeBedrockEntity(encodeBedrockEntity(entDec.resource!).text)
    expect(entRound.resource).toEqual(entDec.resource)

    const attachableJson = JSON.stringify({
      format_version: '1.10.0',
      'minecraft:attachable': {
        description: {
          identifier: 'demo:relic_blade',
          materials: { default: 'entity_alphatest' },
          textures: { default: 'textures/items/relic_blade' },
          geometry: { default: 'geometry.relic_blade' },
          animations: { hold: 'animation.relic.hold' },
          scripts: { animate: [{ hold: 'c.is_first_person' }] },
          render_controllers: ['controller.render.item_default']
        }
      }
    })
    const attDec = decodeBedrockEntity(attachableJson)
    expect(attDec.resource?.kind).toBe('attachable')
    const attRound = decodeBedrockEntity(encodeBedrockEntity(attDec.resource!).text)
    expect(attRound.resource).toEqual(attDec.resource)

    const bbInput = JSON.stringify({
      meta: { format_version: '4.10', model_format: 'bedrock', box_uv: false },
      name: 'relic_project',
      model_identifier: 'geometry.relic_project',
      resolution: { width: 64, height: 64 },
      elements: [
        {
          uuid: 'el-cube',
          type: 'cube',
          name: 'blade',
          from: [-1, 0, -1],
          to: [1, 12, 1],
          origin: [0, 0, 0],
          rotation: [0, 0, 0],
          faces: { north: { uv: [0, 0, 2, 12], texture: 0 } }
        },
        {
          uuid: 'el-mesh',
          type: 'mesh',
          name: 'guard_mesh',
          origin: [0, 2, 0],
          vertices: { v0: [-2, 0, 0], v1: [2, 0, 0], v2: [0, 3, 0] },
          faces: {
            f0: {
              vertices: ['v0', 'v1', 'v2'],
              uv: { v0: [0, 0], v1: [4, 0], v2: [2, 3] },
              texture: 0
            }
          }
        },
        { uuid: 'el-loc', type: 'locator', name: 'tip', position: [0, 12, 0] },
        {
          uuid: 'el-null',
          type: 'null_object',
          name: 'ik_goal',
          position: [2, 6, 0],
          ik_target: 'el-loc'
        },
        {
          uuid: 'el-tm',
          type: 'texture_mesh',
          name: 'rune_card',
          texture: '0',
          position: [0, 4, 0],
          local_pivot: [8, 8, 0]
        },
        {
          uuid: 'el-bbox',
          type: 'bounding_box',
          name: 'hitbox',
          from: [-6, 0, -6],
          to: [6, 18, 6],
          color: 2
        }
      ],
      outliner: [
        {
          uuid: 'grp-root',
          name: 'root',
          origin: [0, 0, 0],
          children: ['el-cube', 'el-mesh', 'el-loc', 'el-null', 'el-tm', 'el-bbox']
        }
      ],
      textures: [
        {
          uuid: '0',
          name: 'relic.png',
          relative_path: 'textures/entity/relic.png',
          width: 64,
          height: 64
        }
      ],
      animations: [
        {
          uuid: 'anim-1',
          name: 'swing',
          loop: 'once',
          length: 0.6,
          animators: {
            'grp-root': {
              name: 'root',
              keyframes: [
                {
                  uuid: 'k1',
                  channel: 'rotation',
                  time: 0.3,
                  interpolation: 'linear',
                  data_points: [{ x: -45, y: 0, z: 0 }]
                }
              ]
            }
          }
        }
      ],
      animation_controllers: [
        {
          uuid: 'ctrl-1',
          name: 'controller.animation.bb',
          initial_state: 'default',
          states: { default: { animations: ['swing'], transitions: [] } }
        }
      ],
      display: {
        gui: { rotation: [30, 225, 0], translation: [0, 0, 0], scale: [0.625, 0.625, 0.625] }
      }
    })
    const bbDec = decodeBbmodel(bbInput)
    expect(bbDec.diagnostics).toEqual([])
    expect(bbDec.document.nodes['el-bbox']?.kind).toBe('bounding_box')
    expect(bbDec.document.nodes['el-mesh']?.kind).toBe('mesh')
    expect(bbDec.document.nodes['el-null']?.kind).toBe('null_object')
    expect(bbDec.document.nodes['el-tm']?.kind).toBe('texture_mesh')

    const bbRound = decodeBbmodel(encodeBbmodel(bbDec.document).text)
    expect(Object.keys(bbRound.document.nodes)).toHaveLength(
      Object.keys(bbDec.document.nodes).length
    )
    expect(bbRound.document.animations[0]?.name).toBe('swing')
    expect(bbRound.document.displaySlots.gui?.scale).toEqual([0.625, 0.625, 0.625])
  })
})

describe('Acceptance: Java 核心编解码矩阵（java_block / java_modded_entity / geckolib4 / player_animator）', () => {
  it('java_block 支持 32 层 parent 继承、#texture 解析链、display/overrides 与环路中止', () => {
    const parents: Record<string, string> = {}
    for (let i = 1; i <= JAVA_MAX_PARENT_DEPTH + 1; i++) {
      parents[`demo:block/chain_${i}`] = JSON.stringify({
        ...(i < JAVA_MAX_PARENT_DEPTH + 1 ? { parent: `demo:block/chain_${i + 1}` } : {}),
        textures: {
          ...(i === JAVA_MAX_PARENT_DEPTH + 1
            ? { base: 'demo:block/obsidian', particle: '#mid' }
            : {}),
          [`layer_${i}`]: `demo:block/tex_${i}`
        },
        ...(i === JAVA_MAX_PARENT_DEPTH + 1
          ? {
              elements: [
                {
                  from: [0, 0, 0],
                  to: [16, 16, 16],
                  rotation: { origin: [8, 8, 8], axis: 'y', angle: 22.5, rescale: true },
                  faces: {
                    north: { uv: [0, 0, 16, 16], texture: '#mid', cullface: 'north', tintindex: 1 }
                  }
                }
              ],
              display: {
                gui: { rotation: [30, 45, 0], translation: [0, 0, 0], scale: [0.5, 0.5, 0.5] }
              }
            }
          : {})
      })
    }

    const leafOk32 = JSON.stringify({
      parent: 'demo:block/chain_2',
      ambientocclusion: false,
      gui_light: 'front',
      textures: { mid: '#base' },
      overrides: [{ predicate: { custom_model_data: 7 }, model: 'demo:item/relic_variant' }]
    })
    const okDecoded = decodeJavaBlock(leafOk32, { parentLookup: (id) => parents[id] })
    expect(okDecoded.diagnostics).toEqual([])
    expect(okDecoded.document.ambientOcclusion).toBe(false)
    expect(okDecoded.document.frontGuiLight).toBe(true)
    expect(okDecoded.document.overrides?.[0]).toEqual({
      predicate: { custom_model_data: 7 },
      model: 'demo:item/relic_variant'
    })
    const particleTex = okDecoded.document.textures.find((t) => t.id === 'particle')
    expect(particleTex?.path).toBe('demo:block/obsidian')
    expect(findCubeByName(okDecoded.document, 'element_0')?.faces.north.tintIndex).toBe(1)

    const encodedJava = encodeJavaBlock(okDecoded.document)
    expect(decodeJavaBlock(encodedJava.text).document.overrides?.[0]?.model).toBe(
      'demo:item/relic_variant'
    )

    // 超过 32 层产出 depth_exceeded 诊断
    const over32 = decodeJavaBlock(JSON.stringify({ parent: 'demo:block/chain_1' }), {
      parentLookup: (id) => parents[id]
    })
    expect(over32.diagnostics.some((d) => d.code === 'java_parent_depth_exceeded')).toBe(true)

    // 环路引用立即中止并上报 java_parent_cycle
    const ring: Record<string, string> = {
      'demo:loop_a': JSON.stringify({ parent: 'demo:loop_b' }),
      'demo:loop_b': JSON.stringify({ parent: 'demo:loop_c' }),
      'demo:loop_c': JSON.stringify({ parent: 'demo:loop_a' })
    }
    const cycRes = decodeJavaBlock(JSON.stringify({ parent: 'demo:loop_a' }), {
      parentLookup: (id) => ring[id]
    })
    expect(cycRes.diagnostics.some((d) => d.code === 'java_parent_cycle')).toBe(true)
    expect(resolveJavaTextureRef('#a', { a: '#b', b: '#a' })).toBe('#a')
  })

  it('java_modded_entity、geckolib4 与 player_animator 导出正确换算弧度与方块坐标', () => {
    const moddedInput = JSON.stringify({
      format: 'java_modded_entity',
      className: 'RelicGolemModel',
      textureWidth: 64,
      textureHeight: 64,
      parts: [
        {
          name: 'torso',
          parent: null,
          pose: { x: 0, y: 12, z: 0, rx: 0, ry: Math.PI / 4, rz: 0 },
          cubes: [
            {
              texOffX: 0,
              texOffY: 16,
              origin: [-4, -6, -2],
              dimensions: [8, 12, 4],
              mirror: false,
              inflate: 0
            }
          ]
        }
      ],
      animations: [
        {
          name: 'slam',
          lengthInSeconds: 1.0,
          looping: false,
          boneAnimations: [
            {
              boneName: 'torso',
              target: 'rotation',
              keyframes: [{ timestamp: 0.5, target: [30, 0, 0], interpolation: 'catmullrom' }]
            }
          ]
        }
      ]
    })
    const modDec = decodeJavaModdedEntity(moddedInput)
    expect(modDec.document.name).toBe('RelicGolemModel')
    const modRound = decodeJavaModdedEntity(encodeJavaModdedEntity(modDec.document).text)
    expect(modRound.document.animations[0]?.name).toBe('slam')
    expect(modRound.document.animations[0]?.tracks[0]?.keyframes[0]?.interpolation).toBe(
      'catmullrom'
    )

    const geckoGeo = decodeGeckoLib4Geo(
      JSON.stringify({
        format_version: '1.12.0',
        'minecraft:geometry': [
          {
            description: {
              identifier: 'geometry.gecko_sentinel',
              texture_width: 64,
              texture_height: 64
            },
            bones: [{ name: 'right_arm', pivot: [-5, 22, 0], cubes: [] }]
          }
        ]
      })
    )
    expect(geckoGeo.document.formatId).toBe('geckolib4')
    expect(encodeGeckoLib4Geo(geckoGeo.document).text).toContain('geometry.gecko_sentinel')

    const geckoAnim = decodeGeckoLib4Animation(
      JSON.stringify({
        format_version: '1.8.0',
        animations: {
          strike: {
            loop: false,
            animation_length: 1.0,
            bones: {
              right_arm: {
                rotation: {
                  '0.5': { vector: [-90, 0, 0], easing: 'easeOutBack', easingArgs: [1.7] }
                },
                position: { '0.5': { vector: [0, 8, 0] } }
              }
            }
          }
        }
      })
    )
    const geckoRe = decodeGeckoLib4Animation(encodeGeckoLib4Animation(geckoAnim.animations).text)
    const geckoRot = geckoRe.animations[0]?.tracks.find((t) => t.channel === 'rotation')
    expect(geckoRot?.keyframes[0]?.easing).toBe('easeOutBack')
    expect(geckoRot?.keyframes[0]?.easingArgs).toEqual([1.7])

    const palOut = encodePlayerAnimator(geckoAnim.animations[0]!, {
      tickRate: 20,
      isolateFirstPersonArms: false
    })
    const palJson = JSON.parse(palOut.text) as {
      version: number
      endTick: number
      moves: { tick: number; rightArm: { pitch: number; y: number } }[]
    }
    expect(palJson.version).toBe(4)
    expect(palJson.endTick).toBe(20)
    expect(palJson.moves[0]?.tick).toBe(10)
    expect(palJson.moves[0]?.rightArm.pitch).toBeCloseTo(Math.PI / 2, 5)
    expect(palJson.moves[0]?.rightArm.y).toBeCloseTo(0.5, 5)

    const palDefaultOut = encodePlayerAnimator(geckoAnim.animations[0]!, { tickRate: 20 })
    const palDefaultJson = JSON.parse(palDefaultOut.text) as {
      moves: { tick: number; rightArm: { pitch: number; y?: number } }[]
    }
    expect(palDefaultJson.moves[0]?.rightArm.y).toBeUndefined()
  })
})

describe('Acceptance: 纯 TS 无 eval Molang 引擎 55+ 表达式、变量提取与安全防护', () => {
  const ctx = {
    query: {
      'q.anim_time': 2.0,
      'q.life_time': 5.0,
      'q.ground_speed': 3.5,
      'q.modified_distance_moved': 16.0,
      'q.modified_move_speed': 0.75,
      'q.vertical_speed': -0.25,
      'q.body_y_rotation': 60,
      'q.head_y_rotation': 45,
      'q.head_x_rotation': -10,
      'q.is_on_ground': 1,
      'q.is_in_water': 0,
      'q.is_sneaking': 1,
      'q.property': (name: unknown) => (name === 'tier' ? 4 : 0),
      'q.is_item_name_any': (_slot: unknown, id: unknown) => (id === 'demo:relic_blade' ? 1 : 0)
    },
    variables: {
      'v.charge': 0.5,
      'v.scale': 1.5,
      'v.combo': 3
    },
    context: {
      'c.item_slot': 'slot.weapon.mainhand',
      'c.is_first_person': 1
    },
    rng: () => 0.5
  }

  const cases: readonly (readonly [string, number | string])[] = [
    ['0', 0],
    ['-0', 0],
    ['12.5', 12.5],
    ['2.5e2', 250],
    ['1 + 2 * 3 - 4 / 2', 5],
    ['(1 + 2) * (3 + 4)', 21],
    ['9 / 0', 0],
    ['17 % 5', 2],
    ['!0', 1],
    ['!3.2', 0],
    ['-(2 - 7)', 5],
    ['1 < 2 && 3 >= 3', 1],
    ['2 == 2 && 3 != 4', 1],
    ["'alpha' == 'alpha'", 1],
    ["'alpha' != 'beta'", 1],
    ['0 || 5', 1],
    ['0 || 0', 0],
    ['1 && 0', 0],
    ['q.anim_time', 2.0],
    ['Query.Life_Time', 5.0],
    ['q.ground_speed * 2', 7.0],
    ['q.modified_distance_moved * q.modified_move_speed', 12.0],
    ['q.vertical_speed * 4', -1.0],
    ['q.head_y_rotation - q.body_y_rotation', -15],
    ['v.charge * 180', 90],
    ['Variable.Scale * 2', 3.0],
    ['v.combo == 3 ? 10 : 0', 10],
    ['c.is_first_person ? (q.is_sneaking ? 25 : 15) : 5', 25],
    ['q.is_in_water ? 90 : (q.is_on_ground ? q.head_x_rotation : 0)', -10],
    ['q.is_in_water ? 99', 0],
    ['q.item_slot_to_bone_name(c.item_slot)', 'rightitem'],
    ["q.item_slot_to_bone_name('slot.armor.head')", 'head'],
    ["q.property('tier') == 4 ? 100 : 0", 100],
    ["q.is_item_name_any('slot.weapon.mainhand', 'demo:relic_blade')", 1],
    ['math.sin(90)', 1],
    ['math.cos(180)', -1],
    ['math.tan(45)', 1],
    ['math.asin(1)', 90],
    ['math.acos(0)', 90],
    ['math.atan(1)', 45],
    ['math.atan2(1, 1)', 45],
    ['Math.Abs(-4.5)', 4.5],
    ['math.ceil(3.1)', 4],
    ['math.floor(3.9)', 3],
    ['math.round(2.6)', 3],
    ['math.trunc(-3.8)', -3],
    ['math.clamp(22, 0, 12)', 12],
    ['math.lerp(10, 30, 0.25)', 15],
    ['math.lerprotate(350, 10, 0.5)', 360],
    ['math.min(4, -3, 9)', -3],
    ['math.max(4, -3, 9)', 9],
    ['math.mod(9.5, 2)', 1.5],
    ['math.pow(3, 3)', 27],
    ['math.sqrt(144)', 12],
    ['math.exp(0)', 1],
    ['math.ln(1)', 0],
    ['math.hermite_blend(0.5)', 0.5],
    ['math.random(10, 20)', 15],
    ['math.die_roll(2, 1, 5)', 6],
    ['math.die_roll_integer(2, 1, 5)', 6],
    ['math.copy_sign(8, -2)', -8],
    ['0 ?? 42', 0],
    ['t.x = 3; t.y = t.x * 5; return t.y + 1;', 16],
    ['t.acc = 0; loop(4, { t.acc = t.acc + 3; }); return t.acc;', 12]
  ]

  it('执行 55+ 原版/复杂表达式且严格短路，零 eval/Function 调用', () => {
    expect(cases.length).toBeGreaterThanOrEqual(55)
    const evalSpy = vi.spyOn(globalThis, 'eval')
    for (const [expr, expected] of cases) {
      const actual = evaluateMolang(expr, ctx)
      if (typeof expected === 'number') expect(Number(actual)).toBeCloseTo(expected, 5)
      else expect(actual).toBe(expected)
    }

    const sideEffects: Record<string, number> = { 'v.touched': 0 }
    expect(evaluateMolangNumber('0 && (v.touched = 1)', { variables: sideEffects })).toBe(0)
    expect(sideEffects['v.touched']).toBe(0)
    expect(evaluateMolangNumber('1 || (v.touched = 2)', { variables: sideEffects })).toBe(1)
    expect(sideEffects['v.touched']).toBe(0)

    expect(evalSpy).not.toHaveBeenCalled()
    expect(String(evaluateMolang)).not.toContain('eval(')
    expect(String(parseMolang)).not.toContain('new Function')
    evalSpy.mockRestore()
  })

  it('支持单句/多语句 invertMolang、变量提取与递归/循环边界限制', () => {
    expect(invertMolang(0)).toBe(0)
    expect(invertMolang(-0)).toBe(0)
    expect(invertMolang(15)).toBe(-15)
    expect(invertMolang('q.head_x_rotation')).toBe('-q.head_x_rotation')
    expect(invertMolang('-q.head_x_rotation')).toBe('q.head_x_rotation')
    expect(invertMolang('t.a = q.anim_time * 30; return t.a + 5;')).toBe(
      't.a = q.anim_time * 30; return -(t.a + 5);'
    )
    expect(invertMolang('t.a = q.anim_time * 30; return -(t.a + 5);')).toBe(
      't.a = q.anim_time * 30; return t.a + 5;'
    )

    const vars = extractMolangVariables(
      't.tmp = math.sin(Query.Anim_Time * 60); return Variable.Swing + Context.Is_First_Person + t.tmp;'
    )
    expect(vars).toEqual(['q.anim_time', 'v.swing', 'c.is_first_person'])

    const tooDeep = `${'('.repeat(MAX_AST_DEPTH + 4)}1${')'.repeat(MAX_AST_DEPTH + 4)}`
    expect(() => parseMolang(tooDeep)).toThrow(MolangError)

    const tooManyStmts = Array.from({ length: MAX_STATEMENTS + 2 }, () => '1').join(';')
    expect(() => parseMolang(tooManyStmts)).toThrow(MolangError)

    const infiniteLoop = `loop(${MAX_LOOP_ITERATIONS + 1}, { t.k = 1; })`
    expect(() => evaluateMolang(infiniteLoop)).toThrow(MolangError)
  })
})
