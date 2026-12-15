/** AssetPackResolver、统一包对象语义分类与路径越界/符号链接防御单元测试。 */
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { ProjectEditorTarget } from '../studio-editor.ports'
import { encodeRgbaToPng } from './assets.png'
import { readImageDimensionsFromFile } from './assets.image-meta'
import { classifyPackAsset, scanProjectFiles } from './assets.scan'
import { createAssetPackResolver } from './assets.pack-resolver'

const dirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  dirs.push(dir)
  return dir
}

function makeTinyPng(r = 255, g = 0, b = 0): Buffer {
  return encodeRgbaToPng(
    new Uint8Array([r, g, b, 255, r, g, b, 255, r, g, b, 255, r, g, b, 255]),
    2,
    2
  )
}

function makeTinyTga(width = 2, height = 2): Buffer {
  const buf = Buffer.alloc(18 + width * height * 4)
  buf[2] = 2
  buf.writeUInt16LE(width, 12)
  buf.writeUInt16LE(height, 14)
  buf[16] = 32
  return buf
}

function makeJpegWithSofAfter(width: number, height: number, app1PayloadLen: number): Buffer {
  const segLen = app1PayloadLen + 2
  const sof = Buffer.from([
    0xff,
    0xc0,
    0x00,
    0x0b,
    0x08,
    (height >> 8) & 0xff,
    height & 0xff,
    (width >> 8) & 0xff,
    width & 0xff,
    0x01,
    0x01,
    0x11,
    0x00
  ])
  const app1 = Buffer.alloc(2 + segLen, 0xaa)
  app1[0] = 0xff
  app1[1] = 0xe1
  app1.writeUInt16BE(segLen, 2)
  return Buffer.concat([Buffer.from([0xff, 0xd8]), app1, sof, Buffer.from([0xff, 0xd9])])
}

afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true })
})

