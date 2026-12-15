/** 骨骼绑定元数据 Sidecar 安全持久化与单段弯折几何体导出单元测试。 */
import { createHash } from 'node:crypto'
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
import { dirname, join } from 'node:path'
import { createJsonUiEngineHost } from '@etrnex-studio/jsonui-engine'
import {
  decodeBedrockGeo,
  inferRigPhysicsMeta,
  normalizeRigMeta,
  validateRigPhysicsMeta,
  validateRigSidecarDocument,
  type RigPhysicsMeta,
  type RigSidecarDocument,
  type SingleSegmentBendConfig
} from '@workbench/mc-model-anim-engine'
import { fail, isOk, ok } from '@workbench/shared'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type {
  RigSidecarDocumentDto,
  RigSidecarSourceKey,
  SingleSegmentBendConfigDto,
  StanceBasePoseConfigDto,
  StancePoseBoneOffsetDto
} from '../../../../shared/dto/studio-editor'
import type { FileWatcherPort } from '../../../infra/file-watcher'
import type { EditorWindowsPort } from '../studio-editor.ports'
import { studioEditorRoutes } from '../studio-editor.ipc'
import { createStudioEditorService } from '../studio-editor.service'
import { resolveRigSidecarPath } from './rig-meta.store'

const dirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  dirs.push(dir)
  return dir
}

function makeGeoJson(
  bones: readonly string[] = ['root', 'body', 'head', 'rightArm', 'leftArm']
): string {
  return JSON.stringify(
    {
      format_version: '1.12.0',
      'minecraft:geometry': [
        {
          description: { identifier: 'geometry.hero', texture_width: 64, texture_height: 64 },
          bones: bones.map((name, idx) => ({
            name,
            ...(idx > 0 ? { parent: 'root' } : {}),
            pivot: [0, idx * 4, 0],
            cubes: [{ origin: [-2, 0, -2], size: [4, 12, 4], uv: [0, 0] }]
          }))
        }
      ]
    },
    null,
    2
  )
}

function makeProject() {
  const dir = makeTempDir('nw-rig-meta-')
  const rp = join(dir, 'resource_pack')
  const bp = join(dir, 'behavior_pack')
  mkdirSync(join(rp, 'models', 'entity'), { recursive: true })
  mkdirSync(bp, { recursive: true })

  const modelFile = join(rp, 'models', 'entity', 'hero.geo.json')
  writeFileSync(modelFile, makeGeoJson(), 'utf8')
  return { id: 'proj_rig', name: 'RigProj', dir, rp, bp, modelFile }
}

function makeHarness(proj: ReturnType<typeof makeProject>) {
  const host = createJsonUiEngineHost()
  const sent: { readonly windowId: string; readonly channel: string; readonly payload: unknown }[] =
    []
  const selfWrites: string[] = []
  const projectOfSpy = vi.fn(async () =>
    ok({
      id: proj.id,
      name: proj.name,
      dir: proj.dir,
      packs: [
        { kind: 'resource' as const, path: proj.rp, name: 'RP' },
        { kind: 'behavior' as const, path: proj.bp, name: 'BP' }
      ]
    })
  )

  const windows: EditorWindowsPort = {
    open: () => undefined,
    focus: () => true,
    close: () => undefined,
    send: (windowId, channel, payload) => {
      sent.push({ windowId, channel, payload })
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
      renderScene: async (opts) => host.renderScene(opts),
      invalidatePack: async (root) => host.invalidatePack(root),
      dispose: () => undefined
    },
    watcher,
    projectOf: projectOfSpy,
    currentDevPackPath: async () => null,
    openPath: async () => undefined,
    revealPath: () => undefined,
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }
  })

  return { service, sent, selfWrites, projectOfSpy }
}

function makeSampleRigMeta(overrides?: Partial<RigPhysicsMeta>): RigPhysicsMeta {
  return {
    version: 1,
    skeletonKind: 'humanoid_6',
    boneRoles: {
      root: 'root',
      body: 'spine',
      head: 'head',
      rightArm: 'arm_r',
      leftArm: 'arm_l'
    },
    ikChains: [
      {
        id: 'chain_right_arm',
        name: 'Right Arm',
        bones: ['rightArm'],
        effector: 'rightArm',
        poleVector: [0, 0, -1]
      }
    ],
    jointLimits: {
      rightArm: { min: [-90, -45, -45], max: [90, 45, 45], stiffness: 0.7 }
    },
    massOverrides: {
      head: { density: 1.2, mass: 2.5 }
    },
    fulcrumSensitivity: 0.5,
    ...overrides
  }
}

function makeSampleSidecar(
  sourceKind: RigSidecarDocument['sourceKind'],
  modelKey: string,
  extra?: Partial<RigSidecarDocument>
): RigSidecarDocument {
  return {
    version: 1,
    sourceKind,
    modelKey,
    rigMeta: makeSampleRigMeta(),
    ...extra
  }
}

function expectedHash16(modelKey: string): string {
  return createHash('sha256').update(modelKey, 'utf8').digest('hex').slice(0, 16)
}

function tryCreateDirSymlink(target: string, linkPath: string): boolean {
  mkdirSync(dirname(linkPath), { recursive: true })
  try {
    symlinkSync(target, linkPath, process.platform === 'win32' ? 'junction' : 'dir')
    return true
  } catch {
    try {
      symlinkSync(target, linkPath, 'dir')
      return true
    } catch {
      return false
    }
  }
}

afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true })
})

