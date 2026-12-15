import { describe, expect, it } from 'vitest'
import { diagnoseClipExportCompatibility, evaluateClipPose } from '../animation'
import { CUBE_FACE_DIRS, createSceneSnapshot, diffSceneDocuments, type AnimationClip } from '../ir'
import { FORMAT_PROFILES, listFormatProfiles, supportsNodeKind } from '../profile'
import { buildCubeGeometryData } from '../render-data'
import {
  buildBendGeoDocument,
  buildProceduralPlayerRigDocument,
  expandSingleSegmentBendRig,
  inferRigPhysicsMeta
} from '../rig'
import {
  decodeBbmodel,
  decodeBedrockAnimation,
  decodeBedrockControllers,
  decodeBedrockEntity,
  decodeBedrockGeo,
  decodeSceneByFormat,
  encodeBbmodel,
  encodeBedrockAnimation,
  encodeBedrockControllers,
  encodeBedrockEntity,
  encodeBedrockGeo,
  encodeSceneByFormat,
  resolveMinimalBedrockGeoVersion
} from './index'

describe('Bedrock .geo.json 编解码与 JSONC Span 保留写回', () => {
  it('1.8.0 与 1.21.110 坐标、旋转、UP/DOWN UV 及展示槽位双向往返零语义漂移', () => {
    const geo121 = `{
      // 顶层模型注释
      "format_version": "1.21.110",
      "minecraft:geometry": [
        {
          "description": {
            "identifier": "geometry.sample_blade",
            "texture_width": 64,
            "texture_height": 64,
            "visible_bounds_width": 2,
            "visible_bounds_height": 2,
            "visible_bounds_offset": [0, 1, 0]
          },
          "item_display_transforms": {
            "thirdperson_righthand": {
              "rotation": [10, 20, -5],
              "translation": [0, 2, 1],
              "scale": [1, 1, 1]
            }
          },
          "bones": [
            // 主骨骼注释
            {
              "name": "root",
              "pivot": [4, 8, -2],
              "rotation": [15, -30, 45],
              "binding": "q.item_slot_to_bone_name(c.item_slot)",
              "cubes": [
                {
                  "origin": [-2, 4, -1],
                  "size": [4, 8, 2],
                  "pivot": [0, 8, 0],
                  "rotation": [5, 10, -15],
                  "uv": {
                    "north": { "uv": [0, 0], "uv_size": [4, 8] },
                    "up": { "uv": [8, 8], "uv_size": [-4, -2], "uv_rotation": 90 }
                  }
                }
              ],
              "locators": {
                "tip": { "offset": [2, 12, 0], "rotation": [10, -20, 0], "ignore_inherited_scale": true }
              },
              "texture_meshes": [
                {
                  "texture": "blade_tex",
                  "position": [3, 2, 1],
                  "rotation": [10, 20, 30],
                  "local_pivot": [8, 8, 1]
                }
              ]
            },
            {
              "name": "untouched_bone", // 保留注释的骨骼
              "pivot": [0, 0, 0]
            }
          ]
        }
      ]
    }`

    const decoded = decodeBedrockGeo(geo121)
    expect(decoded.diagnostics).toEqual([])
    const rootBone = decoded.document.nodes['bone:root']
    expect(rootBone?.kind).toBe('group')
    if (rootBone?.kind === 'group') {
      expect(rootBone.origin).toEqual([-4, 8, -2])
      expect(rootBone.rotation).toEqual([-15, 30, 45])
      const cube = decoded.document.nodes[rootBone.children[0] ?? '']
      expect(cube?.kind).toBe('cube')
      if (cube?.kind === 'cube') {
        expect(cube.from).toEqual([-2, 4, -1])
        expect(cube.to).toEqual([2, 12, 1])
        expect(cube.faces.up.uv).toEqual([4, 6, 8, 8])
        expect(cube.faces.up.rotation).toBe(90)
      }
    }

    // 仅修改 rootBone，验证 untouched_bone 及其注释在写回后完好保留
    const modifiedDoc = {
      ...decoded.document,
      nodes: {
        ...decoded.document.nodes,
        'bone:root': {
          ...(decoded.document.nodes['bone:root'] as Extract<typeof rootBone, { kind: 'group' }>),
          rotation: [0, 0, 0] as const
        }
      }
    }
    const encoded = encodeBedrockGeo(modifiedDoc)
    expect(encoded.text).toContain('// 顶层模型注释')
    expect(encoded.text).toContain('// 保留注释的骨骼')
    expect(resolveMinimalBedrockGeoVersion(decoded.document)).toBe('1.21.110')

    // 二次解码验证语义无漂移
    const redecoded = decodeBedrockGeo(encoded.text)
    expect(redecoded.document.displaySlots.thirdperson_righthand?.rotation).toEqual([10, 20, -5])
    expect(redecoded.document.nodes['bone:untouched_bone']).toBeDefined()
  })

  it('支持 1.8.0 旧版 geometry.<name> 往返读写', () => {
    const legacy = JSON.stringify({
      format_version: '1.8.0',
      'geometry.legacy_prop': {
        texturewidth: 32,
        textureheight: 32,
        visible_bounds_width: 1,
        visible_bounds_height: 1,
        visible_bounds_offset: [0, 0.5, 0],
        bones: [
          {
            name: 'body',
            pivot: [0, 0, 0],
            cubes: [{ origin: [-2, 0, -2], size: [4, 4, 4], uv: [0, 0] }]
          }
        ]
      }
    })
    const decoded = decodeBedrockGeo(legacy)
    expect(decoded.document.formatId).toBe('bedrock_old')
    const encoded = encodeBedrockGeo(decoded.document, { preserveJsonc: false })
    expect(encoded.text).toContain('"format_version": "1.8.0"')
    expect(encoded.text).toContain('"geometry.legacy_prop"')
  })
})

