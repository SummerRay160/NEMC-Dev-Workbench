/** Domain B/C 对抗性探针测试：audio/sidecar_only/pose_ik/physics/timeline/MCP/RPC/多项目隔离。 */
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
import {
  decodeBedrockAnimation,
  getFormatProfile,
  solveSceneForwardKinematics
} from '@workbench/mc-model-anim-engine'
import { fail, isOk, ok, type Result } from '@workbench/shared'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { EditorRendererRpcRequest } from '../../../shared/dto/studio-editor'
import type { FileWatcherPort } from '../../infra/file-watcher'
import { studioEditorRoutes } from './studio-editor.ipc'
import type { EditorRendererRpcPort, EditorWindowsPort } from './studio-editor.ports'
import { createStudioEditorService } from './studio-editor.service'
import { computeModelAnimDraftDiff } from './model-anim'
import { createEditorRendererRpc } from './sessions'

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

function makeGeoJson(extraBones: readonly Record<string, unknown>[] = []) {
  return JSON.stringify(
    {
      format_version: '1.12.0',
      'minecraft:geometry': [
        {
          description: { identifier: 'geometry.hero', texture_width: 64, texture_height: 64 },
          bones: [
            { name: 'root', pivot: [0, 0, 0] },
            {
              name: 'body',
              parent: 'root',
              pivot: [0, 12, 0],
              cubes: [{ origin: [-4, 12, -2], size: [8, 12, 4], uv: [16, 16] }]
            },
            {
              name: 'head',
              parent: 'body',
              pivot: [0, 24, 0],
              cubes: [{ origin: [-4, 24, -4], size: [8, 8, 8], uv: [0, 0] }]
            },
            {
              name: 'rightArm',
              parent: 'body',
              pivot: [-5, 22, 0],
              cubes: [{ origin: [-8, 12, -2], size: [4, 12, 4], uv: [40, 16] }]
            },
            {
              name: 'leftArm',
              parent: 'body',
              pivot: [5, 22, 0],
              cubes: [{ origin: [4, 12, -2], size: [4, 12, 4], uv: [40, 16] }]
            },
            {
              name: 'rightLeg',
              parent: 'root',
              pivot: [-2, 12, 0],
              cubes: [{ origin: [-4, 0, -2], size: [4, 12, 4], uv: [0, 16] }]
            },
            {
              name: 'leftLeg',
              parent: 'root',
              pivot: [2, 12, 0],
              cubes: [{ origin: [0, 0, -2], size: [4, 12, 4], uv: [0, 16] }]
            },
            ...extraBones
          ]
        }
      ]
    },
    null,
    2
  )
}

function makeAnimJson() {
  return JSON.stringify(
    {
      format_version: '1.8.0',
      animations: {
        'animation.hero.slash': {
          animation_length: 1.0,
          loop: true,
          bones: {
            rightArm: {
              rotation: {
                '0.0': [0, 0, 0],
                '0.5': [-45, 0, 0],
                '1.0': [0, 0, 0]
              }
            },
            head: {
              rotation: {
                '0.0': {
                  post: ['math.sin(query.anim_time * 90)', 0, 0],
                  lerp_mode: 'catmullrom'
                },
                '0.5': [15, 0, 0]
              }
            }
          }
        }
      }
    },
    null,
    2
  )
}

