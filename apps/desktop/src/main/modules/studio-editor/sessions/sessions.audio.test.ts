/** 项目音频读取、扫描、本地导入与安全边界单测：白名单格式、16 MB 上限、符号链接防护与 IPC .strict() 校验。 */
import {
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createJsonUiEngineHost } from '@etrnex-studio/jsonui-engine'
import { fail, isOk, ok, type Result } from '@workbench/shared'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ClipAudioBinding } from '../../../../shared/dto/studio-editor'
import { STUDIO_EDITOR_CHANNELS } from '../../../../shared/ipc/areas/studio-editor'
import type { FileWatcherPort } from '../../../infra/file-watcher'
import type { EditorWindowsPort } from '../../../windows/editor-windows'
import { studioEditorRoutes } from '../studio-editor.ipc'
import { createStudioEditorService } from '../studio-editor.service'

const tempRoots: string[] = []

function makeFixture() {
  const root = mkdtempSync(join(tmpdir(), 'nw-audio-'))
  tempRoots.push(root)
  const dir = join(root, 'proj')
  const outside = join(root, 'outside')
  const rp = join(dir, 'resource_pack')
  mkdirSync(outside, { recursive: true })
  mkdirSync(join(rp, 'sounds', 'combat'), { recursive: true })

  const wavPath = join(rp, 'sounds', 'swing.wav')
  writeFileSync(wavPath, Buffer.from([0x52, 0x49, 0x46, 0x46, 0x00, 0x00, 0x00, 0x00]))
  const oggPath = join(rp, 'sounds', 'combat', 'slash.ogg')
  writeFileSync(oggPath, Buffer.from('OggS-stub'))
  const mp3Path = join(rp, 'sounds', 'step.mp3')
  writeFileSync(mp3Path, Buffer.from([0x49, 0x44, 0x33, 0x03]))
  const txtPath = join(rp, 'sounds', 'notes.txt')
  writeFileSync(txtPath, 'not audio')
  const bigPath = join(rp, 'sounds', 'huge.wav')
  writeFileSync(bigPath, Buffer.alloc(16 * 1024 * 1024 + 1))
  const outAudio = join(outside, 'secret.ogg')
  writeFileSync(outAudio, Buffer.from('OggS-secret'))

  return {
    id: 'proj_audio',
    name: 'AudioProj',
    dir,
    outside,
    rp,
    wavPath,
    oggPath,
    mp3Path,
    txtPath,
    bigPath,
    outAudio
  }
}

function makeService(
  fx: ReturnType<typeof makeFixture>,
  opts?: {
    readonly pickAudioFile?: (
      windowId?: string
    ) => Promise<Result<{ readonly name: string; readonly bytes: Uint8Array }>>
  }
) {
  const host = createJsonUiEngineHost()
  const selfWrites: string[] = []
  const sent: { readonly windowId: string; readonly channel: string; readonly payload: unknown }[] =
    []
  const windows: EditorWindowsPort = {
    open: () => undefined,
    focus: () => true,
    close: () => undefined,
    send: (windowId, channel, payload) => {
      sent.push({ windowId, channel, payload })
      return true
    },
    onClosed: () => () => undefined,
    setDirtyChecker: () => undefined,
    closeAll: () => undefined
  }
  const watcher: FileWatcherPort = {
    watchDir: () => () => undefined,
    markSelfWrite: (fp) => selfWrites.push(fp),
    dispose: () => undefined
  }
  const service = createStudioEditorService({
    windows,
    worker: {
      renderScene: async (o) => host.renderScene(o),
      invalidatePack: async (root) => host.invalidatePack(root),
      dispose: () => undefined
    },
    watcher,
    projectOf: async () =>
      ok({
        id: fx.id,
        name: fx.name,
        dir: fx.dir,
        packs: [{ kind: 'resource' as const, path: fx.rp, name: 'RP' }]
      }),
    currentDevPackPath: async () => null,
    openPath: async () => undefined,
    revealPath: () => undefined,
    pickAudioFile: opts?.pickAudioFile,
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }
  })
  return { service, selfWrites, sent }
}