describe('Bedrock .animation.json / controllers / entity / attachables / .bbmodel 往返', () => {
  it('animation 编解码保留 JSONC 注释、多语句 Molang 与 step 折叠', () => {
    const animJsonc = `{
      // 动作文件注释
      "format_version": "1.8.0",
      "animations": {
        "animation.hero.slash": {
          "loop": true,
          "animation_length": 1.0,
          "bones": {
            "arm_r": {
              "rotation": {
                "0.0": [0, 0, 0],
                "0.5": { "pre": [0, 0, 0], "post": [-90, 45, 0] }
              },
              "position": {
                "0.0": ["t.k = 2; return t.k + q.anim_time;", 0, 0]
              }
            },
            "untouched": { // 保留轨道注释
              "scale": 1.5
            }
          }
        }
      }
    }`
    const decoded = decodeBedrockAnimation(animJsonc)
    expect(decoded.diagnostics).toEqual([])
    const clip = decoded.animations[0]
    expect(clip?.loop).toBe('loop')
    const rotTrack = clip?.tracks.find((t) => t.boneName === 'arm_r' && t.channel === 'rotation')
    expect(rotTrack?.keyframes[0]?.interpolation).toBe('step')
    expect(rotTrack?.keyframes[1]?.dataPoints[0]?.pre).toEqual([90, -45, 0])

    const posTrack = clip?.tracks.find((t) => t.boneName === 'arm_r' && t.channel === 'position')
    expect(posTrack?.keyframes[0]?.dataPoints[0]?.pre[0]).toBe(
      't.k = 2; return -(t.k + q.anim_time);'
    )

    const encoded = encodeBedrockAnimation(decoded.animations, { rawText: animJsonc })
    expect(encoded.text).toContain('// 动作文件注释')
    expect(encoded.text).toContain('// 保留轨道注释')
    const round = decodeBedrockAnimation(encoded.text)
    expect(
      round.animations[0]?.tracks.find((t) => t.boneName === 'arm_r' && t.channel === 'position')
        ?.keyframes[0]?.dataPoints[0]?.pre[0]
    ).toBe('t.k = 2; return -(t.k + q.anim_time);')
  })

  it('单点 catmullrom 关键帧经编码与再解码后保留在 pre 且不生成伪造 post', () => {
    const catAnim = JSON.stringify({
      format_version: '1.8.0',
      animations: {
        'animation.cat.test': {
          animation_length: 1.0,
          bones: {
            head: {
              rotation: {
                '0.5': { vector: [-30, 15, 5], lerp_mode: 'catmullrom' }
              }
            }
          }
        }
      }
    })
    const first = decodeBedrockAnimation(catAnim)
    const encoded = encodeBedrockAnimation(first.animations, { preserveJsonc: false })
    const second = decodeBedrockAnimation(encoded.text)
    const kf = second.animations[0]?.tracks[0]?.keyframes[0]
    expect(kf?.interpolation).toBe('catmullrom')
    expect(kf?.dataPoints[0]?.pre).toEqual([30, -15, 5])
    expect(kf?.dataPoints[0]?.post).toBeUndefined()
  })

  it('animation_controllers 与 entity/attachables 往返零漂移', () => {
    const ctrlText = JSON.stringify({
      format_version: '1.10.0',
      animation_controllers: {
        'controller.animation.hero.combat': {
          initial_state: 'idle',
          states: {
            idle: { animations: ['idle'], transitions: [{ attack: 'q.is_sneaking' }] },
            attack: {
              animations: ['slash'],
              blend_transition: 0.15,
              transitions: [{ idle: 'q.all_animations_finished' }]
            }
          }
        }
      }
    })
    const ctrlDecoded = decodeBedrockControllers(ctrlText)
    expect(ctrlDecoded.controllers).toHaveLength(1)
    const ctrlEncoded = encodeBedrockControllers(ctrlDecoded.controllers)
    expect(decodeBedrockControllers(ctrlEncoded.text).controllers).toEqual(ctrlDecoded.controllers)

    const attachableText = JSON.stringify({
      format_version: '1.10.0',
      'minecraft:attachable': {
        description: {
          identifier: 'demo:blade',
          materials: { default: 'entity_alphatest' },
          textures: { default: 'textures/items/blade' },
          geometry: { default: 'geometry.blade' },
          animations: { hold: 'animation.blade.hold' },
          scripts: { animate: ['hold'] },
          render_controllers: ['controller.render.item_default']
        }
      }
    })
    const ent = decodeBedrockEntity(attachableText)
    expect(ent.resource?.kind).toBe('attachable')
    expect(ent.resource?.geometry['default']).toBe('geometry.blade')
    if (ent.resource) {
      const reEncoded = encodeBedrockEntity(ent.resource)
      expect(decodeBedrockEntity(reEncoded.text).resource).toEqual(ent.resource)
    }
  })

  it('.bbmodel 全节点类型往返与 SceneSnapshot / diff 正确', () => {
    const bbText = JSON.stringify({
      meta: { format_version: '4.10', model_format: 'free', box_uv: false },
      name: 'demo_rig',
      model_identifier: 'geometry.demo_rig',
      resolution: { width: 64, height: 64 },
      elements: [
        {
          type: 'cube',
          uuid: 'c1',
          name: 'c1',
          from: [0, 0, 0],
          to: [4, 4, 4],
          origin: [0, 0, 0],
          rotation: [0, 0, 0],
          faces: {}
        },
        { type: 'locator', uuid: 'l1', name: 'loc', position: [1, 2, 3], rotation: [0, 0, 0] },
        { type: 'null_object', uuid: 'n1', name: 'ik_null', position: [2, 0, 0], ik_target: 'l1' },
        {
          type: 'bounding_box',
          uuid: 'b1',
          name: 'hit',
          from: [-2, 0, -2],
          to: [2, 8, 2],
          color: 2
        },
        {
          type: 'mesh',
          uuid: 'm1',
          name: 'blade_mesh',
          origin: [0, 0, 0],
          rotation: [0, 0, 0],
          vertices: { v0: [0, 0, 0], v1: [1, 0, 0], v2: [0, 1, 0] },
          faces: {
            f0: {
              vertices: ['v0', 'v1', 'v2'],
              uv: { v0: [0, 0], v1: [8, 0], v2: [0, 8] },
              texture: 0
            }
          }
        }
      ],
      outliner: [
        {
          uuid: 'g1',
          name: 'root',
          origin: [0, 0, 0],
          rotation: [0, 0, 0],
          children: ['c1', 'l1', 'n1', 'b1', 'm1']
        }
      ],
      textures: [
        {
          uuid: '0',
          name: 'tex.png',
          path: 'textures/tex.png',
          relative_path: 'textures/tex.png',
          width: 64,
          height: 64
        }
      ],
      animation_controllers: [
        {
          uuid: 'ctrl-bb-1',
          name: 'controller.animation.demo',
          initial_state: 'idle',
          states: {
            idle: { animations: ['walk'], transitions: [{ attack: 'q.is_sneaking' }] },
            attack: { animations: ['slash'], blend_transition: 0.1, transitions: [{ idle: '1.0' }] }
          }
        }
      ]
    })
    const decoded = decodeBbmodel(bbText)
    expect(Object.keys(decoded.document.nodes)).toHaveLength(6)
    expect(decoded.document.controllers).toHaveLength(1)
    const encoded = encodeBbmodel(decoded.document)
    const redecoded = decodeBbmodel(encoded.text)
    expect(Object.keys(redecoded.document.nodes)).toHaveLength(6)
    expect(redecoded.document.controllers).toEqual(decoded.document.controllers)

    const snap = createSceneSnapshot(decoded.document)
    expect(snap.nodeCount).toBe(6)
    const nextDoc = { ...decoded.document, name: 'changed_name' }
    const diff = diffSceneDocuments(decoded.document, nextDoc)
    expect(diff.metadataChanged).toBe(true)
    expect(diff.hasChanges).toBe(true)

    expect(listFormatProfiles({ includeJava: false }).every((p) => !p.isJava)).toBe(true)
    expect(supportsNodeKind(FORMAT_PROFILES.bedrock_entity, 'locator')).toBe(true)
    expect(supportsNodeKind(FORMAT_PROFILES.java_block, 'locator')).toBe(false)
    expect(FORMAT_PROFILES.bedrock_entity.boxUvFloatSize).toBe(false)
    expect(FORMAT_PROFILES.bedrock_block.boxUv).toBe(false)
    expect(FORMAT_PROFILES.bedrock_block.optionalBoxUv).toBe(true)
    expect(FORMAT_PROFILES.bedrock_block.singleTextureDefault).toBe(true)
    expect(FORMAT_PROFILES.bedrock_block.displayMode).toBe(true)
    expect(FORMAT_PROFILES.bedrock_block.boxUvFloatSize).toBe(false)
  })

  it('Bedrock Per-Face UV 省略面解码为 enabled:false，省略 uv_size 自动推算并保留显式 [0,0]', () => {
    const geoText = JSON.stringify({
      format_version: '1.12.0',
      'minecraft:geometry': [
        {
          description: {
            identifier: 'geometry.partial_faces',
            texture_width: 64,
            texture_height: 64
          },
          bones: [
            {
              name: 'root',
              pivot: [0, 0, 0],
              cubes: [
                {
                  origin: [-2, 0, -2],
                  size: [4, 4, 4],
                  uv: {
                    north: { uv: [0, 0], uv_size: [4, 4] },
                    south: { uv: [4, 4] },
                    east: { uv: [4, 4], uv_size: [0, 0] }
                  }
                }
              ]
            }
          ]
        }
      ]
    })
    const decoded = decodeBedrockGeo(geoText)
    const cube = Object.values(decoded.document.nodes).find((n) => n.kind === 'cube')
    expect(cube?.kind).toBe('cube')
    if (cube?.kind === 'cube') {
      expect(cube.faces.north.enabled).toBe(true)
      expect(cube.faces.south.enabled).toBe(true)
      expect(cube.faces.south.uv).toEqual([4, 4, 8, 8])
      expect(cube.faces.east.enabled).toBe(true)
      expect(cube.faces.east.uv).toEqual([4, 4, 4, 4])
      expect(cube.faces.west.enabled).toBe(false)
      expect(cube.faces.up.enabled).toBe(false)
      expect(cube.faces.down.enabled).toBe(false)
    }
    const encoded = encodeBedrockGeo(decoded.document, { preserveJsonc: false })
    const parsed = JSON.parse(encoded.text) as {
      'minecraft:geometry': { bones: { cubes: { uv: Record<string, unknown> }[] }[] }[]
    }
    const uvMap = parsed['minecraft:geometry'][0]?.bones[0]?.cubes[0]?.uv ?? {}
    expect(Object.keys(uvMap).sort()).toEqual(['east', 'north', 'south'])
    expect(uvMap['south']).toEqual({ uv: [4, 4], uv_size: [4, 4] })
    expect(uvMap['east']).toEqual({ uv: [4, 4], uv_size: [0, 0] })

    const bbText = JSON.stringify({
      meta: { format_version: '4.10', model_format: 'bedrock', box_uv: false },
      name: 'face_flags',
      resolution: { width: 16, height: 16 },
      elements: [
        {
          type: 'cube',
          uuid: 'c_flags',
          name: 'c_flags',
          from: [0, 0, 0],
          to: [4, 4, 4],
          faces: {
            north: { uv: [0, 0, 4, 4], texture: 0 },
            south: { uv: [0, 0, 0, 0], texture: false },
            east: { uv: [0, 0, 0, 0], texture: null }
          }
        }
      ],
      outliner: ['c_flags'],
      textures: [
        { uuid: '0', name: 't.png', path: 't.png', relative_path: 't.png', width: 16, height: 16 }
      ]
    })
    const bbDec = decodeBbmodel(bbText)
    const bbCube = bbDec.document.nodes['c_flags']
    expect(bbCube?.kind).toBe('cube')
    if (bbCube?.kind === 'cube') {
      expect(bbCube.faces.north.enabled).toBe(true)
      expect(bbCube.faces.north.textureId).toBe('0')
      expect(bbCube.faces.south.enabled).toBe(true)
      expect(bbCube.faces.south.textureId).toBeNull()
      expect(bbCube.faces.east.enabled).toBe(false)
      expect(bbCube.faces.west.enabled).toBe(false)
    }
    const bbRound = decodeBbmodel(encodeBbmodel(bbDec.document).text)
    const bbRoundCube = bbRound.document.nodes['c_flags']
    if (bbRoundCube?.kind === 'cube') {
      expect(bbRoundCube.boxUv).toBe(false)
      expect(bbRoundCube.faces.north.uv).toEqual([0, 0, 4, 4])
      expect(bbRoundCube.faces.south.enabled).toBe(true)
      expect(bbRoundCube.faces.south.textureId).toBeNull()
      expect(bbRoundCube.faces.east.enabled).toBe(false)
    }
  })

  it('.bbmodel Per-Face UV 携带 uv_offset 时保持 boxUv=false，Box-UV 空 faces 默认六面启用并产出 36 索引', () => {
    const perFaceText = JSON.stringify({
      meta: { format_version: '4.10', model_format: 'bedrock', box_uv: false },
      name: 'per_face_uv_offset',
      resolution: { width: 32, height: 32 },
      elements: [
        {
          type: 'cube',
          uuid: 'c_per',
          name: 'c_per',
          from: [0, 0, 0],
          to: [4, 4, 4],
          box_uv: false,
          uv_offset: [0, 0],
          faces: {
            north: { uv: [2, 2, 10, 10], texture: 0 }
          }
        }
      ],
      outliner: ['c_per'],
      textures: [
        { uuid: '0', name: 't.png', path: 't.png', relative_path: 't.png', width: 32, height: 32 }
      ]
    })
    const perDecoded = decodeBbmodel(perFaceText)
    const perRound = decodeBbmodel(encodeBbmodel(perDecoded.document).text)
    const perCube = perRound.document.nodes['c_per']
    expect(perCube?.kind).toBe('cube')
    if (perCube?.kind === 'cube') {
      expect(perCube.boxUv).toBe(false)
      expect(perCube.faces.north.uv).toEqual([2, 2, 10, 10])
      expect(perCube.faces.north.enabled).toBe(true)
      expect(perCube.faces.south.enabled).toBe(false)
    }

    const boxEmptyFacesText = JSON.stringify({
      meta: { format_version: '4.10', model_format: 'bedrock', box_uv: true },
      name: 'box_empty_faces',
      resolution: { width: 64, height: 64 },
      elements: [
        {
          type: 'cube',
          uuid: 'c_box',
          name: 'c_box',
          from: [0, 0, 0],
          to: [4, 4, 4],
          box_uv: true,
          uv_offset: [0, 0],
          faces: {}
        }
      ],
      outliner: ['c_box']
    })
    const boxDecoded = decodeBbmodel(boxEmptyFacesText)
    const boxCube = boxDecoded.document.nodes['c_box']
    expect(boxCube?.kind).toBe('cube')
    if (boxCube?.kind === 'cube') {
      expect(boxCube.boxUv).toBe(true)
      for (const dir of CUBE_FACE_DIRS) {
        expect(boxCube.faces[dir].enabled).not.toBe(false)
      }
      const geo = buildCubeGeometryData(boxCube, {
        profile: FORMAT_PROFILES.bedrock_entity,
        textureWidth: 64,
        textureHeight: 64
      })
      expect(geo.indices.length).toBe(36)
    }
  })

  it('Bedrock 1.10.0 旧版识别、大小写无关父骨骼、_null_ 节点、mirror 约束与 .bbmodel 5.0 往返', () => {
    const legacy110 = `{
      // 保留 1.10.0 版本注释
      "format_version": "1.10.0",
      "geometry.legacy_v110": {
        "texturewidth": 32,
        "textureheight": 32,
        "bones": [
          {
            "name": "RootBone",
            "pivot": [0, 0, 0],
            "mirror": true,
            "cubes": [{ "origin": [-2, 0, -2], "size": [4, 4, 4], "uv": [0, 0] }]
          },
          {
            "name": "ChildBone",
            "parent": "rootbone",
            "pivot": [0, 4, 0],
            "mirror": true,
            "cubes": []
          }
        ]
      }
    }`
    const dec110 = decodeBedrockGeo(legacy110)
    expect(dec110.document.formatId).toBe('bedrock_old')
    expect(dec110.document.nodes['bone:ChildBone']?.parentId).toBe('bone:RootBone')
    expect(resolveMinimalBedrockGeoVersion(dec110.document)).toBe('1.10.0')
    const enc110 = encodeBedrockGeo(dec110.document)
    expect(enc110.text).toContain('"1.10.0"')
    expect(enc110.text).toContain('// 保留 1.10.0 版本注释')
    const cleanEnc110 = encodeBedrockGeo(dec110.document, { preserveJsonc: false })
    const parsed110 = JSON.parse(cleanEnc110.text) as {
      'geometry.legacy_v110': { bones: { mirror?: boolean; cubes?: { uv: unknown }[] }[] }
    }
    expect(parsed110['geometry.legacy_v110'].bones[0]?.mirror).toBe(true)
    expect(parsed110['geometry.legacy_v110'].bones[1]?.mirror).toBeUndefined()
    expect(Array.isArray(parsed110['geometry.legacy_v110'].bones[0]?.cubes?.[0]?.uv)).toBe(true)

    const nullGeo = JSON.stringify({
      format_version: '1.12.0',
      'minecraft:geometry': [
        {
          description: { identifier: 'geometry.null_test', texture_width: 16, texture_height: 16 },
          bones: [
            {
              name: 'arm',
              pivot: [0, 0, 0],
              mirror: true,
              cubes: [
                {
                  origin: [0, 0, 0],
                  size: [2, 2, 2],
                  uv: { north: { uv: [0, 0], uv_size: [2, 2] } }
                }
              ],
              locators: { _null_ik_goal: [3, 4, 5] }
            }
          ]
        }
      ]
    })
    const decNull = decodeBedrockGeo(nullGeo)
    const nullNode = Object.values(decNull.document.nodes).find((n) => n.kind === 'null_object')
    expect(nullNode?.kind).toBe('null_object')
    if (nullNode?.kind === 'null_object') {
      expect(nullNode.name).toBe('ik_goal')
      expect(nullNode.position).toEqual([-3, 4, 5])
    }
    const encNull = encodeBedrockGeo(decNull.document, { preserveJsonc: false })
    const parsedNull = JSON.parse(encNull.text) as {
      'minecraft:geometry': { bones: { mirror?: boolean; locators?: Record<string, unknown> }[] }[]
    }
    expect(parsedNull['minecraft:geometry'][0]?.bones[0]?.mirror).toBeUndefined()
    expect(parsedNull['minecraft:geometry'][0]?.bones[0]?.locators?.['_null_ik_goal']).toEqual([
      3, 4, 5
    ])

    const bbLegacyAnim = JSON.stringify({
      meta: { format_version: '4.10', model_format: 'bedrock', box_uv: false },
      name: 'bb_v4_to_v5',
      resolution: { width: 16, height: 16 },
      elements: [
        {
          type: 'mesh',
          uuid: 'mesh-null',
          name: 'mesh-null',
          origin: [0, 0, 0],
          rotation: [0, 0, 0],
          vertices: { v0: [0, 0, 0], v1: [1, 0, 0], v2: [0, 1, 0] },
          faces: {
            f0: {
              vertices: ['v0', 'v1', 'v2'],
              uv: { v0: [0, 0], v1: [1, 0], v2: [0, 1] },
              texture: null
            }
          }
        }
      ],
      outliner: ['mesh-null'],
      textures: [
        {
          uuid: 't0',
          name: 'anim.png',
          width: 16,
          height: 64,
          uv_width: 16,
          uv_height: 16,
          render_mode: 'emissive'
        }
      ],
      animations: [
        {
          uuid: 'a1',
          name: 'step_bezier',
          length: 1,
          animators: {
            b1: {
              name: 'arm',
              rotation_global: true,
              quaternion_interpolation: true,
              keyframes: [
                {
                  uuid: 'k1',
                  channel: 'rotation',
                  time: 0.25,
                  interpolation: 'bezier',
                  data_points: [
                    { x: 10, y: -20, z: 30 },
                    { x: -15, y: 25, z: 35 }
                  ],
                  bezier_left_time: [-0.1, -0.1, -0.1],
                  bezier_left_value: [5, -5, 2],
                  bezier_right_time: [0.1, 0.1, 0.1],
                  bezier_right_value: [-5, 5, -2]
                }
              ]
            }
          }
        }
      ]
    })
    const decBb = decodeBbmodel(bbLegacyAnim)
    const meshNode = decBb.document.nodes['mesh-null']
    expect(meshNode?.kind).toBe('mesh')
    if (meshNode?.kind === 'mesh') {
      expect(meshNode.faces['f0']?.textureId).toBeNull()
    }
    expect(decBb.document.textures[0]?.renderMode).toBe('emissive')
    expect(decBb.document.textures[0]?.frameCount).toBe(4)
    const tr = decBb.document.animations[0]?.tracks[0]
    expect(tr?.rotationGlobal).toBe(true)
    expect(tr?.quaternionInterpolation).toBe(true)
    const kf = tr?.keyframes[0]
    expect(kf?.dataPoints).toHaveLength(1)
    expect(kf?.dataPoints[0]?.pre).toEqual([-10, 20, 30])
    expect(kf?.dataPoints[0]?.post).toEqual([15, -25, 35])
    expect(kf?.bezierLeftValue).toEqual([-5, 5, 2])
    const encBb = encodeBbmodel(decBb.document)
    expect(encBb.text).toContain('"format_version": "5.0"')
    const roundBb = decodeBbmodel(encBb.text)
    const roundKf = roundBb.document.animations[0]?.tracks[0]?.keyframes[0]
    expect(roundKf?.dataPoints[0]?.pre).toEqual([-10, 20, 30])
    expect(roundKf?.dataPoints[0]?.post).toEqual([15, -25, 35])
    expect(roundKf?.bezierLeftValue).toEqual([-5, 5, 2])
  })

  it('Bedrock animation 支持 bezier 插值与句柄往返', () => {
    const bezierAnim = JSON.stringify({
      format_version: '1.8.0',
      animations: {
        'animation.bezier.test': {
          animation_length: 1.0,
          bones: {
            arm: {
              position: {
                '0.5': {
                  post: [-4, 2, 0],
                  lerp_mode: 'bezier',
                  bezier_left_time: [-0.2, -0.2, -0.2],
                  bezier_left_value: [1, 2, 3],
                  bezier_right_time: [0.2, 0.2, 0.2],
                  bezier_right_value: [-1, -2, 3]
                }
              }
            }
          }
        }
      }
    })
    const dec = decodeBedrockAnimation(bezierAnim)
    const kf = dec.animations[0]?.tracks[0]?.keyframes[0]
    expect(kf?.interpolation).toBe('bezier')
    expect(kf?.dataPoints[0]?.pre).toEqual([4, 2, 0])
    expect(kf?.bezierLeftValue).toEqual([-1, 2, 3])
    const round = decodeBedrockAnimation(
      encodeBedrockAnimation(dec.animations, { preserveJsonc: false }).text
    )
    const roundKf = round.animations[0]?.tracks[0]?.keyframes[0]
    expect(roundKf?.interpolation).toBe('bezier')
    expect(roundKf?.bezierLeftValue).toEqual([-1, 2, 3])
    expect(roundKf?.bezierRightValue).toEqual([1, -2, 3])
  })

  it('.bend.geo.json 全分层躯干/四肢导出与 encodeBedrockAnimation bedrockFlatTarget 平级 6 骨烘焙', () => {
    const steve = buildProceduralPlayerRigDocument('steve')
    const meta = inferRigPhysicsMeta(steve)
    const bendGeo = buildBendGeoDocument(steve, meta, { enabled: true, splitTorso: true })
    const geoEncoded = encodeBedrockGeo(bendGeo)
    expect(geoEncoded.diagnostics).toEqual([])
    const geoDecoded = decodeBedrockGeo(geoEncoded.text)
    expect(geoDecoded.diagnostics).toEqual([])
    expect(geoDecoded.document.nodes['bone:waist']?.parentId).toBe('bone:pelvis')
    expect(geoDecoded.document.nodes['bone:chest']?.parentId).toBe('bone:waist')
    expect(geoDecoded.document.nodes['bone:rightArm']?.parentId).toBe('bone:chest')
    expect(geoDecoded.document.nodes['bone:leftLeg']?.parentId).toBe('bone:pelvis')

    // 分层动作经 bedrockFlatTarget 烘焙为严格 6 骨并产出弯折扁平化告警
    const expanded = expandSingleSegmentBendRig(steve, meta, { enabled: true, splitTorso: true })
    const hierarchicalClip: AnimationClip = {
      id: 'split_combat',
      name: 'animation.hero.split_combat',
      loop: 'once',
      override: false,
      length: 1.0,
      snapping: 20,
      effects: [],
      tracks: [
        {
          boneName: 'pelvis',
          channel: 'position',
          keyframes: [
            {
              id: 'p0',
              time: 0,
              interpolation: 'linear',
              uniform: false,
              dataPoints: [{ pre: [0, -2, 0] }]
            }
          ]
        },
        {
          boneName: 'waist',
          channel: 'rotation',
          keyframes: [
            {
              id: 'w_init',
              time: 0,
              interpolation: 'linear',
              uniform: false,
              dataPoints: [{ pre: [0, 0, 0] }]
            },
            {
              id: 'w0',
              time: 0.5,
              interpolation: 'linear',
              uniform: false,
              dataPoints: [{ pre: [20, 15, 0] }]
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
              dataPoints: [{ pre: [65, 0, 0] }]
            }
          ]
        }
      ]
    }
    const flatRes = encodeBedrockAnimation([hierarchicalClip], {
      preserveJsonc: false,
      sourceDoc: expanded.doc,
      bedrockFlatTarget: true
    })
    expect(flatRes.diagnostics.some((d) => d.code === 'bedrock_6_bend_flattened')).toBe(true)
    expect(
      flatRes.diagnostics.some(
        (d) =>
          d.code === 'pal_first_person_arm_offset_risk' ||
          d.code === 'pal_first_person_arm_translation_isolated'
      )
    ).toBe(false)
    const parsed = JSON.parse(flatRes.text) as {
      animations: { 'animation.hero.split_combat': { bones: Record<string, unknown> } }
    }
    const boneNames = Object.keys(parsed.animations['animation.hero.split_combat'].bones).sort()
    expect(boneNames).toEqual(['body', 'head', 'leftArm', 'leftLeg', 'rightArm', 'rightLeg'])

    const round = decodeBedrockAnimation(flatRes.text)
    const bodyPosAt0 = round.animations[0]?.tracks.find(
      (t) => t.boneName === 'body' && t.channel === 'position'
    )?.keyframes[0]?.dataPoints[0]?.pre
    // 未旋转时仅包含 pelvis 下压 [-2] 而不产生 6px 原点漂移
    expect(bodyPosAt0?.[1]).toBeCloseTo(-2, 3)
  })

  it('bedrock_old (1.8.0) 导出弯折 Per-Face UV 细分 .bend.geo.json 时自动升版至 1.12.0 避免静默丢面', () => {
    const steve = buildProceduralPlayerRigDocument('steve')
    const legacySteve = { ...steve, formatId: 'bedrock_old' as const }
    const bendDoc = buildBendGeoDocument(legacySteve, inferRigPhysicsMeta(legacySteve), {
      enabled: true,
      splitTorso: true,
      torsoSplitMode: 'three_seg',
      adaptiveSeamOverlap: true
    })

    expect(resolveMinimalBedrockGeoVersion(bendDoc)).toBe('1.12.0')
    expect(resolveMinimalBedrockGeoVersion(legacySteve)).toBe('1.8.0')

    const encoded = encodeBedrockGeo(bendDoc, { preserveJsonc: false })
    expect(encoded.diagnostics).toEqual([])
    const parsed = JSON.parse(encoded.text) as {
      format_version: string
      'minecraft:geometry'?: { bones: { name: string; cubes?: { uv: unknown }[] }[] }[]
    }
    expect(parsed.format_version).toBe('1.12.0')
    const waistBone = parsed['minecraft:geometry']?.[0]?.bones.find((b) => b.name === 'waist')
    expect(waistBone?.cubes?.[0]?.uv).toBeTypeOf('object')
    expect(Array.isArray(waistBone?.cubes?.[0]?.uv)).toBe(false)

    // 显式 requirePerFaceUv=true 时亦自动升版至 1.12.0，且保留更高版本如 1.21.110
    expect(resolveMinimalBedrockGeoVersion(legacySteve, undefined, true)).toBe('1.12.0')
    const withDisplay = {
      ...legacySteve,
      displaySlots: {
        gui: {
          rotation: [0, 0, 0] as const,
          translation: [0, 0, 0] as const,
          scale: [1, 1, 1] as const
        }
      }
    }
    expect(resolveMinimalBedrockGeoVersion(withDisplay, undefined, true)).toBe('1.21.110')
  })

  it('Bedrock 骨骼循环引用发射 geo_bone_cycle 诊断且根节点非骨骼导出告警', () => {
    const cyclicGeo = JSON.stringify({
      format_version: '1.12.0',
      'minecraft:geometry': [
        {
          description: { identifier: 'geometry.cycle', texture_width: 64, texture_height: 64 },
          bones: [
            { name: 'a', parent: 'b', pivot: [0, 0, 0] },
            { name: 'b', parent: 'a', pivot: [0, 0, 0] }
          ]
        }
      ]
    })
    const decoded = decodeBedrockGeo(cyclicGeo)
    expect(decoded.diagnostics.some((d) => d.code === 'geo_bone_cycle')).toBe(true)
    expect(decoded.document.rootNodes.length).toBeGreaterThan(0)

    const docWithRootCube = {
      ...decoded.document,
      rootNodes: ['root_cube', ...decoded.document.rootNodes],
      nodes: {
        ...decoded.document.nodes,
        root_cube: {
          kind: 'cube' as const,
          id: 'root_cube',
          name: 'orphan_cube',
          parentId: null,
          from: [0, 0, 0] as [number, number, number],
          to: [2, 2, 2] as [number, number, number],
          origin: [0, 0, 0] as [number, number, number],
          rotation: [0, 0, 0] as [number, number, number],
          inflate: 0,
          stretch: [1, 1, 1] as [number, number, number],
          boxUv: true,
          uvOffset: [0, 0] as [number, number],
          mirrorUv: false,
          faces: {
            north: {
              uv: [0, 0, 2, 2] as [number, number, number, number],
              rotation: 0 as const,
              textureId: null,
              enabled: true
            },
            east: {
              uv: [0, 0, 2, 2] as [number, number, number, number],
              rotation: 0 as const,
              textureId: null,
              enabled: true
            },
            south: {
              uv: [0, 0, 2, 2] as [number, number, number, number],
              rotation: 0 as const,
              textureId: null,
              enabled: true
            },
            west: {
              uv: [0, 0, 2, 2] as [number, number, number, number],
              rotation: 0 as const,
              textureId: null,
              enabled: true
            },
            up: {
              uv: [0, 0, 2, 2] as [number, number, number, number],
              rotation: 0 as const,
              textureId: null,
              enabled: true
            },
            down: {
              uv: [0, 0, 2, 2] as [number, number, number, number],
              rotation: 0 as const,
              textureId: null,
              enabled: true
            }
          },
          colorIndex: 0,
          visible: true,
          locked: false,
          export: true
        }
      }
    }
    const enc = encodeBedrockGeo(docWithRootCube, { preserveJsonc: false })
    expect(enc.diagnostics.some((d) => d.code === 'geo_root_non_group_skipped')).toBe(true)
  })

  it('Bedrock JSONC Span 保留注释同时支持新增/清空 item_display_transforms、补写 description 与重排骨骼', () => {
    const raw = `{
      // 保留顶层注释
      "format_version": "1.21.110",
      "minecraft:geometry": [
        {
          "description": {
            "identifier": "geometry.span_ops"
          },
          "bones": [
            { "name": "first", "pivot": [0, 0, 0] },
            { "name": "second", "pivot": [0, 4, 0] }
          ]
        }
      ]
    }`
    const dec = decodeBedrockGeo(raw)
    const editedDoc = {
      ...dec.document,
      textureWidth: 128,
      displaySlots: {
        gui: {
          rotation: [30, 45, 0] as [number, number, number],
          translation: [0, 1, 0] as [number, number, number],
          scale: [0.5, 0.5, 0.5] as [number, number, number]
        }
      },
      rootNodes: [...dec.document.rootNodes].reverse()
    }
    const added = encodeBedrockGeo(editedDoc)
    expect(added.text).toContain('// 保留顶层注释')
    const addedRound = decodeBedrockGeo(added.text)
    expect(addedRound.document.textureWidth).toBe(128)
    expect(addedRound.document.displaySlots.gui?.rotation).toEqual([30, 45, 0])
    expect(addedRound.document.rootNodes).toEqual(['bone:second', 'bone:first'])

    const cleared = encodeBedrockGeo({ ...addedRound.document, displaySlots: {} })
    expect(cleared.text).toContain('// 保留顶层注释')
    const clearedRound = decodeBedrockGeo(cleared.text)
    expect(Object.keys(clearedRound.document.displaySlots)).toHaveLength(0)

    const noDescRaw = `{
      // 保留缺失 description 注释
      "format_version": "1.21.110",
      "minecraft:geometry": [
        {
          "bones": [
            { "name": "root", "pivot": [0, 0, 0] }
          ],
          "item_display_transforms": {
            "gui": { "rotation": [10, 20, 0], "translation": [0, 0, 0], "scale": [1, 1, 1] }
          }
        }
      ]
    }`
    const noDescDec = decodeBedrockGeo(noDescRaw)
    const noDescPatched = encodeBedrockGeo({
      ...noDescDec.document,
      textureWidth: 128,
      displaySlots: {}
    })
    expect(noDescPatched.text).toContain('// 保留缺失 description 注释')
    const noDescRound = decodeBedrockGeo(noDescPatched.text)
    expect(noDescRound.document.textureWidth).toBe(128)
    expect(Object.keys(noDescRound.document.displaySlots)).toHaveLength(0)
  })

  it('Bedrock animation 音画特效同时间戳数组与多条目双向往返', () => {
    const rawAnim = JSON.stringify({
      format_version: '1.8.0',
      animations: {
        'animation.fx.combo': {
          animation_length: 1.0,
          sound_effects: {
            '0.25': [{ effect: 'hit_a', locator: 'hand_r' }, { effect: 'hit_b' }]
          },
          particle_effects: {
            '0.5': [{ effect: 'spark', pre_effect_script: 'v.x = 1;' }, { effect: 'smoke' }]
          }
        }
      }
    })
    const dec = decodeBedrockAnimation(rawAnim)
    const fxTracks = dec.animations[0]?.effects ?? []
    expect(fxTracks.find((e) => e.channel === 'sound')?.keyframes).toHaveLength(2)
    expect(fxTracks.find((e) => e.channel === 'particle')?.keyframes).toHaveLength(2)

    const enc = encodeBedrockAnimation(dec.animations, { preserveJsonc: false })
    const parsed = JSON.parse(enc.text) as {
      animations: {
        'animation.fx.combo': {
          sound_effects: Record<string, unknown>
          particle_effects: Record<string, unknown>
        }
      }
    }
    expect(Array.isArray(parsed.animations['animation.fx.combo'].sound_effects['0.25'])).toBe(true)
    expect(Array.isArray(parsed.animations['animation.fx.combo'].particle_effects['0.5'])).toBe(
      true
    )
  })

  it('.bbmodel 支持特效轨道、单骨单 animator 合并、armature/skinWeights、环路防护与无效文档诊断', () => {
    const bbRaw = JSON.stringify({
      meta: { format_version: '4.10', model_format: 'free', box_uv: false },
      name: 'armature_test',
      resolution: { width: 64, height: 64 },
      elements: [
        {
          type: 'mesh',
          uuid: 'mesh1',
          name: 'cape',
          origin: [0, 0, 0],
          rotation: [0, 0, 0],
          vertices: { v0: [0, 0, 0] },
          faces: {},
          skin_weights: { v0: [{ bone_id: 'arm_bone_1', weight: 1 }] }
        }
      ],
      outliner: [
        {
          type: 'armature',
          uuid: 'arm_root',
          name: 'arm_root',
          origin: [0, 0, 0],
          rotation: [0, 0, 0],
          children: [
            {
              type: 'armature_bone',
              uuid: 'arm_bone_1',
              name: 'arm_bone_1',
              origin: [0, 12, 0],
              rotation: [0, 0, 0],
              length: 6,
              width: 1.5,
              connected: true,
              children: ['mesh1']
            }
          ]
        }
      ],
      animations: [
        {
          uuid: 'a1',
          name: 'cast',
          loop: 'once',
          length: 1,
          snapping: 24,
          animators: {
            b1: {
              name: 'arm_bone_1',
              type: 'bone',
              keyframes: [
                {
                  uuid: 'k1',
                  channel: 'rotation',
                  time: 0.25,
                  interpolation: 'linear',
                  data_points: [{ x: 10, y: 0, z: 0 }]
                },
                {
                  uuid: 'k2',
                  channel: 'position',
                  time: 0.25,
                  interpolation: 'linear',
                  data_points: [{ x: 0, y: 2, z: 0 }]
                }
              ]
            },
            effects: {
              name: 'Effects',
              type: 'effect',
              keyframes: [
                { uuid: 'fx1', channel: 'sound', time: 0.5, data_points: [{ effect: 'cast_sfx' }] },
                {
                  uuid: 'fx2',
                  channel: 'timeline',
                  time: 0.5,
                  data_points: [{ script: 'v.ok = 1;' }]
                }
              ]
            }
          }
        }
      ]
    })
    const dec = decodeBbmodel(bbRaw)
    expect(dec.document.nodes['arm_root']?.kind).toBe('armature')
    expect(dec.document.nodes['arm_bone_1']?.kind).toBe('armature_bone')
    expect(dec.document.animations[0]?.effects.length).toBeGreaterThanOrEqual(2)
    const cyclicDoc = {
      ...dec.document,
      nodes: {
        ...dec.document.nodes,
        arm_bone_1: {
          ...(dec.document.nodes['arm_bone_1'] as Extract<
            (typeof dec.document.nodes)[string],
            { kind: 'armature_bone' }
          >),
          children: ['arm_root']
        }
      }
    }
    const enc = encodeBbmodel(cyclicDoc)
    const reDec = decodeBbmodel(enc.text)
    expect(reDec.document.nodes['arm_bone_1']?.kind).toBe('armature_bone')
    const reParsed = JSON.parse(enc.text) as {
      animations: { animators: Record<string, unknown> }[]
    }
    expect(Object.keys(reParsed.animations[0]?.animators ?? {})).toHaveLength(2)

    const invalidBb = decodeBbmodel('{"hello": "world"}')
    expect(invalidBb.diagnostics.some((d) => d.code === 'bbmodel_invalid_document')).toBe(true)

    const unsupportedDec = decodeSceneByFormat('optifine_jem', '{}')
    expect(unsupportedDec.diagnostics.some((d) => d.code === 'codec_format_unsupported')).toBe(true)
    const unsupportedEnc = encodeSceneByFormat(unsupportedDec.document)
    expect(unsupportedEnc.diagnostics.some((d) => d.code === 'codec_format_unsupported')).toBe(true)
  })

  it('无损保留 Bedrock 顶层运行期字段与未知字段，且 JSONC Span 原位写回不破坏未改动骨骼与注释', () => {
    const raw = `{
  "format_version": "1.8.0",
  "animations": {
    // 战斗剪辑注释
    "animation.blade.slash": {
      "loop": false,
      "override_previous_animation": true,
      "animation_length": 0.6,
      "anim_time_update": "query.anim_time + query.delta_time * v.hitstop_scale",
      "blend_weight": 1,
      "start_delay": "0.05",
      "loop_delay": "0.1",
      "custom_designer_note": { "tier": "heavy", "cancelable": true },
      "bones": {
        "untouchedBone": {
          // 未修改骨骼注释
          "rotation": [12, 34, 56]
        },
        "rightArm": {
          "rotation": {
            "0.0": [0, 0, 0],
            "0.3": [-45, 0, 0]
          }
        }
      }
    }
  }
}`
    const dec = decodeBedrockAnimation(raw)
    expect(dec.diagnostics).toEqual([])
    const clip = dec.animations[0]
    expect(clip?.override).toBe(true)
    expect(clip?.animTimeUpdate).toBe('query.anim_time + query.delta_time * v.hitstop_scale')
    expect(clip?.blendWeight).toBe('1')
    expect(clip?.startDelay).toBe('0.05')
    expect(clip?.loopDelay).toBe('0.1')
    expect(clip?.extraFields).toEqual({
      custom_designer_note: { tier: 'heavy', cancelable: true }
    })

    // 仅修改 rightArm 旋转与 animation_length，验证顶层字段、未改动骨骼与注释原样保留
    const editedClip: AnimationClip = {
      ...clip!,
      length: 0.8,
      tracks: clip!.tracks.map((tr) =>
        tr.boneName === 'rightArm'
          ? {
              ...tr,
              keyframes: [
                ...tr.keyframes,
                {
                  id: 'kf_end',
                  time: 0.6,
                  interpolation: 'linear',
                  uniform: false,
                  dataPoints: [{ pre: [-90, 15, 0] }]
                }
              ]
            }
          : tr
      )
    }
    const enc = encodeBedrockAnimation([editedClip], { preserveJsonc: true, rawText: raw })
    expect(enc.text).toContain('// 战斗剪辑注释')
    expect(enc.text).toContain('// 未修改骨骼注释')
    expect(enc.text).toContain('"loop": false')
    expect(enc.text).toContain('"override_previous_animation": true')
    expect(enc.text).toContain(
      '"anim_time_update": "query.anim_time + query.delta_time * v.hitstop_scale"'
    )
    expect(enc.text).toContain('"blend_weight": 1')
    expect(enc.text).toContain('"custom_designer_note"')
    expect(enc.text).toContain('"animation_length": 0.8')

    // 即使不走 preserveJsonc 也能完整输出 extraFields 与全部顶层字段
    const fullEnc = encodeBedrockAnimation([editedClip], { preserveJsonc: false })
    const parsed = JSON.parse(fullEnc.text) as {
      animations: { 'animation.blade.slash': Record<string, unknown> }
    }
    const outClip = parsed.animations['animation.blade.slash']
    expect(outClip['override_previous_animation']).toBe(true)
    expect(outClip['anim_time_update']).toBe('query.anim_time + query.delta_time * v.hitstop_scale')
    expect(outClip['custom_designer_note']).toEqual({ tier: 'heavy', cancelable: true })
  })

  it('bedrockRuntimeCompat=true 将 bezier 重采样为 linear、step 导出 pre/post 且降级孤立 catmullrom', () => {
    const mixedClip: AnimationClip = {
      id: 'mixed',
      name: 'animation.mixed.runtime',
      loop: 'once',
      override: true,
      length: 1.0,
      snapping: 24,
      animTimeUpdate: 'query.anim_time + query.delta_time',
      effects: [],
      tracks: [
        {
          boneName: 'rightArm',
          channel: 'rotation',
          keyframes: [
            {
              id: 'b0',
              time: 0,
              interpolation: 'bezier',
              uniform: false,
              dataPoints: [{ pre: [0, 0, 0] }],
              bezierRightTime: [0.05, 0.05, 0.05],
              bezierRightValue: [75, 0, 0]
            },
            {
              id: 'b1',
              time: 0.5,
              interpolation: 'bezier',
              uniform: false,
              dataPoints: [{ pre: [90, 0, 0] }],
              bezierLeftTime: [-0.05, -0.05, -0.05],
              bezierLeftValue: [-5, 0, 0]
            }
          ]
        },
        {
          boneName: 'leftArm',
          channel: 'rotation',
          keyframes: [
            {
              id: 's0',
              time: 0,
              interpolation: 'step',
              uniform: false,
              dataPoints: [{ pre: [0, 0, 0] }]
            },
            {
              id: 's1',
              time: 0.25,
              interpolation: 'linear',
              uniform: false,
              dataPoints: [{ pre: [45, 0, 0] }]
            }
          ]
        },
        {
          boneName: 'head',
          channel: 'rotation',
          keyframes: [
            {
              id: 'c0',
              time: 0,
              interpolation: 'linear',
              uniform: false,
              dataPoints: [{ pre: [0, 0, 0] }]
            },
            {
              id: 'c1',
              time: 0.3,
              interpolation: 'catmullrom',
              uniform: false,
              dataPoints: [{ pre: [20, 0, 0] }]
            },
            {
              id: 'c2',
              time: 0.6,
              interpolation: 'linear',
              uniform: false,
              dataPoints: [{ pre: [0, 0, 0] }]
            }
          ]
        },
        {
          boneName: 'body',
          channel: 'rotation',
          keyframes: [
            {
              id: 'sm0',
              time: 0,
              interpolation: 'catmullrom',
              uniform: false,
              dataPoints: [{ pre: [0, 0, 0] }]
            },
            {
              id: 'sm1',
              time: 0.3,
              interpolation: 'catmullrom',
              uniform: false,
              dataPoints: [{ pre: [15, 0, 0] }]
            },
            {
              id: 'sm2',
              time: 0.6,
              interpolation: 'catmullrom',
              uniform: false,
              dataPoints: [{ pre: [0, 0, 0] }]
            }
          ]
        }
      ]
    }
    const enc = encodeBedrockAnimation([mixedClip], {
      preserveJsonc: false,
      bedrockRuntimeCompat: true
    })
    expect(enc.text).not.toContain('"lerp_mode": "bezier"')
    expect(enc.text).not.toContain('"lerp_mode": "step"')
    expect(enc.text).not.toContain('bezier_right_value')
    expect(enc.diagnostics.some((d) => d.code === 'bedrock_bezier_baked_to_linear')).toBe(true)
    expect(enc.diagnostics.some((d) => d.code === 'bedrock_isolated_catmullrom_linearized')).toBe(
      true
    )

    const parsed = JSON.parse(enc.text) as {
      animations: {
        'animation.mixed.runtime': {
          bones: {
            rightArm: { rotation: Record<string, unknown> }
            leftArm: { rotation: Record<string, unknown> }
            head: { rotation: Record<string, unknown> }
            body: { rotation: Record<string, unknown> }
          }
        }
      }
    }
    const bones = parsed.animations['animation.mixed.runtime'].bones
    // Bezier 曲线段被抽稀烘焙为多个标准 linear 关键帧，且采样误差在 0.35° 内
    expect(Object.keys(bones.rightArm.rotation).length).toBeGreaterThan(2)
    const bakedDec = decodeBedrockAnimation(enc.text).animations[0]!
    for (const t of [0.05, 0.15, 0.25, 0.4]) {
      const origRot = evaluateClipPose(mixedClip, t).get('rightArm')?.rotationDeg?.[0] ?? 0
      const bakedRot = evaluateClipPose(bakedDec, t).get('rightArm')?.rotationDeg?.[0] ?? 0
      expect(Math.abs(origRot - bakedRot)).toBeLessThan(0.35)
    }
    // Step 帧导出为 Bedrock 原生 { pre, post }
    expect(bones.leftArm.rotation['0.25']).toEqual({ pre: [0, 0, 0], post: [-45, 0, 0] })
    // 孤立单帧 catmullrom 已降级为 linear，连续 catmullrom 保留
    expect(bones.head.rotation['0.3']).toEqual([-20, 0, 0])
    expect(bones.body.rotation['0.3']).toEqual({ post: [-15, 0, 0], lerp_mode: 'catmullrom' })
  })

  it('自定义 25 骨真实 .geo.json 在 target=bedrock 校验下不误报 bedrock_6 弯折扁平化', () => {
    const custom25Geo = decodeBedrockGeo(
      JSON.stringify({
        format_version: '1.12.0',
        'minecraft:geometry': [
          {
            description: {
              identifier: 'geometry.custom_bend',
              texture_width: 64,
              texture_height: 64
            },
            bones: [
              { name: 'root', pivot: [0, 0, 0] },
              { name: 'waist', parent: 'root', pivot: [0, 12, 0] },
              { name: 'body', parent: 'waist', pivot: [0, 12, 0] },
              { name: 'rightArm', parent: 'body', pivot: [-5, 22, 0] },
              { name: 'rightForearm', parent: 'rightArm', pivot: [-5, 17, 0] },
              { name: 'leftArm', parent: 'body', pivot: [5, 22, 0] },
              { name: 'leftForearm', parent: 'leftArm', pivot: [5, 17, 0] },
              { name: 'rightLeg', parent: 'root', pivot: [-2, 12, 0] },
              { name: 'rightShin', parent: 'rightLeg', pivot: [-2, 6, 0] },
              { name: 'leftLeg', parent: 'root', pivot: [2, 12, 0] },
              { name: 'leftShin', parent: 'leftLeg', pivot: [2, 6, 0] }
            ]
          }
        ]
      })
    ).document

    const clip: AnimationClip = {
      id: 'bend_clip',
      name: 'animation.custom.combo',
      loop: 'once',
      override: true,
      length: 0.5,
      snapping: 24,
      effects: [],
      tracks: ['waist', 'rightForearm', 'leftForearm', 'rightShin', 'leftShin'].map((boneName) => ({
        boneName,
        channel: 'rotation' as const,
        keyframes: [
          {
            id: `k_${boneName}`,
            time: 0.25,
            interpolation: 'linear' as const,
            uniform: false,
            dataPoints: [{ pre: [40, 0, 0] }]
          }
        ]
      }))
    }
    const realDiag = diagnoseClipExportCompatibility(clip, 'bedrock', custom25Geo)
    expect(realDiag.filter((d) => d.code.startsWith('bedrock_6_'))).toEqual([])

    const explicitVanilla6 = diagnoseClipExportCompatibility(clip, 'bedrock_6', custom25Geo)
    expect(explicitVanilla6.some((d) => d.code === 'bedrock_6_bend_flattened')).toBe(true)
    expect(explicitVanilla6.some((d) => d.code === 'bedrock_6_split_torso_unsupported')).toBe(true)
  })

  it('bezier 重采样遵守 8ms 最小步长下限，极窄区间（3ms）不生成亚毫秒过密帧', () => {
    const narrowClip: AnimationClip = {
      id: 'narrow_bz',
      name: 'animation.bezier.narrow',
      loop: 'once',
      override: false,
      length: 0.5,
      snapping: 24,
      effects: [],
      tracks: [
        {
          boneName: 'rightArm',
          channel: 'rotation',
          keyframes: [
            {
              id: 'n0',
              time: 0.2,
              interpolation: 'bezier',
              uniform: false,
              dataPoints: [{ pre: [0, 0, 0] }],
              bezierRightTime: [0.001, 0.001, 0.001],
              bezierRightValue: [50, 0, 0]
            },
            {
              id: 'n1',
              time: 0.203,
              interpolation: 'bezier',
              uniform: false,
              dataPoints: [{ pre: [60, 0, 0] }],
              bezierLeftTime: [-0.001, -0.001, -0.001],
              bezierLeftValue: [-5, 0, 0]
            },
            {
              id: 'n2',
              time: 0.5,
              interpolation: 'bezier',
              uniform: false,
              dataPoints: [{ pre: [0, 0, 0] }],
              bezierLeftTime: [-0.05, -0.05, -0.05],
              bezierLeftValue: [10, 0, 0]
            }
          ]
        }
      ]
    }
    const enc = encodeBedrockAnimation([narrowClip], {
      preserveJsonc: false,
      bedrockRuntimeCompat: true
    })
    const parsed = JSON.parse(enc.text) as {
      animations: {
        'animation.bezier.narrow': { bones: { rightArm: { rotation: Record<string, unknown> } } }
      }
    }
    const times = Object.keys(parsed.animations['animation.bezier.narrow'].bones.rightArm.rotation)
      .map(Number)
      .sort((a, b) => a - b)
    // 0.200..0.203 间不得插入任何亚毫秒帧
    const betweenNarrow = times.filter((t) => t > 0.2 + 1e-6 && t < 0.203 - 1e-6)
    expect(betweenNarrow).toEqual([])
    // 0.203..0.500 宽区间内所有相邻重采样帧间隔均 >= 0.008s
    const wideTimes = times.filter((t) => t >= 0.203 - 1e-6)
    for (let i = 1; i < wideTimes.length; i++) {
      expect((wideTimes[i] ?? 0) - (wideTimes[i - 1] ?? 0)).toBeGreaterThanOrEqual(0.0079)
    }
  })
})