function makeProjectFixture(opts?: { readonly extraBones?: readonly Record<string, unknown>[] }) {
  const root = makeTempDir('nw-chal-')
  const dirA = join(root, 'projA')
  const dirB = join(root, 'projB')
  const outside = join(root, 'outside')
  mkdirSync(outside, { recursive: true })

  for (const d of [dirA, dirB]) {
    const rp = join(d, 'resource_pack')
    const bp = join(d, 'behavior_pack')
    mkdirSync(join(rp, 'models', 'entity'), { recursive: true })
    mkdirSync(join(rp, 'animations'), { recursive: true })
    mkdirSync(join(rp, 'sounds', 'combat'), { recursive: true })
    mkdirSync(bp, { recursive: true })
  }

  const rpA = join(dirA, 'resource_pack')
  const bpA = join(dirA, 'behavior_pack')
  const rpB = join(dirB, 'resource_pack')
  const bpB = join(dirB, 'behavior_pack')

  const modelFile = join(rpA, 'models', 'entity', 'hero.geo.json')
  writeFileSync(modelFile, makeGeoJson(opts?.extraBones), 'utf8')
  const animFile = join(rpA, 'animations', 'hero.animation.json')
  writeFileSync(animFile, makeAnimJson(), 'utf8')

  return {
    root,
    outside,
    projA: { id: 'proj_A', name: 'ProjA', dir: dirA, rp: rpA, bp: bpA, modelFile, animFile },
    projB: { id: 'proj_B', name: 'ProjB', dir: dirB, rp: rpB, bp: bpB }
  }
}

function makeHarness(
  fx: ReturnType<typeof makeProjectFixture>,
  opts?: {
    readonly rpc?: EditorRendererRpcPort
    readonly pickAudioFile?: () => Promise<
      Result<{ readonly name: string; readonly bytes: Uint8Array }>
    >
  }
) {
  const host = createJsonUiEngineHost()
  const closeListeners: ((windowId: string) => void)[] = []
  const windows: EditorWindowsPort = {
    open: () => undefined,
    focus: () => true,
    close: () => undefined,
    send: () => true,
    onClosed: (fn) => {
      closeListeners.push(fn)
      return () => undefined
    },
    setDirtyChecker: () => undefined,
    closeAll: () => undefined
  }
  const watcher: FileWatcherPort = {
    watchDir: () => () => undefined,
    markSelfWrite: () => undefined,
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
    projectOf: async (pid) => {
      if (pid === fx.projA.id) {
        return ok({
          id: fx.projA.id,
          name: fx.projA.name,
          dir: fx.projA.dir,
          packs: [
            { kind: 'resource' as const, path: fx.projA.rp, name: 'RPA' },
            { kind: 'behavior' as const, path: fx.projA.bp, name: 'BPA' }
          ]
        })
      }
      if (pid === fx.projB.id) {
        return ok({
          id: fx.projB.id,
          name: fx.projB.name,
          dir: fx.projB.dir,
          packs: [
            { kind: 'resource' as const, path: fx.projB.rp, name: 'RPB' },
            { kind: 'behavior' as const, path: fx.projB.bp, name: 'BPB' }
          ]
        })
      }
      return fail('invalid', 'project missing', { code: 'invalid_request' })
    },
    currentDevPackPath: async () => null,
    openPath: async () => undefined,
    revealPath: () => undefined,
    ...(opts?.rpc ? { rendererRpc: opts.rpc } : {}),
    ...(opts?.pickAudioFile ? { pickAudioFile: opts.pickAudioFile } : {}),
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }
  })
  return { service, windows, closeListeners }
}