function tryCreateDirLink(target: string, linkPath: string): boolean {
  try {
    symlinkSync(target, linkPath, process.platform === 'win32' ? 'junction' : 'dir')
    return true
  } catch {
    return false
  }
}

function makeBaseSidecar() {
  return {
    version: 1 as const,
    sourceKind: 'builtin' as const,
    modelKey: 'builtin:steve',
    rigMeta: {
      version: 1 as const,
      skeletonKind: 'humanoid_6' as const,
      boneRoles: { root: 'root' as const },
      ikChains: [],
      jointLimits: {},
      massOverrides: {},
      fulcrumSensitivity: 0.5
    }
  }
}

afterEach(() => {
  while (tempRoots.length > 0) rmSync(tempRoots.pop()!, { recursive: true, force: true })
})

describe('readProjectAudioOp & IPC 路由', () => {
  it('允许读取项目内 .wav/.ogg/.mp3 并返回 Uint8Array 视图与对应 MIME', async () => {
    const fx = makeFixture()
    const { service } = makeService(fx)

    const wavRes = await service.readProjectAudio({
      projectId: fx.id,
      filePath: 'resource_pack/sounds/swing.wav'
    })
    expect(isOk(wavRes)).toBe(true)
    if (isOk(wavRes)) {
      expect(wavRes.value.mimeType).toBe('audio/wav')
      expect(wavRes.value.bytes).toBeInstanceOf(Uint8Array)
      expect(wavRes.value.bytes[0]).toBe(0x52)
    }

    const oggRes = await service.readProjectAudio({ projectId: fx.id, filePath: fx.oggPath })
    expect(isOk(oggRes)).toBe(true)
    if (isOk(oggRes)) expect(oggRes.value.mimeType).toBe('audio/ogg')

    const mp3Res = await service.readProjectAudio({ projectId: fx.id, filePath: fx.mp3Path })
    expect(isOk(mp3Res)).toBe(true)
    if (isOk(mp3Res)) expect(mp3Res.value.mimeType).toBe('audio/mpeg')
  })

  it('拦截不支持扩展名、超过 16 MB 的音频、路径越界与符号链接逃逸', async () => {
    const fx = makeFixture()
    const { service } = makeService(fx)

    const badExt = await service.readProjectAudio({ projectId: fx.id, filePath: fx.txtPath })
    expect(isOk(badExt)).toBe(false)
    if (!isOk(badExt)) expect(badExt.code).toBe('editor_audio_unsupported_format')

    const tooBig = await service.readProjectAudio({ projectId: fx.id, filePath: fx.bigPath })
    expect(isOk(tooBig)).toBe(false)
    if (!isOk(tooBig)) expect(tooBig.code).toBe('editor_audio_too_large')

    const outside = await service.readProjectAudio({ projectId: fx.id, filePath: fx.outAudio })
    expect(isOk(outside)).toBe(false)
    if (!isOk(outside)) expect(outside.code).toBe('editor_file_outside_project')

    const linkDir = join(fx.rp, 'sounds', 'escape_audio')
    if (tryCreateDirLink(fx.outside, linkDir)) {
      const viaLink = await service.readProjectAudio({
        projectId: fx.id,
        filePath: join(linkDir, 'secret.ogg')
      })
      expect(isOk(viaLink)).toBe(false)
      if (!isOk(viaLink)) expect(viaLink.code).toBe('editor_file_outside_project')
    }
  })

  it('校验 IPC .strict() schema 并注册音频与物理/音轨 sidecar 通道字段', () => {
    expect(STUDIO_EDITOR_CHANNELS).toContain('studio-editor:read-project-audio')
    expect(STUDIO_EDITOR_CHANNELS).toContain('studio-editor:list-project-audio')
    expect(STUDIO_EDITOR_CHANNELS).toContain('studio-editor:import-project-audio')

    const fx = makeFixture()
    const { service } = makeService(fx)
    const routes = new Map(studioEditorRoutes(service).map((r) => [r.channel, r.schema]))

    const readSchema = routes.get('studio-editor:read-project-audio')!
    expect(
      readSchema.safeParse({ projectId: fx.id, filePath: 'a.wav', unexpected: 1 }).success
    ).toBe(false)

    const listSchema = routes.get('studio-editor:list-project-audio')!
    expect(listSchema.safeParse({ projectId: fx.id }).success).toBe(true)
    expect(listSchema.safeParse({ projectId: fx.id, extra: true }).success).toBe(false)

    const importSchema = routes.get('studio-editor:import-project-audio')!
    expect(
      importSchema.safeParse({
        projectId: fx.id,
        windowId: 'win_1',
        targetSubDir: 'combat',
        soundEventName: 'combat.hero.slash'
      }).success
    ).toBe(true)
    expect(
      importSchema.safeParse({
        projectId: fx.id,
        sourcePath: 'C:/audio/slash.ogg'
      }).success
    ).toBe(false)
    expect(
      importSchema.safeParse({ projectId: fx.id, soundEventName: 'bad event name!' }).success
    ).toBe(false)
    expect(importSchema.safeParse({ projectId: fx.id, soundEventName: '__proto__' }).success).toBe(
      false
    )
    expect(importSchema.safeParse({ projectId: fx.id, unknownField: 1 }).success).toBe(false)

    const rigSaveSchema = routes.get('studio-editor:rig-meta-save')!
    const validSidecar = makeBaseSidecar()
    expect(
      rigSaveSchema.safeParse({
        projectId: fx.id,
        sourceKey: { kind: 'builtin', variant: 'steve' },
        sidecar: {
          ...validSidecar,
          rigMeta: {
            ...validSidecar.rigMeta,
            physicsCollider: {
              halfExtents: [4, 6, 4],
              offset: [0, 6, 0],
              restitution: 0.35,
              friction: 0.8,
              linearDamping: 0.1,
              angularDamping: 0.2,
              density: 1.0
            },
            secondaryChains: [
              {
                id: 'cape_chain',
                rootBoneName: 'cape',
                boneNames: ['cape', 'cape_tip'],
                stiffness: 0.6,
                damping: 0.3,
                gravityScale: 1.0,
                windVec: [0, 0, -2],
                dragFactor: 0.25,
                maxAngleDeg: 45
              }
            ]
          },
          audioTrackByClip: {
            'animation.steve.slash': {
              filePath: 'resource_pack/sounds/combat/slash.ogg',
              offsetSec: 0.12,
              volume: 0.85,
              muted: false
            } satisfies ClipAudioBinding
          }
        }
      }).success
    ).toBe(true)

    expect(
      rigSaveSchema.safeParse({
        projectId: fx.id,
        sourceKey: { kind: 'builtin', variant: 'steve' },
        sidecar: {
          ...validSidecar,
          audioTrackByClip: JSON.parse(
            '{"__proto__":{"filePath":"sounds/a.ogg","offsetSec":0,"volume":1,"muted":false}}'
          )
        }
      }).success
    ).toBe(false)
  })
})