describe('AssetPackResolver & pack-object classification', () => {
  it('classifies behavior/resource pack objects accurately while preserving legacy category', async () => {
    const dir = makeTempDir('nw-apr-cls-')
    const rp = join(dir, 'resource_pack')
    const bp = join(dir, 'behavior_pack')
    mkdirSync(join(rp, 'ui'), { recursive: true })
    mkdirSync(join(rp, 'models', 'entity'), { recursive: true })
    mkdirSync(join(rp, 'animations'), { recursive: true })
    mkdirSync(join(rp, 'animation_controllers'), { recursive: true })
    mkdirSync(join(rp, 'entity'), { recursive: true })
    mkdirSync(join(rp, 'attachables'), { recursive: true })
    mkdirSync(join(rp, 'textures', 'ui'), { recursive: true })
    mkdirSync(join(rp, 'textures', 'entity'), { recursive: true })
    mkdirSync(join(bp, 'scripts'), { recursive: true })

    writeFileSync(join(rp, 'ui', 'hud.json'), '{"namespace":"hud"}')
    writeFileSync(join(rp, 'ui', '_ui_defs.json'), '{"ui_defs":["ui/hud.json"]}')
    writeFileSync(join(rp, 'models', 'entity', 'hero.geo.json'), '{}')
    writeFileSync(join(rp, 'animations', 'hero.animation.json'), '{}')
    writeFileSync(join(rp, 'animation_controllers', 'hero.animation_controllers.json'), '{}')
    writeFileSync(join(rp, 'entity', 'hero.entity.json'), '{}')
    writeFileSync(join(rp, 'attachables', 'sword.json'), '{}')
    writeFileSync(join(rp, 'hero.bbmodel'), '{}')
    writeFileSync(join(rp, 'textures', 'entity', 'hero.png'), makeTinyPng())
    writeFileSync(
      join(rp, 'textures', 'entity', 'hero.png.mcmeta'),
      '{"animation":{"frametime":2}}'
    )
    writeFileSync(join(rp, 'textures', 'ui', 'panel.json'), '{"nineslice_size":4}')
    writeFileSync(join(rp, 'textures', 'flipbook_textures.json'), '[]')
    writeFileSync(join(bp, 'scripts', 'main.py'), 'print("hi")\n')

    const project: ProjectEditorTarget = {
      id: 'p1',
      name: 'Demo',
      dir,
      packs: [
        { kind: 'resource', path: rp, name: 'RP' },
        { kind: 'behavior', path: bp, name: 'BP' }
      ]
    }
    const entries = await scanProjectFiles(project)
    const byName = new Map(entries.map((e) => [e.name, e]))

    expect(byName.get('hud.json')).toMatchObject({
      category: 'ui',
      assetKind: 'ui',
      packKind: 'resource',
      openableInStudio: true
    })
    expect(byName.get('_ui_defs.json')).toMatchObject({
      category: 'json',
      assetKind: 'json',
      openableInStudio: false
    })
    expect(byName.get('hero.geo.json')).toMatchObject({
      category: 'json',
      assetKind: 'model',
      openableInStudio: true
    })
    expect(byName.get('hero.animation.json')).toMatchObject({
      category: 'json',
      assetKind: 'animation',
      openableInStudio: true
    })
    expect(byName.get('hero.animation_controllers.json')).toMatchObject({
      category: 'json',
      assetKind: 'animation_controller',
      openableInStudio: true
    })
    expect(byName.get('hero.entity.json')).toMatchObject({
      category: 'json',
      assetKind: 'entity',
      openableInStudio: true
    })
    expect(byName.get('sword.json')).toMatchObject({
      category: 'json',
      assetKind: 'attachable',
      openableInStudio: true
    })
    expect(byName.get('hero.bbmodel')).toMatchObject({
      category: 'json',
      assetKind: 'bbmodel',
      openableInStudio: true
    })
    expect(byName.get('hero.png')).toMatchObject({
      category: 'texture',
      assetKind: 'texture',
      openableInStudio: true
    })
    expect(byName.get('hero.png.mcmeta')).toMatchObject({
      category: 'other',
      assetKind: 'texture_meta',
      openableInStudio: true
    })
    expect(byName.get('panel.json')).toMatchObject({
      category: 'json',
      assetKind: 'texture_meta',
      openableInStudio: true
    })
    expect(byName.get('flipbook_textures.json')).toMatchObject({
      category: 'json',
      assetKind: 'texture_meta',
      openableInStudio: true
    })
    expect(byName.get('main.py')).toMatchObject({
      category: 'script',
      assetKind: 'script',
      packKind: 'behavior',
      openableInStudio: false
    })
    expect(
      classifyPackAsset(project, join(rp, 'models', 'entity', 'hero.geo.json')).editorSubmode
    ).toBe('model')
    expect(
      classifyPackAsset(project, join(rp, 'animations', 'hero.animation.json')).editorSubmode
    ).toBe('animation')
  })

  it('resolves Bedrock stack overlays, sidecars, TGA textures, and entity/model/anim links', async () => {
    const dir = makeTempDir('nw-apr-br-')
    const rp = join(dir, 'resource_pack')
    const devPack = makeTempDir('nw-apr-dev-')
    const vanilla = join(devPack, 'data', 'resource_packs', 'vanilla')
    mkdirSync(join(rp, 'textures', 'entity'), { recursive: true })
    mkdirSync(join(rp, 'models', 'entity'), { recursive: true })
    mkdirSync(join(rp, 'animations'), { recursive: true })
    mkdirSync(join(rp, 'entity'), { recursive: true })
    mkdirSync(join(vanilla, 'textures', 'entity'), { recursive: true })

    const projectPng = makeTinyPng(10, 20, 30)
    const vanillaPng = makeTinyPng(200, 200, 200)
    writeFileSync(join(rp, 'textures', 'entity', 'knight.png'), projectPng)
    writeFileSync(
      join(rp, 'textures', 'entity', 'knight.png.mcmeta'),
      JSON.stringify({ animation: { frametime: 4 } })
    )
    writeFileSync(join(rp, 'textures', 'entity', 'cape.tga'), makeTinyTga())
    writeFileSync(join(vanilla, 'textures', 'entity', 'knight.png'), vanillaPng)
    writeFileSync(join(vanilla, 'textures', 'entity', 'alex.png'), vanillaPng)

    const modelPath = join(rp, 'models', 'entity', 'knight.geo.json')
    writeFileSync(
      modelPath,
      JSON.stringify({
        format_version: '1.12.0',
        'minecraft:geometry': [{ description: { identifier: 'geometry.knight' }, bones: [] }]
      })
    )
    writeFileSync(
      join(rp, 'animations', 'knight.animation.json'),
      JSON.stringify({ format_version: '1.8.0', animations: { 'animation.knight.idle': {} } })
    )
    const entityPath = join(rp, 'entity', 'knight.entity.json')
    writeFileSync(
      entityPath,
      JSON.stringify({
        format_version: '1.10.0',
        'minecraft:client_entity': {
          description: {
            identifier: 'demo:knight',
            textures: { default: 'textures/entity/knight' },
            geometry: { default: 'geometry.knight' },
            animations: { idle: 'animation.knight.idle' }
          }
        }
      })
    )

    const project: ProjectEditorTarget = {
      id: 'p_br',
      name: 'Bedrock',
      dir,
      packs: [{ kind: 'resource', path: rp, name: 'RP' }]
    }
    const resolver = createAssetPackResolver(project, devPack, 'bedrock')

    const knightTex = await resolver.resolveTexture('textures/entity/knight')
    expect(knightTex?.filePath).toBe(join(rp, 'textures', 'entity', 'knight.png'))
    expect(knightTex?.packKind).toBe('resource')

    const alexTex = await resolver.resolveTexture('textures/entity/alex')
    expect(alexTex?.packKind).toBe('devpack')

    const tgaTex = await resolver.resolveTexture('textures/entity/cape')
    expect(tgaTex?.filePath).toBe(join(rp, 'textures', 'entity', 'cape.tga'))

    const sidecar = await resolver.resolveTextureSidecar('textures/entity/knight')
    expect(sidecar?.kind).toBe('mcmeta')
    expect(sidecar?.text).toContain('frametime')

    expect(await resolver.resolveModel('geometry.knight')).toBe(modelPath)
    expect(await resolver.resolveAnimation('animation.knight.idle')).toBe(
      join(rp, 'animations', 'knight.animation.json')
    )
    expect(await resolver.findEntitiesForModelOrAnim(modelPath)).toEqual([entityPath])

    const projectOnly = await resolver.listPackTextures({ includeBasePacks: false })
    expect(projectOnly.map((t) => t.textureRef)).toContain('textures/entity/knight')
    expect(projectOnly.map((t) => t.textureRef)).not.toContain('textures/entity/alex')

    const withBase = await resolver.listPackTextures({ includeBasePacks: true })
    expect(withBase.map((t) => t.textureRef)).toContain('textures/entity/alex')
  })

  it('supports Java assets/<namespace>/ slot, 32-layer parent chain, and cycle termination', async () => {
    const dir = makeTempDir('nw-apr-java-')
    const modelsDir = join(dir, 'assets', 'demo', 'models', 'item')
    const texDir = join(dir, 'assets', 'demo', 'textures', 'item')
    mkdirSync(modelsDir, { recursive: true })
    mkdirSync(texDir, { recursive: true })
    writeFileSync(join(texDir, 'blade.png'), makeTinyPng())

    writeFileSync(
      join(modelsDir, 'base.json'),
      JSON.stringify({ textures: { layer0: 'demo:item/blade' } })
    )
    writeFileSync(
      join(modelsDir, 'sword.json'),
      JSON.stringify({ parent: 'demo:item/base', textures: { particle: '#layer0' } })
    )
    // 构造环路引用：cycle_a -> cycle_b -> cycle_a
    writeFileSync(join(modelsDir, 'cycle_a.json'), JSON.stringify({ parent: 'demo:item/cycle_b' }))
    writeFileSync(join(modelsDir, 'cycle_b.json'), JSON.stringify({ parent: 'demo:item/cycle_a' }))

    const project: ProjectEditorTarget = { id: 'p_java', name: 'Java', dir, packs: [] }
    const resolver = createAssetPackResolver(project, null, 'java')

    const tex = await resolver.resolveTexture('demo:item/blade')
    expect(tex?.filePath).toBe(join(texDir, 'blade.png'))

    const chain = await resolver.resolveJavaModelChain('demo:item/sword')
    expect(chain?.parentChain).toEqual(['demo:item/base'])
    expect(chain?.textures).toEqual({ layer0: 'demo:item/blade', particle: '#layer0' })

    const cyc = await resolver.resolveJavaModelChain('demo:item/cycle_a')
    expect(cyc?.parentChain).toEqual(['demo:item/cycle_b'])
  })

  it('rejects path traversal and symlinks escaping project or overlayRoots', async () => {
    const root = makeTempDir('nw-apr-sec-')
    const projDir = join(root, 'project')
    const outsideDir = join(root, 'outside')
    mkdirSync(join(projDir, 'resource_pack', 'textures'), { recursive: true })
    mkdirSync(outsideDir, { recursive: true })
    const secretFile = join(outsideDir, 'secret.png')
    writeFileSync(secretFile, makeTinyPng())

    let symlinkCreated = true
    try {
      symlinkSync(secretFile, join(projDir, 'resource_pack', 'textures', 'leak.png'))
    } catch {
      symlinkCreated = false
    }

    const project: ProjectEditorTarget = {
      id: 'p_sec',
      name: 'Sec',
      dir: projDir,
      packs: [{ kind: 'resource', path: join(projDir, 'resource_pack'), name: 'RP' }]
    }
    const resolver = createAssetPackResolver(project, null, 'bedrock')

    expect(await resolver.resolveTexture('../../outside/secret')).toBeNull()
    expect(await resolver.resolveTexture('pack://../../outside/secret')).toBeNull()
    expect(await resolver.readFileBytes(secretFile)).toBeNull()
    expect(await resolver.resolveSafeRelativePath(projDir, '../outside/secret.png')).toBeNull()
    if (symlinkCreated) {
      expect(await resolver.resolveTexture('textures/leak')).toBeNull()
    }
  })

  it('parses PNG, TGA, and JPEG dimensions via header-only/bounded prefix reads beyond 64 bytes', async () => {
    const dir = makeTempDir('nw-apr-dims-')
    const pngFile = join(dir, 'large_pad.png')
    const pngHeader = makeTinyPng()
    // 构造超过 128KB 的 PNG 文件，验证仅读前 24 字节即可正确解析尺寸
    const paddedPng = Buffer.concat([pngHeader, Buffer.alloc(128 * 1024, 0)])
    writeFileSync(pngFile, paddedPng)
    expect(await readImageDimensionsFromFile(pngFile, '.png')).toEqual({ width: 2, height: 2 })

    const tgaFile = join(dir, 'banner.tga')
    writeFileSync(tgaFile, makeTinyTga(128, 64))
    expect(await readImageDimensionsFromFile(tgaFile, '.tga')).toEqual({ width: 128, height: 64 })

    const jpgSmallOffset = join(dir, 'exif_200.jpg')
    writeFileSync(jpgSmallOffset, makeJpegWithSofAfter(320, 240, 200))
    expect(await readImageDimensionsFromFile(jpgSmallOffset, '.jpg')).toEqual({
      width: 320,
      height: 240
    })

    const jpgLargeOffset = join(dir, 'exif_6k.jpeg')
    writeFileSync(jpgLargeOffset, makeJpegWithSofAfter(640, 480, 6000))
    expect(await readImageDimensionsFromFile(jpgLargeOffset, '.jpeg')).toEqual({
      width: 640,
      height: 480
    })

    const brokenJpg = join(dir, 'broken.jpg')
    writeFileSync(brokenJpg, Buffer.from([0xff, 0xd8, 0xff, 0xd9]))
    expect(await readImageDimensionsFromFile(brokenJpg, '.jpg')).toBeNull()

    // 扩展名为 .jpg 但魔数为 PNG / TGA 时应正确兜底解析宽高
    const misnamedPngAsJpg = join(dir, 'fake_jpeg_actually_png.jpg')
    writeFileSync(misnamedPngAsJpg, encodeRgbaToPng(new Uint8Array(64 * 32 * 4).fill(255), 64, 32))
    expect(await readImageDimensionsFromFile(misnamedPngAsJpg, '.jpg')).toEqual({
      width: 64,
      height: 32
    })

    const misnamedTgaAsJpeg = join(dir, 'fake_jpeg_actually_tga.jpeg')
    writeFileSync(misnamedTgaAsJpeg, makeTinyTga(48, 24))
    expect(await readImageDimensionsFromFile(misnamedTgaAsJpeg, '.jpeg')).toEqual({
      width: 48,
      height: 24
    })
  })

  it('enforces symlink containment on resolveTextureSidecar while skipping missing sidecars cleanly', async () => {
    const root = makeTempDir('nw-apr-sidecar-sec-')
    const projDir = join(root, 'project')
    const rp = join(projDir, 'resource_pack')
    const outsideDir = join(root, 'outside')
    mkdirSync(join(rp, 'textures', 'entity'), { recursive: true })
    mkdirSync(outsideDir, { recursive: true })

    const plainTex = join(rp, 'textures', 'entity', 'no_sidecar.png')
    const validTex = join(rp, 'textures', 'entity', 'valid.png')
    const leakTex = join(rp, 'textures', 'entity', 'leak_tex.png')
    writeFileSync(plainTex, makeTinyPng())
    writeFileSync(validTex, makeTinyPng())
    writeFileSync(leakTex, makeTinyPng())
    writeFileSync(
      join(rp, 'textures', 'entity', 'valid.png.mcmeta'),
      '{"animation":{"frametime":5}}'
    )

    const outsideMcmeta = join(outsideDir, 'secret.mcmeta')
    writeFileSync(outsideMcmeta, '{"secret":true}')
    let symlinkCreated = true
    try {
      symlinkSync(outsideMcmeta, join(rp, 'textures', 'entity', 'leak_tex.png.mcmeta'))
    } catch {
      symlinkCreated = false
    }

    const project: ProjectEditorTarget = {
      id: 'p_sc',
      name: 'SidecarSec',
      dir: projDir,
      packs: [{ kind: 'resource', path: rp, name: 'RP' }]
    }
    const resolver = createAssetPackResolver(project, null, 'bedrock')

    expect(await resolver.resolveTextureSidecar(plainTex)).toBeNull()
    const validSidecar = await resolver.resolveTextureSidecar(validTex)
    expect(validSidecar?.kind).toBe('mcmeta')
    expect(validSidecar?.text).toContain('frametime')
    if (symlinkCreated) {
      expect(await resolver.resolveTextureSidecar(leakTex)).toBeNull()
    }
  })

  it('pre-filters entity files accurately and prioritizes nameHints + project packs in listPackTextures', async () => {
    const dir = makeTempDir('nw-apr-prefilter-')
    const rp = join(dir, 'resource_pack')
    const devPack = makeTempDir('nw-apr-dev2-')
    const vanilla = join(devPack, 'data', 'resource_packs', 'vanilla')
    mkdirSync(join(rp, 'models', 'entity'), { recursive: true })
    mkdirSync(join(rp, 'entity'), { recursive: true })
    mkdirSync(join(rp, 'attachables'), { recursive: true })
    mkdirSync(join(rp, 'textures', 'entity'), { recursive: true })
    mkdirSync(join(vanilla, 'textures', 'entity'), { recursive: true })

    const modelPath = join(rp, 'models', 'entity', 'blade.geo.json')
    writeFileSync(
      modelPath,
      JSON.stringify({
        format_version: '1.12.0',
        'minecraft:geometry': [{ description: { identifier: 'geometry.hero_blade' }, bones: [] }]
      })
    )
    const entMatch = join(rp, 'entity', 'hero.entity.json')
    writeFileSync(
      entMatch,
      JSON.stringify({
        'minecraft:client_entity': { description: { geometry: { default: 'geometry.hero_blade' } } }
      })
    )
    const attMatch = join(rp, 'attachables', 'hero_att.json')
    writeFileSync(
      attMatch,
      JSON.stringify({
        'minecraft:attachable': { description: { geometry: { main: 'geometry.hero_blade' } } }
      })
    )
    // 注释提及但未实际引用的实体与语法损坏的无关实体均不应命中
    writeFileSync(
      join(rp, 'entity', 'comment_only.entity.json'),
      '// geometry.hero_blade\n{"minecraft:client_entity":{"description":{"geometry":{"default":"geometry.other"}}}}'
    )
    writeFileSync(join(rp, 'entity', 'broken_unrelated.entity.json'), '{broken json')

    const tiny = makeTinyPng()
    for (let i = 0; i < 30; i++) {
      writeFileSync(
        join(rp, 'textures', 'entity', `aaa_filler_${String(i).padStart(2, '0')}.png`),
        tiny
      )
    }
    writeFileSync(join(rp, 'textures', 'entity', 'zzz_hero_blade.png'), tiny)
    writeFileSync(join(vanilla, 'textures', 'entity', 'hero_blade.png'), tiny)

    const project: ProjectEditorTarget = {
      id: 'p_hint',
      name: 'Hint',
      dir,
      packs: [{ kind: 'resource', path: rp, name: 'RP' }]
    }
    const resolver = createAssetPackResolver(project, devPack, 'bedrock')

    const refs = await resolver.findEntitiesForModelOrAnim(modelPath)
    expect(refs).toEqual([entMatch, attMatch])

    const prioritized = await resolver.listPackTextures({
      includeBasePacks: true,
      limit: 10,
      nameHints: ['hero_blade']
    })
    expect(prioritized).toHaveLength(10)
    expect(prioritized[0]?.textureRef).toBe('textures/entity/zzz_hero_blade')
    expect(prioritized[0]?.packKind).toBe('resource')
    expect(prioritized[1]?.textureRef).toBe('textures/entity/hero_blade')
    expect(prioritized[1]?.packKind).toBe('devpack')
  })
})