describe('Domain B/C 对抗性探针', () => {
  it('1. sessions.audio: 旧版扁平 JSONC + hit.v2.ogg + 损坏 JSON 回滚 + 拒绝 sourcePath', async () => {
    const fx = makeProjectFixture()
    const defsPath = join(fx.projA.rp, 'sounds', 'sound_definitions.json')
    writeFileSync(join(fx.projA.rp, 'sounds', 'combat', 'hit.v2.ogg'), Buffer.from('OggS-hit2'))
    writeFileSync(
      defsPath,
      `{
        // 旧版扁平格式与尾逗号
        "legacy.hit.v2": { "sounds": ["sounds/combat/hit.v2",] },
      }`,
      'utf8'
    )
    let corruptDefs = false
    const { service } = makeHarness(fx, {
      pickAudioFile: async () => {
        if (corruptDefs) writeFileSync(defsPath, '{ invalid jsonc', 'utf8')
        return ok({ name: 'swing.v2.ogg', bytes: new Uint8Array(Buffer.from('OggS-swing2')) })
      }
    })

    const routes = new Map(studioEditorRoutes(service).map((r) => [r.channel, r.schema]))
    const importSchema = routes.get('studio-editor:import-project-audio')
    expect(
      importSchema?.safeParse({ projectId: fx.projA.id, sourcePath: 'C:/evil/a.ogg' }).success
    ).toBe(false)

    const listed = await service.listProjectAudio(fx.projA.id)
    expect(isOk(listed)).toBe(true)
    if (isOk(listed)) {
      const hit = listed.value.entries.find((e) => e.filePath.endsWith('hit.v2.ogg'))
      expect(hit?.resourceKey).toBe('legacy.hit.v2')
    }

    corruptDefs = true
    const failedImport = await service.importProjectAudio({
      projectId: fx.projA.id,
      targetSubDir: 'combat',
      soundEventName: 'combat.swing.v2'
    })
    expect(isOk(failedImport)).toBe(false)
    expect(existsSync(join(fx.projA.rp, 'sounds', 'combat', 'swing.v2.ogg'))).toBe(false)
  })

  it('2. sidecar_only: 无挂载动画 .geo.json 经 rig_config -> draft_ops(apply) -> validate_save 保持字节级一致且 UI rigMetaSave 刷新 sidecarCurrentText', async () => {
    const fx = makeProjectFixture()
    const beforeGeo = readFileSync(fx.projA.modelFile, 'utf8')
    const { service } = makeHarness(fx)
    const ops = service.modelAnimAgentOps
    if (!ops) throw new Error('missing ops')

    const opened = await ops.animOpen({ projectId: fx.projA.id, filePath: fx.projA.modelFile })
    expect(isOk(opened)).toBe(true)
    if (!isOk(opened)) return
    const tabId = opened.value.tabId

    const cfg = await ops.animRigConfig({
      tabId,
      target: 'draft',
      action: 'set_stance_pose',
      stancePatch: { enabled: true, squatDepth: 0.25 }
    })
    expect(isOk(cfg)).toBe(true)

    const applied = await ops.animDraftApply({ tabId })
    expect(isOk(applied)).toBe(true)
    expect(readFileSync(fx.projA.modelFile, 'utf8')).toBe(beforeGeo)

    const saved = await ops.animValidateSave({ tabId, confirmSave: true })
    expect(isOk(saved)).toBe(true)
    expect(readFileSync(fx.projA.modelFile, 'utf8')).toBe(beforeGeo)

    // UI rigMetaSave 更新同一模型的 sidecar 后，animInspect 必须能同步读取最新 sidecarCurrentText
    const loadSide = await service.rigMetaLoad({
      projectId: fx.projA.id,
      sourceKey: { kind: 'project', relativePath: 'resource_pack/models/entity/hero.geo.json' }
    })
    if (isOk(loadSide) && loadSide.value.sidecar) {
      const res2 = await service.rigMetaSave({
        projectId: fx.projA.id,
        sourceKey: { kind: 'project', relativePath: 'resource_pack/models/entity/hero.geo.json' },
        sidecar: {
          ...loadSide.value.sidecar,
          stanceBasePose: { enabled: true, squatDepth: 0.4, boneOffsets: {} }
        }
      })
      expect(isOk(res2)).toBe(true)
      const inspAfter = await ops.animInspect({ tabId, target: 'live' })
      expect(isOk(inspAfter)).toBe(true)
      if (isOk(inspAfter)) {
        expect(inspAfter.value.stanceBasePose?.['squatDepth']).toBe(0.4)
      }
    }
  })

  it('3a. 回归: validate_save 在 bendConfig.enabled=true 时不得把 DQS 合成扩展骨骼 (rightForearm/humanoid_14) 持久化进 .rig.json', async () => {
    const fx = makeProjectFixture()
    const { service } = makeHarness(fx)
    const ops = service.modelAnimAgentOps
    if (!ops) throw new Error('missing ops')

    const opened = await ops.animOpen({ projectId: fx.projA.id, filePath: fx.projA.modelFile })
    expect(isOk(opened)).toBe(true)
    if (!isOk(opened)) return
    const tabId = opened.value.tabId

    await ops.animRigConfig({
      tabId,
      target: 'draft',
      action: 'set_dqs_bend',
      bendPatch: { enabled: true, splitTorso: true }
    })
    const saved = await ops.animValidateSave({ tabId, confirmSave: true, includeDraft: true })
    expect(isOk(saved)).toBe(true)

    const loaded = await service.rigMetaLoad({
      projectId: fx.projA.id,
      sourceKey: { kind: 'project', relativePath: 'resource_pack/models/entity/hero.geo.json' }
    })
    expect(isOk(loaded)).toBe(true)
    if (isOk(loaded) && loaded.value.sidecar) {
      // 持久化侧车的 rigMeta 不应被扩展为包含合成子骨骼 forearm_r / humanoid_14
      expect(Object.values(loaded.value.sidecar.rigMeta.boneRoles)).not.toContain('forearm_r')
      expect(loaded.value.sidecar.rigMeta.skeletonKind).toBe('humanoid_6')
    }
  })

  it('3b. 回归: animRigConfig(target=live) 遇 saveRigMetaOp 写盘失败时不得吞掉错误并返回 ok', async () => {
    const fx = makeProjectFixture()
    const mcwbDir = join(fx.projA.dir, '.mcwb')
    mkdirSync(mcwbDir, { recursive: true })
    const linkPath = join(mcwbDir, 'anim')
    try {
      symlinkSync(fx.outside, linkPath, process.platform === 'win32' ? 'junction' : 'dir')
    } catch {
      return
    }

    const { service } = makeHarness(fx)
    const ops = service.modelAnimAgentOps
    if (!ops) throw new Error('missing ops')

    const opened = await ops.animOpen({ projectId: fx.projA.id, filePath: fx.projA.modelFile })
    if (!isOk(opened)) return
    const res = await ops.animRigConfig({
      tabId: opened.value.tabId,
      target: 'live',
      action: 'set_dqs_bend',
      bendPatch: { enabled: true }
    })
    expect(isOk(res)).toBe(false)
  })

  it('4. pose_ik & simulate_physics & draft_ops(compare) & timeline 语义校验', async () => {
    const fx = makeProjectFixture({
      extraBones: [
        { name: 'cape', parent: 'body', pivot: [0, 22, 2] },
        { name: 'cape_mid', parent: 'cape', pivot: [0, 14, 2] },
        { name: 'cape_tip', parent: 'cape_mid', pivot: [0, 6, 2] }
      ]
    })
    const rpcSpy = vi.fn(async () =>
      ok({
        samples: [
          { timeSec: 0.3, position: [0, 12, 0] as const, rotationDeg: [0, 0, 0] as const },
          { timeSec: 0.6, position: [0, 20, 6] as const, rotationDeg: [30, 0, 0] as const },
          { timeSec: 0.9, position: [0, 2, 12] as const, rotationDeg: [60, 0, 0] as const }
        ],
        apexTimeSec: 0.6,
        apexPos: [0, 20, 6] as const,
        bounceTimestampsSec: [0.9]
      })
    )
    const { service } = makeHarness(fx, {
      rpc: { request: rpcSpy as never, reply: () => true }
    })
    const ops = service.modelAnimAgentOps
    if (!ops) throw new Error('missing ops')

    const opened = await ops.animOpen({
      projectId: fx.projA.id,
      builtinVariant: 'steve',
      animationPath: fx.projA.animFile
    })
    if (!isOk(opened)) return
    const tabId = opened.value.tabId

    // 4a. pose_ik: 保留未改动含 Molang/CatmullRom 的 head 轨道，且消费 pelvis.targetWorld
    const ikRes = await ops.animPoseIk({
      tabId,
      target: 'draft',
      timeSec: 0.5,
      pelvis: { targetWorld: [0, 9, 0] },
      limbs: [{ chain: 'arm_l', targetWorld: [8, 17, 6] }]
    })
    expect(isOk(ikRes)).toBe(true)
    const cmpAfterIk = await ops.animDraftPreview(tabId)
    expect(isOk(cmpAfterIk)).toBe(true)
    if (isOk(cmpAfterIk) && cmpAfterIk.value.draftAnimText) {
      const rawJson = JSON.parse(cmpAfterIk.value.draftAnimText) as {
        animations: Record<string, { bones: Record<string, { rotation: Record<string, unknown> }> }>
      }
      const headRot = rawJson.animations['animation.hero.slash']?.bones['head']?.rotation ?? {}
      const headZero = (headRot['0'] ?? headRot['0.0']) as {
        post?: unknown[]
        lerp_mode?: string
      }
      expect(headZero?.post?.[0]).toBe('math.sin(query.anim_time * 90)')
      expect(headZero?.lerp_mode).toBe('catmullrom')
      const clip = decodeBedrockAnimation(cmpAfterIk.value.draftAnimText).animations[0]
      const bodyTrack = clip?.tracks.find((t) => t.boneName === 'body')
      expect(bodyTrack).toBeDefined()
    }

    // 4b. computeModelAnimDraftDiff 检出数值/缓动/时间/事件修改
    const diffCheck = computeModelAnimDraftDiff({
      baseAnimText: makeAnimJson(),
      draftAnimText: makeAnimJson().replace('-45', '-90'),
      baseSidecarJson: null,
      draftSidecarJson: null
    })
    expect(diffCheck.diffs.some((d) => d.boneName === 'rightArm')).toBe(true)

    const diffTiming = computeModelAnimDraftDiff({
      baseAnimText: makeAnimJson(),
      draftAnimText: makeAnimJson().replace('"0.5": [', '"0.6": ['),
      baseSidecarJson: null,
      draftSidecarJson: null
    })
    expect(diffTiming.diffs.some((d) => d.boneName === 'rightArm')).toBe(true)

    const diffEffects = computeModelAnimDraftDiff({
      baseAnimText: makeAnimJson(),
      draftAnimText: JSON.stringify({
        format_version: '1.8.0',
        animations: {
          'animation.hero.slash': {
            ...JSON.parse(makeAnimJson()).animations['animation.hero.slash'],
            sound_effects: { '0.2': { effect: 'combat.slash' } }
          }
        }
      }),
      baseSidecarJson: null,
      draftSidecarJson: null
    })
    expect(diffEffects.diffs.some((d) => d.boneName === '(effects)')).toBe(true)

    // 4c. simulate_physics: 单次 startTimeSec 偏移 + [startTimeSec, endTimeSec] 局部区间保留区间外关键帧
    await ops.animDraftDiscard({ tabId })
    const rapier = await ops.animSimulatePhysics({
      tabId,
      target: 'draft',
      mode: 'obb_bounce',
      boneName: 'rightArm',
      startTimeSec: 0.3,
      endTimeSec: 0.9,
      targetPos: [0, 0, 12]
    })
    expect(isOk(rapier)).toBe(true)
    const cmpSim = await ops.animDraftPreview(tabId)
    if (isOk(cmpSim) && cmpSim.value.draftAnimText) {
      const clip = decodeBedrockAnimation(cmpSim.value.draftAnimText).animations[0]
      const rot = clip?.tracks.find((t) => t.boneName === 'rightArm' && t.channel === 'rotation')
      // 原 t=0.0 与 t=1.0 关键帧位于 [0.3, 0.9] 之外，必须被保留
      expect(rot?.keyframes.some((k) => Math.abs(k.time - 0) < 1e-4)).toBe(true)
      expect(rot?.keyframes.some((k) => Math.abs(k.time - 1.0) < 1e-4)).toBe(true)
      // 采样 t=0.6 仅加一次 startTimeSec，不应被二次加偏移到 0.9
      const pos = clip?.tracks.find((t) => t.boneName === 'rightArm' && t.channel === 'position')
      expect(pos?.keyframes.every((k) => k.time >= 0.3 - 1e-4 && k.time <= 0.9 + 1e-4)).toBe(true)
    }

    // 4d. secondary_spring 默认 stiffness=0.45 且递归子骨骼遍历（cape -> cape_mid -> cape_tip）
    const geoOpened = await ops.animOpen({
      projectId: fx.projA.id,
      filePath: fx.projA.modelFile,
      animationPath: fx.projA.animFile
    })
    if (isOk(geoOpened)) {
      const spr = await ops.animSimulatePhysics({
        tabId: geoOpened.value.tabId,
        target: 'draft',
        mode: 'secondary_spring',
        boneName: 'cape',
        startTimeSec: 0,
        endTimeSec: 0.8
      })
      expect(isOk(spr)).toBe(true)
      const cmpSpr = await ops.animDraftPreview(geoOpened.value.tabId)
      if (isOk(cmpSpr) && cmpSpr.value.draftAnimText) {
        const clip = decodeBedrockAnimation(cmpSpr.value.draftAnimText).animations[0]
        expect(clip?.tracks.some((t) => t.boneName === 'cape_tip')).toBe(true)
      }
    }

    // 4e. timeline scale_speed(0.5) 扩展 clip.length 且 set_bezier_handles 按相邻实际值钳位
    await ops.animDraftDiscard({ tabId })
    const tlScale = await ops.animEditTimeline({
      tabId,
      target: 'draft',
      steps: [
        {
          op: 'set_bezier_handles',
          boneName: 'rightArm',
          channel: 'rotation',
          timeSec: 0.5,
          bezierIn: [-0.2, -10],
          bezierOut: [0.2, -10]
        },
        { op: 'scale_speed', speedScale: 0.5 }
      ]
    })
    expect(isOk(tlScale)).toBe(true)
    const cmpTl = await ops.animDraftPreview(tabId)
    if (isOk(cmpTl) && cmpTl.value.draftAnimText) {
      const clip = decodeBedrockAnimation(cmpTl.value.draftAnimText).animations[0]
      expect(clip?.length).toBeGreaterThanOrEqual(2.0)
      const rot = clip?.tracks.find((t) => t.boneName === 'rightArm' && t.channel === 'rotation')
      const midKf = rot?.keyframes.find((k) => Math.abs(k.time - 1.0) < 1e-3)
      // v0=0 -> v1=45 (Bedrock -45), bezierIn[1]=-10 满足单调条件 (-lv*dv > 0)，不得被清零
      expect(midKf?.bezierLeftValue?.[0]).toBe(-10)
    }
    void getFormatProfile
    void solveSceneForwardKinematics
  })

  it('5. 回归: timeline mirror_pose 对 arm_r_lower / arm_l_lower 应正确互换镜像而非丢失或忽略', async () => {
    const fx = makeProjectFixture()
    const { service } = makeHarness(fx)
    const ops = service.modelAnimAgentOps
    if (!ops) throw new Error('missing ops')

    const opened = await ops.animOpen({
      projectId: fx.projA.id,
      builtinVariant: 'steve',
      animationPath: fx.projA.animFile
    })
    if (!isOk(opened)) return
    const tabId = opened.value.tabId

    const tl = await ops.animEditTimeline({
      tabId,
      target: 'draft',
      steps: [
        {
          op: 'set_keyframe',
          boneName: 'arm_r_lower',
          channel: 'rotation',
          timeSec: 0.2,
          value: [15, 10, -5]
        },
        { op: 'mirror_pose', mirrorMode: 'right_to_left' }
      ]
    })
    expect(isOk(tl)).toBe(true)
    const cmp = await ops.animDraftPreview(tabId)
    expect(isOk(cmp)).toBe(true)
    if (isOk(cmp) && cmp.value.draftAnimText) {
      const clip = decodeBedrockAnimation(cmp.value.draftAnimText).animations[0]
      expect(clip?.tracks.some((t) => t.boneName === 'arm_r_lower')).toBe(true)
      // right_to_left 必须镜像生成 arm_l_lower（且 Y/Z 取反）
      const leftLower = clip?.tracks.find((t) => t.boneName === 'arm_l_lower')
      expect(leftLower).toBeDefined()
      expect(leftLower?.keyframes[0]?.dataPoints[0]?.pre).toEqual([15, -10, 5])
    }
  })

  it('6. 多项目 builtin://steve 会话按 projectId 隔离；RPC send=false 立即失败；closeTab 取消挂起 RPC', async () => {
    const fx = makeProjectFixture()
    const { service } = makeHarness(fx)
    const ops = service.modelAnimAgentOps
    if (!ops) throw new Error('missing ops')

    const openA = await ops.animOpen({ projectId: fx.projA.id, builtinVariant: 'steve' })
    const openB = await ops.animOpen({ projectId: fx.projB.id, builtinVariant: 'steve' })
    expect(isOk(openA) && isOk(openB)).toBe(true)
    if (isOk(openA) && isOk(openB)) {
      expect(openA.value.tabId).not.toBe(openB.value.tabId)
      expect(openA.value.windowId).not.toBe(openB.value.windowId)
    }

    const sendSpy = vi.fn(() => false)
    const sentReqs: EditorRendererRpcRequest[] = []
    const rpc = createEditorRendererRpc(
      {
        open: () => undefined,
        focus: () => true,
        close: () => undefined,
        send: (_w, _ch, payload) => {
          sentReqs.push(payload as EditorRendererRpcRequest)
          return sendSpy()
        },
        onClosed: () => () => undefined,
        setDirtyChecker: () => undefined,
        closeAll: () => undefined
      },
      { defaultTimeoutMs: 15_000 }
    )
    const t0 = Date.now()
    const fastFail = await rpc.request({
      windowId: 'w1',
      tabId: 't1',
      method: 'model-anim:render-contact-sheet',
      params: {} as never
    })
    expect(Date.now() - t0).toBeLessThan(1000)
    expect(isOk(fastFail)).toBe(false)
    if (!isOk(fastFail)) expect(fastFail.code).toBe('editor_renderer_unavailable')

    sendSpy.mockReturnValue(true)
    const pending = rpc.request({
      windowId: 'w1',
      tabId: 't_close',
      method: 'model-anim:render-contact-sheet',
      params: {} as never,
      timeoutMs: 15_000
    })
    rpc.cancelTab?.('t_close')
    const cancelled = await pending
    expect(isOk(cancelled)).toBe(false)
    if (!isOk(cancelled)) expect(cancelled.code).toBe('editor_renderer_unavailable')
    rpc.dispose?.()
  })

  it('7. 回归: closeTab 清理排队操作、physics RPC 释放会话锁不饥饿且原子撤销/检查点同步还原三端状态', async () => {
    const fx = makeProjectFixture()
    let releaseLatch: () => void = () => undefined
    const rpcLatch = new Promise<void>((resolveLatch) => {
      releaseLatch = resolveLatch
    })
    let resolveRpcReq: () => void = () => undefined
    const mockRpc: EditorRendererRpcPort = {
      request: (() =>
        new Promise((resolveReq) => {
          resolveRpcReq = () =>
            resolveReq(
              ok({
                samples: [{ timeSec: 0, position: [0, 12, 0], rotationDeg: [10, 0, 0] }],
                apexTimeSec: null,
                apexPos: null,
                bounceTimestampsSec: []
              }) as never
            )
          releaseLatch()
        })) as EditorRendererRpcPort['request'],
      reply: () => true
    }
    const { service } = makeHarness(fx, { rpc: mockRpc })
    const ops = service.modelAnimAgentOps!

    const opened = await ops.animOpen({
      projectId: fx.projA.id,
      filePath: fx.projA.modelFile,
      animationPath: fx.projA.animFile
    })
    expect(isOk(opened)).toBe(true)
    if (!isOk(opened)) return
    const tabId = opened.value.tabId
    const windowId = opened.value.windowId

    const preSidecarCp = await service.createCheckpoint({ tabId, label: 'before_any_sidecar' })
    expect(isOk(preSidecarCp)).toBe(true)
    await ops.animRigConfig({
      tabId,
      target: 'draft',
      action: 'set_dqs_bend',
      bendPatch: { enabled: true, splitTorso: true }
    })
    await ops.animDraftApply({ tabId })
    const withSidecar = await ops.animInspect({ tabId, target: 'live' })
    expect(isOk(withSidecar) && withSidecar.value.bendConfig !== null).toBe(true)
    if (isOk(preSidecarCp)) {
      await service.restoreCheckpoint({ tabId, checkpointId: preSidecarCp.value.id })
      const clearedSidecar = await ops.animInspect({ tabId, target: 'live' })
      expect(isOk(clearedSidecar) && clearedSidecar.value.bendConfig === null).toBe(true)
    }

    const simPromise = ops.animSimulatePhysics({
      tabId,
      mode: 'throw_catch',
      boneName: 'rightArm',
      startTimeSec: 0,
      endTimeSec: 0.2
    })
    await rpcLatch
    const inspectDuringRpc = await ops.animInspect({ tabId })
    expect(isOk(inspectDuringRpc)).toBe(true)
    resolveRpcReq()
    const simDone = await simPromise
    expect(isOk(simDone)).toBe(true)
    await ops.animDraftDiscard({ tabId })

    await ops.animEditTimeline({
      tabId,
      target: 'draft',
      steps: [
        {
          op: 'set_keyframe',
          boneName: 'rightArm',
          channel: 'rotation',
          timeSec: 0.25,
          value: [-60, 0, 0]
        }
      ]
    })
    await ops.animRigConfig({
      tabId,
      target: 'draft',
      action: 'set_dqs_bend',
      bendPatch: { enabled: true, splitTorso: true }
    })
    await ops.animDraftApply({ tabId })
    const cpRes = await service.createCheckpoint({ tabId, label: 'before_commit' })
    expect(isOk(cpRes)).toBe(true)

    const loadedBefore = await service.modelLoad(tabId)
    expect(
      isOk(loadedBefore) && loadedBefore.value.mountedAnim?.currentText.includes('[60, 0, 0]')
    ).toBe(true)

    await ops.animEditTimeline({
      tabId,
      target: 'live',
      steps: [
        {
          op: 'set_keyframe',
          boneName: 'rightArm',
          channel: 'rotation',
          timeSec: 0.25,
          value: [-80, 0, 0]
        }
      ]
    })
    await service.undo({ tabId })
    const afterUndo = await service.modelLoad(tabId)
    expect(isOk(afterUndo) && afterUndo.value.mountedAnim?.currentText.includes('[60, 0, 0]')).toBe(
      true
    )

    await service.undo({ tabId })
    const afterUndoAll = await ops.animInspect({ tabId, target: 'live' })
    expect(isOk(afterUndoAll) && afterUndoAll.value.bendConfig === null).toBe(true)

    if (isOk(cpRes)) {
      await service.restoreCheckpoint({ tabId, checkpointId: cpRes.value.id })
      const afterCp = await ops.animInspect({ tabId, target: 'live' })
      expect(isOk(afterCp) && afterCp.value.bendConfig !== null).toBe(true)
      const afterCpLoad = await service.modelLoad(tabId)
      expect(
        isOk(afterCpLoad) && afterCpLoad.value.mountedAnim?.currentText.includes('[60, 0, 0]')
      ).toBe(true)
    }

    const slowMutate = ops.animEditTimeline({
      tabId,
      target: 'live',
      steps: [
        {
          op: 'set_keyframe',
          boneName: 'head',
          channel: 'rotation',
          timeSec: 0.1,
          value: [5, 0, 0]
        }
      ]
    })
    const queuedAfter = ops.animDraftDiscard({ tabId })
    await service.closeTab({ windowId, tabId, force: true })
    await slowMutate
    const queuedRes = await queuedAfter
    expect(isOk(queuedRes)).toBe(false)
    if (!isOk(queuedRes)) expect(queuedRes.code).toBe('editor_tab_not_found')
  })
})