describe('studio-editor rig sidecar persistence & source keys', () => {
  it('saves and loads sidecars deterministically across project, builtin, and external source keys with markSelfWrite', async () => {
    const proj = makeProject()
    const { service, selfWrites } = makeHarness(proj)
    const externalHash = 'A1B2C3D4E5F60718293A4B5C6D7E8F90112233445566778899AABBCCDDEEFF00'

    const cases: {
      readonly sourceKey: RigSidecarSourceKey
      readonly expectedKind: RigSidecarDocument['sourceKind']
      readonly expectedModelKey: string
    }[] = [
      {
        sourceKey: { kind: 'project', relativePath: 'models/entity/hero.geo.json' },
        expectedKind: 'project',
        expectedModelKey: 'project:models/entity/hero.geo.json'
      },
      {
        sourceKey: { kind: 'builtin', variant: 'steve' },
        expectedKind: 'builtin',
        expectedModelKey: 'builtin:steve'
      },
      {
        sourceKey: { kind: 'builtin', variant: 'alex' },
        expectedKind: 'builtin',
        expectedModelKey: 'builtin:alex'
      },
      {
        sourceKey: { kind: 'external', contentHash: externalHash },
        expectedKind: 'external',
        expectedModelKey: `external:${externalHash.toLowerCase()}`
      }
    ]

    for (const tc of cases) {
      const expectedRel = `.mcwb/anim/${expectedHash16(tc.expectedModelKey)}.rig.json`
      const sidecar = makeSampleSidecar(tc.expectedKind, tc.expectedModelKey)

      const missing = await service.rigMetaLoad({ projectId: proj.id, sourceKey: tc.sourceKey })
      expect(isOk(missing)).toBe(true)
      if (isOk(missing)) expect(missing.value).toEqual({ found: false, sidecar: null })

      const saved = await service.rigMetaSave({
        projectId: proj.id,
        sourceKey: tc.sourceKey,
        sidecar
      })
      expect(isOk(saved)).toBe(true)
      if (!isOk(saved)) return
      expect(saved.value).toEqual({
        saved: true,
        storageMode: 'project_sidecar',
        relativePath: expectedRel
      })

      const absPath = join(proj.dir, expectedRel)
      expect(existsSync(absPath)).toBe(true)
      expect(selfWrites).toContain(absPath)

      const loaded = await service.rigMetaLoad({ projectId: proj.id, sourceKey: tc.sourceKey })
      expect(isOk(loaded)).toBe(true)
      if (isOk(loaded)) {
        expect(loaded.value.found).toBe(true)
        expect(loaded.value.sidecar).toEqual(sidecar)
      }
    }
  })

  it('falls back cleanly to memory_only when projectId is null without touching disk', async () => {
    const proj = makeProject()
    const { service, selfWrites, projectOfSpy } = makeHarness(proj)
    const sourceKey: RigSidecarSourceKey = { kind: 'builtin', variant: 'steve' }
    const sidecar = makeSampleSidecar('builtin', 'builtin:steve')

    const loaded = await service.rigMetaLoad({ projectId: null, sourceKey })
    expect(isOk(loaded)).toBe(true)
    if (isOk(loaded)) expect(loaded.value).toEqual({ found: false, sidecar: null })

    const saved = await service.rigMetaSave({ projectId: null, sourceKey, sidecar })
    expect(isOk(saved)).toBe(true)
    if (isOk(saved)) {
      expect(saved.value).toEqual({
        saved: false,
        storageMode: 'memory_only',
        relativePath: null
      })
    }

    expect(projectOfSpy).not.toHaveBeenCalled()
    expect(selfWrites).toHaveLength(0)
    expect(existsSync(join(proj.dir, '.mcwb'))).toBe(false)
  })

  it('round-trips combatFramesByClip, bendConfig, and normalizes rigMeta across geo reload', async () => {
    const proj = makeProject()
    const { service } = makeHarness(proj)
    const sourceKey: RigSidecarSourceKey = {
      kind: 'project',
      relativePath: 'models/entity/hero.geo.json'
    }
    const bendConfig: SingleSegmentBendConfig = {
      enabled: true,
      splitRatio: 0.5,
      seamOverlap: 0.25,
      coreInflateDelta: -0.012,
      outerInflateDelta: -0.015,
      includeJointHelpers: false
    }
    const combatFramesByClip: RigSidecarDocument['combatFramesByClip'] = {
      'animation.hero.slash': [
        { id: 'cf_1', kind: 'windup', startTime: 0.0, endTime: 0.15, label: 'Raise' },
        { id: 'cf_2', kind: 'active', startTime: 0.15, endTime: 0.35, label: 'Hit' }
      ],
      'animation.hero.heavy': [
        { id: 'cf_3', kind: 'recovery', startTime: 0.4, endTime: 0.75, label: 'Recover' }
      ]
    }
    const decodedInitial = decodeBedrockGeo(readFileSync(proj.modelFile, 'utf8')).document
    const initialMeta = inferRigPhysicsMeta(decodedInitial)
    const sidecar = makeSampleSidecar('project', 'project:models/entity/hero.geo.json', {
      rigMeta: initialMeta,
      combatFramesByClip,
      bendConfig
    })

    const saved = await service.rigMetaSave({ projectId: proj.id, sourceKey, sidecar })
    expect(isOk(saved)).toBe(true)
    const loaded = await service.rigMetaLoad({ projectId: proj.id, sourceKey })
    expect(isOk(loaded)).toBe(true)
    if (!isOk(loaded) || !loaded.value.sidecar) return
    expect(loaded.value.sidecar.combatFramesByClip).toEqual(combatFramesByClip)
    expect(loaded.value.sidecar.bendConfig).toEqual(bendConfig)

    // 验证躯干拆分配置与战斗基准姿态在原子落盘/加载中的完整往返
    const pelvisOffset: StancePoseBoneOffsetDto = { position: [0, -2.5, 0] }
    const stanceBasePose: StanceBasePoseConfigDto = {
      enabled: true,
      squatDepth: 0.35,
      armBend: 0.6,
      boneOffsets: {
        pelvis: pelvisOffset,
        thigh_l: { rotation: [-24, 0, 0] },
        chest: { rotation: [8, 0, 0] }
      }
    }
    const splitBendConfig: SingleSegmentBendConfigDto = {
      ...bendConfig,
      deformationMode: 'flexible_dqs',
      adaptiveSeamOverlap: true,
      dqsRingCount: 8,
      seamOverlap: 2.6,
      splitTorso: true,
      torsoSplitMode: 'three_seg',
      torsoSplitRatio: 0.45
    }
    const stanceSidecar: RigSidecarDocumentDto = {
      ...sidecar,
      bendConfig: splitBendConfig,
      stanceBasePose
    }
    const stanceSave = await service.rigMetaSave({
      projectId: proj.id,
      sourceKey,
      sidecar: stanceSidecar
    })
    expect(isOk(stanceSave)).toBe(true)
    const stanceLoaded = await service.rigMetaLoad({ projectId: proj.id, sourceKey })
    expect(isOk(stanceLoaded)).toBe(true)
    if (isOk(stanceLoaded) && stanceLoaded.value.sidecar) {
      expect(stanceLoaded.value.sidecar.bendConfig).toEqual(splitBendConfig)
      expect(stanceLoaded.value.sidecar.stanceBasePose).toEqual(stanceBasePose)
    }

    // 模拟 .geo.json 重载：移除 body，新增 cape 骨骼后归一化恢复合法绑定
    const reloadedDoc = decodeBedrockGeo(
      makeGeoJson(['root', 'head', 'rightArm', 'leftArm', 'cape'])
    ).document
    const normalized = normalizeRigMeta(reloadedDoc, loaded.value.sidecar.rigMeta)
    expect(normalized.missingBones).toContain('body')
    expect(normalized.addedBones).toContain('cape')
    expect(normalized.meta.boneRoles['cape']).toBe('cape')
    expect(normalized.meta.boneRoles['body']).toBeUndefined()
  })

  it('normalizes Windows backslash vs POSIX relative paths, mixed-case external hashes, special clip names, and rejects malformed JSON on disk', async () => {
    const proj = makeProject()
    const { service } = makeHarness(proj)

    // Windows backslash vs POSIX relative paths map to identical sidecar file & modelKey
    const posixPath = resolveRigSidecarPath(proj.dir, {
      kind: 'project',
      relativePath: 'models/entity/hero.geo.json'
    })
    const winPath = resolveRigSidecarPath(proj.dir, {
      kind: 'project',
      relativePath: 'models\\entity\\hero.geo.json'
    })
    expect(isOk(posixPath) && isOk(winPath)).toBe(true)
    if (isOk(posixPath) && isOk(winPath)) {
      expect(winPath.value.filePath).toBe(posixPath.value.filePath)
      expect(winPath.value.modelKey).toBe('project:models/entity/hero.geo.json')
    }

    // Mixed-case external SHA-256 hashes save and load identically regardless of case
    const mixedHash = 'AaBbCcDdEeFf0011223344556677889900112233445566778899AaBbCcDdEeFf'
    const extSidecar = makeSampleSidecar('external', `external:${mixedHash}`, {
      combatFramesByClip: {
        'clip/with:special chars [v1]': [
          { id: 'cf_sp', kind: 'active', startTime: 0.1, endTime: 0.3, label: 'Hit' }
        ]
      }
    })
    const extSaved = await service.rigMetaSave({
      projectId: proj.id,
      sourceKey: { kind: 'external', contentHash: mixedHash },
      sidecar: extSidecar
    })
    expect(isOk(extSaved)).toBe(true)
    const extLoadedLower = await service.rigMetaLoad({
      projectId: proj.id,
      sourceKey: { kind: 'external', contentHash: mixedHash.toLowerCase() }
    })
    expect(isOk(extLoadedLower)).toBe(true)
    if (isOk(extLoadedLower)) {
      expect(extLoadedLower.value.found).toBe(true)
      expect(
        extLoadedLower.value.sidecar?.combatFramesByClip?.['clip/with:special chars [v1]']
      ).toHaveLength(1)
    }

    // IPC schema rejects empty clip name in combatFramesByClip
    const routes = new Map(studioEditorRoutes(service).map((r) => [r.channel, r.schema]))
    const saveSchema = routes.get('studio-editor:rig-meta-save')!
    expect(
      saveSchema.safeParse({
        projectId: proj.id,
        sourceKey: { kind: 'builtin', variant: 'steve' },
        sidecar: makeSampleSidecar('builtin', 'builtin:steve', {
          combatFramesByClip: {
            '': [{ id: 'cf_empty', kind: 'windup', startTime: 0, endTime: 0.1, label: 'Start' }]
          }
        })
      }).success
    ).toBe(false)

    // Malformed / partial JSON on disk returns editor_file_unreadable without crashing
    if (isOk(posixPath)) {
      mkdirSync(dirname(posixPath.value.filePath), { recursive: true })
      for (const corrupt of [
        '{ invalid json',
        '',
        'null',
        '[]',
        '{"version":1}',
        '{"version":1,"sourceKind":"project","modelKey":"project:models/entity/hero.geo.json","rigMeta":{"version":1}}'
      ]) {
        writeFileSync(posixPath.value.filePath, corrupt, 'utf8')
        const res = await service.rigMetaLoad({
          projectId: proj.id,
          sourceKey: { kind: 'project', relativePath: 'models/entity/hero.geo.json' }
        })
        expect(isOk(res)).toBe(false)
        if (!isOk(res)) expect(res.code).toBe('editor_file_unreadable')
      }
    }
  })
})

