import { describe, expect, it } from 'vitest'
import {
  buildCubeGeometryData,
  buildProceduralPlayerRigDocument,
  createEmptySceneDocument,
  decodeBedrockGeo,
  diagnoseClipBoneMatch,
  hasRenderableSceneNodes,
  type AnimationClip,
  type CubeNode
} from '../index'

function getCubeSizeX(cube: CubeNode): number {
  return cube.to[0] - cube.from[0]
}

describe('player-rig & hasRenderableSceneNodes', () => {
  it('detects empty vs non-empty scene documents accurately', () => {
    expect(hasRenderableSceneNodes(null)).toBe(false)
    expect(hasRenderableSceneNodes(createEmptySceneDocument())).toBe(false)
    expect(hasRenderableSceneNodes(buildProceduralPlayerRigDocument('steve'))).toBe(true)
  })

  it('builds 6-bone Steve and Alex procedural rigs with handheld bones and valid Box UVs', () => {
    const steve = buildProceduralPlayerRigDocument('steve')
    const alex = buildProceduralPlayerRigDocument('alex')

    expect(steve.modelIdentifier).toBe('geometry.humanoid.custom')
    expect(alex.modelIdentifier).toBe('geometry.humanoid.customSlim')
    expect(steve.rootNodes).toEqual([
      'bone:head',
      'bone:body',
      'bone:rightArm',
      'bone:leftArm',
      'bone:rightLeg',
      'bone:leftLeg'
    ])

    const rightItem = steve.nodes['bone:rightItem']
    const leftItem = steve.nodes['bone:leftItem']
    expect(rightItem?.kind).toBe('group')
    expect(rightItem?.parentId).toBe('bone:rightArm')
    expect(leftItem?.kind).toBe('group')
    expect(leftItem?.parentId).toBe('bone:leftArm')

    const steveArm = steve.nodes['cube:rightArm'] as CubeNode
    const alexArm = alex.nodes['cube:rightArm'] as CubeNode
    expect(getCubeSizeX(steveArm)).toBe(4)
    expect(getCubeSizeX(alexArm)).toBe(3)

    expect(steve.textures).toHaveLength(1)
    expect(steve.textures[0]?.id).toBe('vanilla_player_skin')
    expect(steve.textures[0]?.width).toBe(64)
    expect(steve.textures[0]?.height).toBe(64)

    for (const node of Object.values(steve.nodes)) {
      if (node.kind !== 'cube') continue
      const geom = buildCubeGeometryData(node, { textureWidth: 64, textureHeight: 64 })
      expect(geom.positions.length).toBe(72)
      for (const uv of geom.uvs) {
        expect(uv).toBeGreaterThanOrEqual(0)
        expect(uv).toBeLessThanOrEqual(1)
      }
    }
  })

  it('matches standard 6-bone player animation tracks 100%', () => {
    const rig = buildProceduralPlayerRigDocument('alex')
    const clip: AnimationClip = {
      id: 'walk',
      name: 'animation.player.walk',
      loop: 'loop',
      override: false,
      length: 1,
      snapping: 20,
      tracks: ['head', 'body', 'rightArm', 'leftArm', 'rightLeg', 'leftLeg'].map((boneName) => ({
        boneName,
        channel: 'rotation',
        keyframes: []
      })),
      effects: []
    }
    const diag = diagnoseClipBoneMatch(rig, clip)
    expect(diag.matchedCount).toBe(6)
    expect(diag.exactCount).toBe(6)
    expect(diag.missingCount).toBe(0)
  })

  it('selects inherited 1.8.0 customSlim entry over earlier custom entry when geometryIdentifier is set', () => {
    const multiLegacy180 = JSON.stringify({
      format_version: '1.8.0',
      'geometry.humanoid.custom': {
        texturewidth: 64,
        textureheight: 64,
        bones: ['head', 'body', 'rightArm', 'leftArm', 'rightLeg', 'leftLeg'].map((name) => ({
          name,
          pivot: [0, 12, 0],
          cubes: [{ origin: [-2, 0, -2], size: [4, 12, 4], uv: [0, 0] }]
        }))
      },
      'geometry.humanoid.customSlim:geometry.humanoid.custom': {
        texturewidth: 64,
        textureheight: 64,
        bones: [{ name: 'rightArm', pivot: [-5, 21.5, 0] }]
      }
    })

    const slimRes = decodeBedrockGeo(multiLegacy180, {
      geometryIdentifier: 'geometry.humanoid.customSlim'
    })
    expect(slimRes.document.modelIdentifier).toBe(
      'geometry.humanoid.customSlim:geometry.humanoid.custom'
    )
    const slimBones = Object.values(slimRes.document.nodes).filter((n) => n.kind === 'group')
    const slimCubes = Object.values(slimRes.document.nodes).filter((n) => n.kind === 'cube')
    expect(slimBones.length).toBeLessThan(6)
    expect(slimCubes.length).toBe(0)

    const steveRes = decodeBedrockGeo(multiLegacy180, {
      geometryIdentifier: 'geometry.humanoid.custom'
    })
    expect(steveRes.document.modelIdentifier).toBe('geometry.humanoid.custom')
    const steveCubes = Object.values(steveRes.document.nodes).filter((n) => n.kind === 'cube')
    expect(steveCubes.length).toBe(6)

    const missingRes = decodeBedrockGeo(multiLegacy180, {
      geometryIdentifier: 'geometry.nonexistent'
    })
    expect(hasRenderableSceneNodes(missingRes.document)).toBe(false)
  })
})