describe('listProjectAudioOp 扫描与符号链接过滤', () => {
  it('列出 sounds/ 下的合法音频，跳过非音频、超大文件及外部符号链接并映射 sound_definitions', async () => {
    const fx = makeFixture()
    writeFileSync(
      join(fx.rp, 'sounds', 'sound_definitions.json'),
      JSON.stringify({
        format_version: '1.14.0',
        sound_definitions: {
          'hero.slash.event': {
            category: 'player',
            sounds: ['sounds/combat/slash']
          }
        }
      }),
      'utf8'
    )
    const linkDir = join(fx.rp, 'sounds', 'escaped_dir')
    tryCreateDirLink(fx.outside, linkDir)

    const { service } = makeService(fx)
    const res = await service.listProjectAudio(fx.id)
    expect(isOk(res)).toBe(true)
    if (!isOk(res)) return

    expect(res.value.resourcePackRoot).toBe(fx.rp)
    const paths = res.value.entries.map((e) => e.filePath)
    expect(paths).toEqual([
      'resource_pack/sounds/combat/slash.ogg',
      'resource_pack/sounds/step.mp3',
      'resource_pack/sounds/swing.wav'
    ])
    const slash = res.value.entries.find((e) => e.filePath.endsWith('slash.ogg'))
    expect(slash?.resourceKey).toBe('hero.slash.event')
    expect(slash?.ext).toBe('.ogg')

    const swing = res.value.entries.find((e) => e.filePath.endsWith('swing.wav'))
    expect(swing?.resourceKey).toBe('swing')
    expect(swing?.sizeBytes).toBe(8)
  })
})