describe('studio-editor rig sidecar security, traversal & symlink interception', () => {
  it('rejects traversal, dot segments, null bytes, leading slashes, drive letters, and non-hex external hashes', async () => {
    const proj = makeProject()
    const { service } = makeHarness(proj)

    const badProjectPaths = [
      '../escape.geo.json',
      'models/../../secret.geo.json',
      './models/hero.geo.json',
      'models/./hero.geo.json',
      'models/hero\0.geo.json',
      '/models/hero.geo.json',
      '\\models\\hero.geo.json',
      'C:\\models\\hero.geo.json',
      'D:/secret/hero.geo.json'
    ]

    for (const badPath of badProjectPaths) {
      const pathRes = resolveRigSidecarPath(proj.dir, { kind: 'project', relativePath: badPath })
      expect(isOk(pathRes)).toBe(false)
      if (!isOk(pathRes)) expect(pathRes.code).toBe('editor_file_outside_project')

      const loadRes = await service.rigMetaLoad({
        projectId: proj.id,
        sourceKey: { kind: 'project', relativePath: badPath }
      })
      expect(isOk(loadRes)).toBe(false)
      if (!isOk(loadRes)) expect(loadRes.code).toBe('editor_file_outside_project')
    }

    const badHashes = ['not-hex-value', 'abcd1234', 'g'.repeat(64), '../1234567890abcdef']
    for (const contentHash of badHashes) {
      const pathRes = resolveRigSidecarPath(proj.dir, { kind: 'external', contentHash })
      expect(isOk(pathRes)).toBe(false)
      if (!isOk(pathRes)) expect(pathRes.code).toBe('invalid_request')

      const loadRes = await service.rigMetaLoad({
        projectId: proj.id,
        sourceKey: { kind: 'external', contentHash }
      })
      expect(isOk(loadRes)).toBe(false)
      if (!isOk(loadRes)) expect(loadRes.code).toBe('invalid_request')
    }
  })

  it('blocks symlinks/junctions inside .mcwb or .mcwb/anim pointing outside projDir on both save and load', async () => {
    const proj1 = makeProject()
    const outside1 = makeTempDir('nw-rig-out1-')
    const { service: s1 } = makeHarness(proj1)
    const key: RigSidecarSourceKey = { kind: 'builtin', variant: 'steve' }
    const sidecar = makeSampleSidecar('builtin', 'builtin:steve')

    if (tryCreateDirSymlink(outside1, join(proj1.dir, '.mcwb'))) {
      const saveEscaped = await s1.rigMetaSave({ projectId: proj1.id, sourceKey: key, sidecar })
      expect(isOk(saveEscaped)).toBe(false)
      if (!isOk(saveEscaped)) expect(saveEscaped.code).toBe('editor_file_outside_project')

      const loadEscaped = await s1.rigMetaLoad({ projectId: proj1.id, sourceKey: key })
      expect(isOk(loadEscaped)).toBe(false)
      if (!isOk(loadEscaped)) expect(loadEscaped.code).toBe('editor_file_outside_project')
    }

    const proj2 = makeProject()
    const outside2 = makeTempDir('nw-rig-out2-')
    const { service: s2 } = makeHarness(proj2)
    if (tryCreateDirSymlink(outside2, join(proj2.dir, '.mcwb', 'anim'))) {
      const saveAnimEscaped = await s2.rigMetaSave({ projectId: proj2.id, sourceKey: key, sidecar })
      expect(isOk(saveAnimEscaped)).toBe(false)
      if (!isOk(saveAnimEscaped)) expect(saveAnimEscaped.code).toBe('editor_file_outside_project')

      const targetHash = expectedHash16('builtin:steve')
      writeFileSync(join(outside2, `${targetHash}.rig.json`), JSON.stringify(sidecar), 'utf8')
      const loadAnimEscaped = await s2.rigMetaLoad({ projectId: proj2.id, sourceKey: key })
      expect(isOk(loadAnimEscaped)).toBe(false)
      if (!isOk(loadAnimEscaped)) expect(loadAnimEscaped.code).toBe('editor_file_outside_project')
    }
  })

  it('rejects external path metadata, mismatched sourceKind/modelKey, and strict IPC schema violations', async () => {
    const proj = makeProject()
    const { service } = makeHarness(proj)
    const hash64 = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'
    const extKey: RigSidecarSourceKey = { kind: 'external', contentHash: hash64 }

    // 1) 运行时拒绝携带外部路径字段的 sidecar 与 sourceKey
    for (const pathField of ['externalPath', 'filePath', 'absolutePath', 'fullPath', 'fsPath']) {
      const injectedSidecar = {
        ...makeSampleSidecar('external', `external:${hash64}`),
        [pathField]: 'C:/Users/secret/model.geo.json'
      } as unknown as RigSidecarDocument
      const badSidecarSave = await service.rigMetaSave({
        projectId: proj.id,
        sourceKey: extKey,
        sidecar: injectedSidecar
      })
      expect(isOk(badSidecarSave)).toBe(false)
      if (!isOk(badSidecarSave)) expect(badSidecarSave.code).toBe('invalid_request')

      const injectedSourceKey = {
        ...extKey,
        [pathField]: '/tmp/secret.geo.json'
      } as unknown as RigSidecarSourceKey
      const badKeyLoad = await service.rigMetaLoad({
        projectId: proj.id,
        sourceKey: injectedSourceKey
      })
      expect(isOk(badKeyLoad)).toBe(false)
      if (!isOk(badKeyLoad)) expect(badKeyLoad.code).toBe('invalid_request')
    }

    // 2) 运行时拒绝 sourceKind / modelKey 不匹配
    const mismatchedSave = await service.rigMetaSave({
      projectId: proj.id,
      sourceKey: extKey,
      sidecar: makeSampleSidecar('project', 'project:models/entity/hero.geo.json')
    })
    expect(isOk(mismatchedSave)).toBe(false)
    if (!isOk(mismatchedSave)) expect(mismatchedSave.code).toBe('invalid_request')

    // 磁盘上的 sidecar 若被篡改 sourceKind/modelKey 或掺入路径字段，读取时应拒绝
    const resolved = resolveRigSidecarPath(proj.dir, extKey)
    expect(isOk(resolved)).toBe(true)
    if (isOk(resolved)) {
      mkdirSync(dirname(resolved.value.filePath), { recursive: true })
      writeFileSync(
        resolved.value.filePath,
        JSON.stringify({
          ...makeSampleSidecar('external', `external:${hash64}`),
          filePath: '/etc/passwd'
        }),
        'utf8'
      )
      const tamperedLoad = await service.rigMetaLoad({ projectId: proj.id, sourceKey: extKey })
      expect(isOk(tamperedLoad)).toBe(false)
      if (!isOk(tamperedLoad)) expect(tamperedLoad.code).toBe('editor_file_unreadable')
    }

    // 3) Zod .strict() IPC 路由校验拒绝多余路径字段
    const routes = new Map(studioEditorRoutes(service).map((r) => [r.channel, r.schema]))
    const loadSchema = routes.get('studio-editor:rig-meta-load')!
    const saveSchema = routes.get('studio-editor:rig-meta-save')!

    expect(
      loadSchema.safeParse({
        projectId: proj.id,
        sourceKey: { kind: 'external', contentHash: hash64, filePath: 'C:/leak.geo.json' }
      }).success
    ).toBe(false)
    expect(
      loadSchema.safeParse({
        projectId: proj.id,
        sourceKey: extKey,
        extraPath: 'C:/leak.geo.json'
      }).success
    ).toBe(false)
    expect(
      saveSchema.safeParse({
        projectId: proj.id,
        sourceKey: extKey,
        sidecar: {
          ...makeSampleSidecar('external', `external:${hash64}`),
          externalPath: 'C:/leak.geo.json'
        }
      }).success
    ).toBe(false)
    expect(
      saveSchema.safeParse({
        projectId: proj.id,
        sourceKey: extKey,
        sidecar: makeSampleSidecar('external', `external:${hash64}`),
        filePath: 'C:/leak.geo.json'
      }).success
    ).toBe(false)

    // 4) Zod 校验拒绝越界 torsoSplitRatio、stanceBasePose 范围错误、多余字段及危险记录键
    const validStanceBase = {
      enabled: true,
      squatDepth: 0.4,
      armBend: 0.5,
      boneOffsets: { pelvis: { position: [0, -2, 0] } }
    }
    expect(
      saveSchema.safeParse({
        projectId: proj.id,
        sourceKey: extKey,
        sidecar: {
          ...makeSampleSidecar('external', `external:${hash64}`),
          bendConfig: {
            enabled: true,
            deformationMode: 'flexible_dqs',
            torsoSplitMode: 'three_seg',
            adaptiveSeamOverlap: true,
            dqsRingCount: 7,
            seamOverlap: 3.0,
            splitTorso: true,
            torsoSplitRatio: 0.5
          },
          stanceBasePose: validStanceBase
        }
      }).success
    ).toBe(true)

    const invalidPayloads = [
      {
        bendConfig: { enabled: true, deformationMode: 'invalid_mode' }
      },
      {
        bendConfig: { enabled: true, torsoSplitMode: 'four_seg' }
      },
      {
        bendConfig: { enabled: true, dqsRingCount: 5 }
      },
      {
        bendConfig: { enabled: true, dqsRingCount: 9 }
      },
      {
        bendConfig: { enabled: true, seamOverlap: -0.1 }
      },
      {
        bendConfig: { enabled: true, seamOverlap: 3.05 }
      },
      {
        bendConfig: { enabled: true, adaptiveSeamOverlap: 'true' }
      },
      {
        bendConfig: { enabled: true, splitTorso: true, torsoSplitRatio: 0.25 }
      },
      {
        bendConfig: { enabled: true, splitTorso: true, torsoSplitRatio: 0.75 }
      },
      {
        bendConfig: { enabled: true, splitTorso: 'yes' }
      },
      {
        bendConfig: { enabled: true, unknownField: 1 }
      },
      {
        stanceBasePose: { ...validStanceBase, squatDepth: -0.01 }
      },
      {
        stanceBasePose: { ...validStanceBase, squatDepth: 1.01 }
      },
      {
        stanceBasePose: { ...validStanceBase, armBend: 1.2 }
      },
      {
        stanceBasePose: { ...validStanceBase, extra: true }
      },
      {
        stanceBasePose: {
          enabled: true,
          squatDepth: 0.5,
          boneOffsets: { pelvis: { position: [0, Number.NaN, 0] } }
        }
      },
      {
        stanceBasePose: {
          enabled: true,
          squatDepth: 0.5,
          boneOffsets: { pelvis: { scale: [1, 1, 1] } }
        }
      },
      {
        stanceBasePose: {
          enabled: true,
          squatDepth: 0.5,
          boneOffsets: JSON.parse('{"__proto__":{"position":[0,0,0]}}')
        }
      },
      {
        stanceBasePose: {
          enabled: true,
          squatDepth: 0.5,
          boneOffsets: { constructor: { position: [0, 0, 0] } }
        }
      },
      {
        stanceBasePose: {
          enabled: true,
          squatDepth: 0.5,
          boneOffsets: { '': { position: [0, 0, 0] } }
        }
      }
    ]

    for (const badFields of invalidPayloads) {
      expect(
        saveSchema.safeParse({
          projectId: proj.id,
          sourceKey: extKey,
          sidecar: {
            ...makeSampleSidecar('external', `external:${hash64}`),
            ...badFields
          }
        }).success
      ).toBe(false)
    }
  })
})