describe('importProjectAudioOp 本地导入、登记与安全校验', () => {
  it('将 pickAudioFile 选择的音频原子复制到 sounds/<targetSubDir>、登记 sound_definitions 并支持再次列出与读取', async () => {
    const fx = makeFixture()
    writeFileSync(
      join(fx.rp, 'sounds', 'sound_definitions.json'),
      JSON.stringify({
        format_version: '1.14.0',
        sound_definitions: {
          'ambient.wind': { category: 'ambient', sounds: ['sounds/ambient/wind'] }
        }
      }),
      'utf8'
    )
    const secretBytes = new Uint8Array(Buffer.from('OggS-secret'))
    const pickAudioFile = vi.fn(async () => ok({ name: 'secret.ogg', bytes: secretBytes }))
    const { service, selfWrites, sent } = makeService(fx, { pickAudioFile })

    const winRes = await service.openProject({ projectId: fx.id })
    expect(isOk(winRes)).toBe(true)

    const imported = await service.importProjectAudio({
      projectId: fx.id,
      windowId: 'win_1',
      targetSubDir: 'custom/boss',
      soundEventName: 'boss.roar'
    })
    expect(isOk(imported)).toBe(true)
    if (!isOk(imported)) return

    expect(imported.value.soundEventRegistered).toBe('boss.roar')
    expect(imported.value.entry.filePath).toBe('resource_pack/sounds/custom/boss/secret.ogg')
    expect(imported.value.entry.ext).toBe('.ogg')
    expect(imported.value.entry.sizeBytes).toBe(Buffer.byteLength('OggS-secret'))

    const destAbs = join(fx.rp, 'sounds', 'custom', 'boss', 'secret.ogg')
    const defsAbs = join(fx.rp, 'sounds', 'sound_definitions.json')
    expect(existsSync(destAbs)).toBe(true)
    expect(selfWrites).toContain(destAbs)
    expect(selfWrites).toContain(defsAbs)
    expect(sent.some((m) => m.channel === 'studio-editor:window-changed')).toBe(true)

    const defsJson = JSON.parse(readFileSync(defsAbs, 'utf8')) as {
      sound_definitions: Record<string, { sounds: string[] }>
    }
    expect(defsJson.sound_definitions['ambient.wind']?.sounds).toEqual(['sounds/ambient/wind'])
    expect(defsJson.sound_definitions['boss.roar']?.sounds).toEqual(['sounds/custom/boss/secret'])

    const listed = await service.listProjectAudio(fx.id)
    expect(isOk(listed)).toBe(true)
    if (isOk(listed)) {
      expect(listed.value.entries.some((e) => e.filePath === imported.value.entry.filePath)).toBe(
        true
      )
    }

    const readBack = await service.readProjectAudio({
      projectId: fx.id,
      filePath: imported.value.entry.filePath
    })
    expect(isOk(readBack)).toBe(true)
    if (isOk(readBack)) {
      expect(Buffer.from(readBack.value.bytes).toString('utf8')).toBe('OggS-secret')
    }

    // 同名文件再次导入自动避让，不覆盖既有音频
    const duplicate = await service.importProjectAudio({
      projectId: fx.id,
      targetSubDir: 'custom/boss'
    })
    expect(isOk(duplicate)).toBe(true)
    if (isOk(duplicate)) {
      expect(duplicate.value.entry.filePath).toBe('resource_pack/sounds/custom/boss/secret_1.ogg')
      expect(duplicate.value.soundEventRegistered).toBeNull()
    }
  })

  it('支持 JSONC 注释/尾逗号、保留迁移旧版扁平 sound_definitions 并正确匹配含点文件名 hit.v2.ogg', async () => {
    const fx = makeFixture()
    const dottedOgg = join(fx.rp, 'sounds', 'combat', 'hit.v2.ogg')
    writeFileSync(dottedOgg, Buffer.from('OggS-v2'))
    const defsAbs = join(fx.rp, 'sounds', 'sound_definitions.json')
    writeFileSync(
      defsAbs,
      `{
        // 旧版扁平格式与尾逗号
        "legacy.hit.v2": {
          "category": "player",
          "sounds": ["sounds/combat/hit.v2",],
        },
        /* 多行注释 */
        "legacy.slash": {
          "sounds": ["sounds/combat/slash"],
        },
      }`,
      'utf8'
    )
    const pickAudioFile = vi.fn(async () =>
      ok({ name: 'boss.v2.ogg', bytes: new Uint8Array(Buffer.from('OggS-boss-v2')) })
    )
    const { service } = makeService(fx, { pickAudioFile })

    const listedBefore = await service.listProjectAudio(fx.id)
    expect(isOk(listedBefore)).toBe(true)
    if (isOk(listedBefore)) {
      const hitV2 = listedBefore.value.entries.find((e) => e.filePath.endsWith('hit.v2.ogg'))
      expect(hitV2?.resourceKey).toBe('legacy.hit.v2')
    }

    const imported = await service.importProjectAudio({
      projectId: fx.id,
      targetSubDir: 'combat',
      soundEventName: 'combat.boss.v2'
    })
    expect(isOk(imported)).toBe(true)

    const defsJson = JSON.parse(readFileSync(defsAbs, 'utf8')) as {
      sound_definitions: Record<string, { sounds: string[] }>
    }
    expect(defsJson.sound_definitions['legacy.hit.v2']?.sounds).toEqual(['sounds/combat/hit.v2'])
    expect(defsJson.sound_definitions['legacy.slash']?.sounds).toEqual(['sounds/combat/slash'])
    expect(defsJson.sound_definitions['combat.boss.v2']?.sounds).toEqual(['sounds/combat/boss.v2'])

    const listedAfter = await service.listProjectAudio(fx.id)
    expect(isOk(listedAfter)).toBe(true)
    if (isOk(listedAfter)) {
      const bossV2 = listedAfter.value.entries.find((e) => e.filePath.endsWith('boss.v2.ogg'))
      expect(bossV2?.resourceKey).toBe('combat.boss.v2')
    }
  })

  it('调用 pickAudioFile 端口并在取消、非法文件或注册失败时返回错误且回滚已复制音频', async () => {
    const fx = makeFixture()
    const pickMock = vi
      .fn<
        (
          windowId?: string
        ) => Promise<Result<{ readonly name: string; readonly bytes: Uint8Array }>>
      >()
      .mockResolvedValueOnce(fail('invalid', '已取消', { code: 'cancelled' }))
      .mockResolvedValueOnce(
        ok({ name: 'picked_hit.wav', bytes: new Uint8Array([0x52, 0x49, 0x46, 0x46]) })
      )

    const { service } = makeService(fx, { pickAudioFile: pickMock })

    const cancelledRes = await service.importProjectAudio({
      projectId: fx.id,
      windowId: 'win_audio'
    })
    expect(isOk(cancelledRes)).toBe(false)
    if (!isOk(cancelledRes)) expect(cancelledRes.code).toBe('cancelled')
    expect(pickMock).toHaveBeenCalledWith('win_audio')

    const pickedRes = await service.importProjectAudio({
      projectId: fx.id,
      windowId: 'win_audio'
    })
    expect(isOk(pickedRes)).toBe(true)
    if (isOk(pickedRes)) {
      expect(pickedRes.value.entry.filePath).toBe('resource_pack/sounds/custom/picked_hit.wav')
    }
  })

  it('拒绝非法扩展名、空文件、超大文件、目录穿越、符号链接逃逸、损坏的 sound_definitions 并在写回失败时回滚音频文件', async () => {
    const fx = makeFixture()
    const validBytes = new Uint8Array(Buffer.from('OggS-valid'))
    let nextPick: Result<{ readonly name: string; readonly bytes: Uint8Array }> = ok({
      name: 'secret.ogg',
      bytes: validBytes
    })
    const defsPath = join(fx.rp, 'sounds', 'sound_definitions.json')
    let corruptOnPick = false
    const { service } = makeService(fx, {
      pickAudioFile: async () => {
        if (corruptOnPick) writeFileSync(defsPath, '{ broken json', 'utf8')
        return nextPick
      }
    })

    nextPick = ok({ name: 'bad.txt', bytes: new Uint8Array(Buffer.from('text')) })
    const badExt = await service.importProjectAudio({ projectId: fx.id })
    expect(isOk(badExt)).toBe(false)
    if (!isOk(badExt)) expect(badExt.code).toBe('editor_audio_unsupported_format')

    nextPick = ok({ name: 'empty.ogg', bytes: new Uint8Array(0) })
    const emptyRes = await service.importProjectAudio({ projectId: fx.id })
    expect(isOk(emptyRes)).toBe(false)
    if (!isOk(emptyRes)) expect(emptyRes.code).toBe('editor_file_unreadable')

    nextPick = ok({ name: 'too_big.ogg', bytes: new Uint8Array(16 * 1024 * 1024 + 1) })
    const bigRes = await service.importProjectAudio({ projectId: fx.id })
    expect(isOk(bigRes)).toBe(false)
    if (!isOk(bigRes)) expect(bigRes.code).toBe('editor_audio_too_large')

    nextPick = ok({ name: 'secret.ogg', bytes: validBytes })
    for (const badSubDir of ['../outside', 'a/../../b', './dot', '/abs', 'C:\\win', 'bad\0dir']) {
      const trav = await service.importProjectAudio({
        projectId: fx.id,
        targetSubDir: badSubDir
      })
      expect(isOk(trav)).toBe(false)
      if (!isOk(trav)) expect(trav.code).toBe('editor_file_outside_project')
    }

    const escapeDir = join(fx.rp, 'sounds', 'symlink_target')
    if (tryCreateDirLink(fx.outside, escapeDir)) {
      const symRes = await service.importProjectAudio({
        projectId: fx.id,
        targetSubDir: 'symlink_target'
      })
      expect(isOk(symRes)).toBe(false)
      if (!isOk(symRes)) expect(symRes.code).toBe('editor_file_outside_project')
    }

    writeFileSync(defsPath, '{ broken json', 'utf8')
    const corruptDefs = await service.importProjectAudio({
      projectId: fx.id,
      soundEventName: 'combat.broken'
    })
    expect(isOk(corruptDefs)).toBe(false)
    if (!isOk(corruptDefs)) expect(corruptDefs.code).toBe('editor_audio_sound_defs_invalid')

    // 预检通过后若 sound_definitions 在写入阶段损坏，应回滚删除已复制的音频文件
    writeFileSync(defsPath, '{"sound_definitions":{}}', 'utf8')
    corruptOnPick = true
    nextPick = ok({ name: 'rollback_target.ogg', bytes: validBytes })
    const rollbackRes = await service.importProjectAudio({
      projectId: fx.id,
      targetSubDir: 'rollback',
      soundEventName: 'combat.rollback'
    })
    expect(isOk(rollbackRes)).toBe(false)
    if (!isOk(rollbackRes)) expect(rollbackRes.code).toBe('editor_audio_sound_defs_invalid')
    expect(existsSync(join(fx.rp, 'sounds', 'rollback', 'rollback_target.ogg'))).toBe(false)
  })
})