describe('studio-editor exportBendGeo security & conflict guards', () => {
  it('enforces .geo.json extension, size limit, traversal & symlink containment, overwrite and dirty-tab checks', async () => {
    const proj = makeProject()
    const outsideDir = makeTempDir('nw-bend-out-')
    const { service, selfWrites, sent } = makeHarness(proj)
    const validGeo = makeGeoJson(['root', 'rightArm', 'rightForearm'])

    // 1) 扩展名与空内容校验
    for (const badTarget of [
      'resource_pack/models/entity/hero.json',
      'resource_pack/models/entity/hero.txt',
      'resource_pack/models/entity/.geo.json'
    ]) {
      const res = await service.exportBendGeo({
        projectId: proj.id,
        targetRelativePath: badTarget,
        content: validGeo
      })
      expect(isOk(res)).toBe(false)
      if (!isOk(res)) expect(res.code).toBe('invalid_request')
    }

    const emptyRes = await service.exportBendGeo({
      projectId: proj.id,
      targetRelativePath: 'resource_pack/models/entity/empty.geo.json',
      content: '   '
    })
    expect(isOk(emptyRes)).toBe(false)
    if (!isOk(emptyRes)) expect(emptyRes.code).toBe('invalid_request')

    // 2) 大小上限校验 (> 16 MB)
    const tooLarge = await service.exportBendGeo({
      projectId: proj.id,
      targetRelativePath: 'resource_pack/models/entity/huge.geo.json',
      content: 'x'.repeat(16 * 1024 * 1024 + 1)
    })
    expect(isOk(tooLarge)).toBe(false)
    if (!isOk(tooLarge)) expect(tooLarge.code).toBe('file_too_large')

    // 3) 路径穿越与绝对路径拦截
    for (const badPath of [
      '../escape.geo.json',
      'resource_pack/../../escape.geo.json',
      './resource_pack/models/hero.geo.json',
      'resource_pack/models/\0evil.geo.json',
      '/abs/hero.geo.json',
      'C:\\abs\\hero.geo.json'
    ]) {
      const traversal = await service.exportBendGeo({
        projectId: proj.id,
        targetRelativePath: badPath,
        content: validGeo
      })
      expect(isOk(traversal)).toBe(false)
      if (!isOk(traversal)) expect(traversal.code).toBe('editor_file_outside_project')
    }

    // 4) 符号链接逃逸拦截
    if (tryCreateDirSymlink(outsideDir, join(proj.bp, 'models_link'))) {
      const symlinkEscape = await service.exportBendGeo({
        projectId: proj.id,
        targetRelativePath: 'behavior_pack/models_link/escaped.geo.json',
        content: validGeo
      })
      expect(isOk(symlinkEscape)).toBe(false)
      if (!isOk(symlinkEscape)) expect(symlinkEscape.code).toBe('editor_file_outside_project')
    }

    // 5) 新文件成功导出 + overwrite 冲突与覆盖 + markSelfWrite
    const bendRel = 'resource_pack/models/entity/hero_bend.geo.json'
    const bendAbs = join(proj.dir, bendRel)
    const firstExport = await service.exportBendGeo({
      projectId: proj.id,
      targetRelativePath: bendRel,
      content: validGeo
    })
    expect(isOk(firstExport)).toBe(true)
    if (isOk(firstExport)) {
      expect(firstExport.value.relativePath).toBe(bendRel)
      expect(firstExport.value.bytesWritten).toBe(Buffer.byteLength(validGeo, 'utf8'))
    }
    expect(selfWrites).toContain(bendAbs)
    expect(readFileSync(bendAbs, 'utf8')).toBe(validGeo)

    const conflictNoOverwrite = await service.exportBendGeo({
      projectId: proj.id,
      targetRelativePath: bendRel,
      content: validGeo
    })
    expect(isOk(conflictNoOverwrite)).toBe(false)
    if (!isOk(conflictNoOverwrite)) {
      expect(conflictNoOverwrite.code).toBe('editor_file_already_exists')
    }

    const updatedGeo = makeGeoJson(['root', 'rightArm', 'rightForearm', 'leftArm', 'leftForearm'])
    const overwriteOk = await service.exportBendGeo({
      projectId: proj.id,
      targetRelativePath: bendRel,
      content: updatedGeo,
      overwrite: true
    })
    expect(isOk(overwriteOk)).toBe(true)
    expect(readFileSync(bendAbs, 'utf8')).toBe(updatedGeo)

    // 6) 已打开标签页存在未保存修改时拒绝覆盖；干净标签页允许覆盖并广播 reload
    const opened = await service.openProject({ projectId: proj.id, filePath: bendAbs })
    expect(isOk(opened)).toBe(true)
    if (!isOk(opened)) return
    const tabId = opened.value.tabId!

    const dirtyCommit = await service.modelCommit({
      tabId,
      nextText: makeGeoJson(['root', 'dirty_bone'])
    })
    expect(isOk(dirtyCommit)).toBe(true)

    const dirtyBlocked = await service.exportBendGeo({
      projectId: proj.id,
      targetRelativePath: bendRel,
      content: validGeo,
      overwrite: true
    })
    expect(isOk(dirtyBlocked)).toBe(false)
    if (!isOk(dirtyBlocked)) expect(dirtyBlocked.code).toBe('editor_target_tab_has_unsaved_changes')

    await service.modelHistory({ tabId, dir: 'undo' })
    const cleanOverwrite = await service.exportBendGeo({
      projectId: proj.id,
      targetRelativePath: bendRel,
      content: validGeo,
      overwrite: true
    })
    expect(isOk(cleanOverwrite)).toBe(true)
    expect(
      sent.some(
        (m) =>
          m.channel === 'studio-editor:scene-changed' &&
          (m.payload as { tabId?: string; reason?: string }).tabId === tabId &&
          (m.payload as { reason?: string }).reason === 'reload'
      )
    ).toBe(true)
  })
})

describe('cross-layer rigMeta & sidecar schema parity with mc-model-anim-engine', () => {
  it('accepts engine-validated physicsCollider, secondaryChains & audioTrackByClip and matches bounds + prototype-key guards', () => {
    const proj = makeProject()
    const { service } = makeHarness(proj)
    const routes = new Map(studioEditorRoutes(service).map((r) => [r.channel, r.schema]))
    const saveSchema = routes.get('studio-editor:rig-meta-save')!
    const sourceKey: RigSidecarSourceKey = { kind: 'builtin', variant: 'steve' }

    const makeRichSidecar = (overrides?: {
      collider?: Partial<NonNullable<RigPhysicsMeta['physicsCollider']>>
      chain?: Partial<NonNullable<RigPhysicsMeta['secondaryChains']>[number]>
      audio?: Partial<NonNullable<RigSidecarDocument['audioTrackByClip']>[string]>
    }): RigSidecarDocument => ({
      ...makeSampleSidecar('builtin', 'builtin:steve'),
      rigMeta: {
        ...makeSampleRigMeta(),
        physicsCollider: {
          halfExtents: [0.01, 6, 4],
          offset: [0, 6, 0],
          restitution: 0.5,
          friction: 1.2,
          linearDamping: 0,
          angularDamping: 1e9,
          density: 1e-6,
          ...overrides?.collider
        },
        secondaryChains: [
          {
            id: 'cape_chain',
            rootBoneName: 'cape',
            boneNames: ['cape', 'cape_tip'],
            stiffness: 1e6,
            damping: 1,
            gravityScale: -100,
            windVec: [0, 0, -1],
            dragFactor: 1e6,
            maxAngleDeg: 180,
            ...overrides?.chain
          }
        ]
      },
      audioTrackByClip: {
        'animation.hero.slash': {
          filePath: 'resource_pack/sounds/combat/slash.ogg',
          offsetSec: 0,
          volume: 2,
          muted: false,
          ...overrides?.audio
        }
      }
    })

    const validCases = [
      makeRichSidecar(),
      makeRichSidecar({
        collider: { density: 1e9, restitution: 1, friction: 2 },
        chain: { damping: 0, gravityScale: 100 },
        audio: { volume: 0 }
      })
    ]
    for (const candidate of validCases) {
      const metaCheck = validateRigPhysicsMeta(candidate.rigMeta)
      const sidecarCheck = validateRigSidecarDocument(candidate)
      expect(metaCheck.valid).toBe(true)
      expect(sidecarCheck.valid).toBe(true)
      if (!sidecarCheck.valid) continue
      expect(
        saveSchema.safeParse({ projectId: proj.id, sourceKey, sidecar: sidecarCheck.value }).success
      ).toBe(true)
    }

    const boundaryViolations: RigSidecarDocument[] = [
      makeRichSidecar({ collider: { halfExtents: [0, 2, 2] } }),
      makeRichSidecar({ collider: { halfExtents: [-1, 2, 2] } }),
      makeRichSidecar({ collider: { density: 0 } }),
      makeRichSidecar({ collider: { density: 1e10 } }),
      makeRichSidecar({ chain: { damping: -0.01 } }),
      makeRichSidecar({ chain: { damping: 1.01 } }),
      makeRichSidecar({ chain: { gravityScale: -100.1 } }),
      makeRichSidecar({ chain: { gravityScale: 100.1 } }),
      makeRichSidecar({ audio: { volume: -0.01 } }),
      makeRichSidecar({ audio: { volume: 2.01 } })
    ]
    for (const badCandidate of boundaryViolations) {
      expect(validateRigSidecarDocument(badCandidate).valid).toBe(false)
      expect(
        saveSchema.safeParse({ projectId: proj.id, sourceKey, sidecar: badCandidate }).success
      ).toBe(false)
    }

    // 校验所有 record 字段均拦截原型污染键与多余未知字段
    const base = makeSampleSidecar('builtin', 'builtin:steve')
    const protoInjected = [
      { ...base, rigMeta: { ...base.rigMeta, boneRoles: JSON.parse('{"__proto__":"root"}') } },
      {
        ...base,
        rigMeta: {
          ...base.rigMeta,
          jointLimits: JSON.parse('{"constructor":{"min":[0,0,0],"max":[1,1,1]}}')
        }
      },
      {
        ...base,
        rigMeta: { ...base.rigMeta, massOverrides: JSON.parse('{"prototype":{"mass":1}}') }
      },
      { ...base, combatFramesByClip: JSON.parse('{"__proto__":[]}') },
      {
        ...base,
        rigMeta: {
          ...base.rigMeta,
          physicsCollider: { ...makeRichSidecar().rigMeta.physicsCollider, extra: 1 }
        }
      }
    ]
    for (const payload of protoInjected) {
      expect(
        saveSchema.safeParse({ projectId: proj.id, sourceKey, sidecar: payload }).success
      ).toBe(false)
    }
  })

  it('rigMetaSave 同步刷新已打开模型会话内存中的 sidecarCurrentText 与 sidecarSavedText', async () => {
    const proj = makeProject()
    const { service } = makeHarness(proj)
    const opened = await service.modelAnimAgentOps!.animOpen({
      projectId: proj.id,
      builtinVariant: 'steve'
    })
    expect(isOk(opened)).toBe(true)
    if (!isOk(opened)) return
    const tabId = opened.value.tabId

    const updated = makeSampleSidecar('builtin', 'builtin:steve', {
      stanceBasePose: {
        enabled: true,
        squatDepth: 0.2,
        boneOffsets: { rightArm: { rotation: [-25, 0, 0] } }
      }
    })
    const saved = await service.rigMetaSave({
      projectId: proj.id,
      sourceKey: { kind: 'builtin', variant: 'steve' },
      sidecar: updated
    })
    expect(isOk(saved)).toBe(true)

    const cfg = await service.modelAnimAgentOps!.animRigConfig({ tabId, action: 'get' })
    expect(isOk(cfg)).toBe(true)
    if (isOk(cfg)) {
      const stance = cfg.value.stanceBasePose as {
        readonly boneOffsets?: Readonly<Record<string, { readonly rotation?: readonly number[] }>>
      } | null
      expect(stance?.boneOffsets?.['rightArm']?.rotation).toEqual([-25, 0, 0])
    }
  })

  it('animRigConfig live 落盘失败时透传错误且不污染内存 sidecarCurrentText', async () => {
    const proj = makeProject()
    const { service, projectOfSpy } = makeHarness(proj)
    const ops = service.modelAnimAgentOps!
    const opened = await ops.animOpen({ projectId: proj.id, builtinVariant: 'steve' })
    expect(isOk(opened)).toBe(true)
    if (!isOk(opened)) return
    const tabId = opened.value.tabId

    // 先正常保存一次让内存与磁盘同步
    const okRes = await ops.animRigConfig({
      tabId,
      target: 'live',
      action: 'set_dqs_bend',
      bendPatch: { enabled: false }
    })
    expect(isOk(okRes)).toBe(true)

    // 模拟 saveRigMetaOp 阶段读取项目失败
    projectOfSpy.mockResolvedValueOnce(fail('invalid', 'proj missing') as never)

    const failed = await ops.animRigConfig({
      tabId,
      target: 'live',
      action: 'set_dqs_bend',
      bendPatch: { enabled: true }
    })
    expect(isOk(failed)).toBe(false)

    const after = await ops.animRigConfig({ tabId, action: 'get' })
    expect(isOk(after)).toBe(true)
    if (isOk(after)) {
      const bend = after.value.bendConfig as { readonly enabled?: boolean } | null
      expect(bend?.enabled).toBe(false)
    }
  })

  it('回归: 两个不同 contentHash 的 external 预览模型同时打开时保存 sidecar 互不串扰', async () => {
    const proj = makeProject()
    mkdirSync(join(proj.rp, 'animations'), { recursive: true })
    const animA = join(proj.rp, 'animations', 'hero_a.animation.json')
    const animB = join(proj.rp, 'animations', 'hero_b.animation.json')
    writeFileSync(
      animA,
      JSON.stringify({
        format_version: '1.8.0',
        animations: { 'animation.hero.a': { animation_length: 0.5 } }
      })
    )
    writeFileSync(
      animB,
      JSON.stringify({
        format_version: '1.8.0',
        animations: { 'animation.hero.b': { animation_length: 0.5 } }
      })
    )
    const { service } = makeHarness(proj)
    const ops = service.modelAnimAgentOps!

    const openA = await ops.animOpen({ projectId: proj.id, filePath: animA })
    const openB = await ops.animOpen({ projectId: proj.id, filePath: animB })
    expect(isOk(openA) && isOk(openB)).toBe(true)
    if (!isOk(openA) || !isOk(openB)) return

    const hashA = 'a'.repeat(64)
    const hashB = 'b'.repeat(64)
    const geoA = makeGeoJson(['root', 'boneA'])
    const geoB = makeGeoJson(['root', 'boneB'])
    await ops.syncAnimMeta({
      tabId: openA.value.tabId,
      previewModel: { kind: 'external', name: 'a.geo.json', contentHash: hashA, rawText: geoA }
    })
    await ops.syncAnimMeta({
      tabId: openB.value.tabId,
      previewModel: { kind: 'external', name: 'b.geo.json', contentHash: hashB, rawText: geoB }
    })

    const saveA = await ops.animRigConfig({
      tabId: openA.value.tabId,
      target: 'live',
      action: 'set_stance_pose',
      stancePatch: { enabled: true, squatDepth: 0.25 }
    })
    expect(isOk(saveA)).toBe(true)

    const inspB = await ops.animInspect({ tabId: openB.value.tabId, target: 'live' })
    expect(isOk(inspB)).toBe(true)
    if (isOk(inspB)) {
      expect(inspB.value.stanceBasePose).toBeNull()
    }

    const loadA = await service.rigMetaLoad({
      projectId: proj.id,
      sourceKey: { kind: 'external', contentHash: hashA }
    })
    const loadB = await service.rigMetaLoad({
      projectId: proj.id,
      sourceKey: { kind: 'external', contentHash: hashB }
    })
    expect(isOk(loadA) && loadA.value.found).toBe(true)
    expect(isOk(loadB) && loadB.value.found).toBe(false)
  })
})
