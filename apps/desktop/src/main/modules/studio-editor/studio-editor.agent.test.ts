/** model_anim Agent 主进程会话、双宿主（session_text/mounted_anim/builtin://steve）、草稿/检查点/Undo 与 RPC 超时单测。 */
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createJsonUiEngineHost } from '@etrnex-studio/jsonui-engine'
import {
  decodeBedrockAnimation,
  type AnimationClip,
  type BoneTrack
} from '@workbench/mc-model-anim-engine'
import { isOk, ok } from '@workbench/shared'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { EditorRendererRpcRequest } from '../../../shared/dto/studio-editor'
import type { FileWatcherPort } from '../../infra/file-watcher'
import type { EditorRendererRpcPort, EditorWindowsPort } from './studio-editor.ports'
import { createStudioEditorService } from './studio-editor.service'
import { mergePhysicsTracks } from './anim-ops/anim-ops.physics-tracks'
import { createEditorRendererRpc } from './sessions'

const dirs: string[] = []
function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  dirs.push(dir)
  return dir
}
afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true })
})

function makeProject() {
  const dir = makeTempDir('nw-ma-agent-')
  const rp = join(dir, 'resource_pack')
  const bp = join(dir, 'behavior_pack')
  mkdirSync(join(rp, 'models', 'entity'), { recursive: true })
  mkdirSync(join(rp, 'animations'), { recursive: true })
  mkdirSync(join(rp, 'ui'), { recursive: true })
  mkdirSync(bp, { recursive: true })

  const uiFile = join(rp, 'ui', 'hud.json')
  writeFileSync(
    uiFile,
    JSON.stringify({ namespace: 'hud', main: { type: 'panel', size: [120, 80] } }, null, 2)
  )

  const modelFile = join(rp, 'models', 'entity', 'hero.geo.json')
  writeFileSync(
    modelFile,
    JSON.stringify(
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
              }
            ]
          }
        ]
      },
      null,
      2
    )
  )

  const animFile = join(rp, 'animations', 'hero.animation.json')
  writeFileSync(
    animFile,
    JSON.stringify(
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
              }
            }
          }
        }
      },
      null,
      2
    )
  )

  return { id: 'proj_ma_agent', name: 'AgentProj', dir, rp, bp, uiFile, modelFile, animFile }
}

function makeHarness(proj: ReturnType<typeof makeProject>, rendererRpc?: EditorRendererRpcPort) {
  const host = createJsonUiEngineHost()
  const renderSpy = vi.fn(async (opts: Parameters<typeof host.renderScene>[0]) =>
    host.renderScene(opts)
  )
  const sent: { readonly windowId: string; readonly channel: string; readonly payload: unknown }[] =
    []
  const closeListeners: ((windowId: string) => void)[] = []

  const windows: EditorWindowsPort = {
    open: () => undefined,
    focus: () => true,
    close: () => undefined,
    send: (windowId, channel, payload) => {
      sent.push({ windowId, channel, payload })
    },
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
      renderScene: renderSpy,
      invalidatePack: async (root) => host.invalidatePack(root),
      dispose: () => undefined
    },
    watcher,
    projectOf: async () =>
      ok({
        id: proj.id,
        name: proj.name,
        dir: proj.dir,
        packs: [
          { kind: 'resource' as const, path: proj.rp, name: 'RP' },
          { kind: 'behavior' as const, path: proj.bp, name: 'BP' }
        ]
      }),
    currentDevPackPath: async () => null,
    openPath: async () => undefined,
    revealPath: () => undefined,
    ...(rendererRpc ? { rendererRpc } : {}),
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }
  })
  return {
    service,
    windows,
    sent,
    renderSpy,
    triggerCloseWindow: (winId: string) => closeListeners.forEach((fn) => fn(winId))
  }
}

describe('model_anim Agent 会话多宿主、虚拟人偶、草稿事务与检查点分发', () => {
  it('支持 builtin://steve 虚拟会话只读守卫、挂载动画保存与 previewModel/attachments 同步', async () => {
    const proj = makeProject()
    const { service, sent } = makeHarness(proj)
    const ops = service.modelAnimAgentOps!

    const opened = await ops.animOpen({
      projectId: proj.id,
      builtinVariant: 'steve',
      animationPath: 'resource_pack/animations/hero.animation.json'
    })
    expect(isOk(opened)).toBe(true)
    if (!isOk(opened)) return
    expect(opened.value.virtualBuiltin).toBe(true)
    expect(opened.value.filePath).toBe('builtin://steve')
    expect(opened.value.mountedAnimPath).toBe(proj.animFile)
    expect(opened.value.clipNames).toEqual(['animation.hero.slash'])

    const sessions = await ops.animSessions({ projectId: proj.id })
    expect(isOk(sessions)).toBe(true)
    if (isOk(sessions)) {
      expect(sessions.value.tabs).toHaveLength(1)
      expect(sessions.value.tabs[0]?.filePath).toBe('builtin://steve')
    }

    // 直接保存 builtin://steve 几何体本身应被只读守卫拦截
    const roSave = await service.saveSession(opened.value.tabId)
    expect(isOk(roSave)).toBe(false)
    if (!isOk(roSave)) expect(roSave.code).toBe('studio_anim_builtin_readonly')

    // 同步 previewModel 与 attachments 到运行时并广播 sidecar scene-changed
    const synced = await ops.syncAnimMeta({
      tabId: opened.value.tabId,
      previewModel: { kind: 'builtin', variant: 'alex', name: 'alex' },
      attachments: [
        {
          id: 'sword_1',
          filePath: 'resource_pack/models/entity/hero.geo.json',
          targetBone: 'rightArm',
          offset: [0, 0, 0],
          rotationDeg: [0, 0, 0],
          scale: [1, 1, 1]
        }
      ]
    })
    expect(isOk(synced)).toBe(true)
    expect(
      sent.some(
        (m) =>
          m.channel === 'studio-editor:scene-changed' &&
          (m.payload as { scope?: string }).scope === 'sidecar'
      )
    ).toBe(true)

    const inspected = await ops.animInspect({ tabId: opened.value.tabId, timeSec: 0.25 })
    expect(isOk(inspected)).toBe(true)
    if (isOk(inspected)) {
      expect(inspected.value.targetSource).toBe('mounted_anim')
      expect(inspected.value.previewModel?.variant).toBe('alex')
      expect(inspected.value.attachments).toHaveLength(1)
    }

    // 挂载了 .animation.json 时允许经 animValidateSave 保存动作文件
    const savedAnim = await ops.animValidateSave({
      tabId: opened.value.tabId,
      confirmSave: true,
      targetPlatform: 'bedrock'
    })
    expect(isOk(savedAnim)).toBe(true)
    if (isOk(savedAnim)) {
      expect(savedAnim.value.saved).toBe(true)
      expect(savedAnim.value.filesToWrite).toContain(proj.animFile)
    }
  })

  it('在 session_text 与 mounted_anim 间正确隔离草稿、校验 baseChanged 守卫并支持检查点与 Undo/Redo', async () => {
    const proj = makeProject()
    const { service, renderSpy } = makeHarness(proj)
    const ops = service.modelAnimAgentOps!

    // 1. 直接打开 .animation.json（session_text）
    const animOpen = await ops.animOpen({
      projectId: proj.id,
      filePath: 'resource_pack/animations/hero.animation.json'
    })
    expect(isOk(animOpen)).toBe(true)
    if (!isOk(animOpen)) return
    const tabId = animOpen.value.tabId

    const cpBefore = await service.createCheckpoint({ tabId, label: 'initial' })
    expect(isOk(cpBefore)).toBe(true)
    if (!isOk(cpBefore)) return

    // 时间轴原子批量失败回滚：第 2 步缺少参数时第 1 步也不写入 draft
    const failedBatch = await ops.animEditTimeline({
      tabId,
      target: 'draft',
      steps: [
        {
          op: 'set_keyframe',
          boneName: 'head',
          channel: 'rotation',
          timeSec: 0.2,
          value: [15, 0, 0]
        },
        { op: 'delete_keyframe', boneName: 'missingBone', channel: 'rotation', timeSec: 99 }
      ]
    })
    expect(isOk(failedBatch)).toBe(false)
    if (!isOk(failedBatch)) expect(failedBatch.code).toBe('studio_anim_timeline_step_invalid')
    const previewAfterRollback = await ops.animDraftPreview(tabId)
    expect(isOk(previewAfterRollback) && !previewAfterRollback.value.hasDraft).toBe(true)

    // 正常写入 draft（含战斗窗口与事件轨）
    const okBatch = await ops.animEditTimeline({
      tabId,
      target: 'draft',
      steps: [
        {
          op: 'set_keyframe',
          boneName: 'head',
          channel: 'rotation',
          timeSec: 0.2,
          value: [18, 0, 0]
        },
        {
          op: 'set_combat_window',
          combatId: 'cf_windup',
          combatKind: 'windup',
          startTimeSec: 0,
          endTimeSec: 0.3,
          label: '前摇'
        },
        {
          op: 'set_effect_event',
          effectKind: 'sound_effects',
          timeSec: 0.4,
          effectName: 'mob.player.attack.sweep'
        }
      ]
    })
    expect(isOk(okBatch)).toBe(true)

    // 先手动改写 live 造成 baseChanged=true
    const liveMut = await ops.animEditTimeline({
      tabId,
      target: 'live',
      steps: [
        {
          op: 'set_keyframe',
          boneName: 'body',
          channel: 'rotation',
          timeSec: 0.1,
          value: [0, 12, 0]
        }
      ]
    })
    expect(isOk(liveMut)).toBe(true)

    const previewConflict = await ops.animDraftPreview(tabId)
    expect(isOk(previewConflict)).toBe(true)
    if (isOk(previewConflict)) {
      expect(previewConflict.value.hasDraft).toBe(true)
      expect(previewConflict.value.baseChanged).toBe(true)
    }

    // 未应用 draft 时 confirmSave=true 且未传 includeDraft 必须拦截
    const blockedSave = await ops.animValidateSave({ tabId, confirmSave: true })
    expect(isOk(blockedSave)).toBe(false)
    if (!isOk(blockedSave)) expect(blockedSave.code).toBe('studio_anim_pending_draft_unapplied')

    // baseChanged=true 且未传 overwrite=true 时 apply 被拦截
    const blockedApply = await ops.animDraftApply({ tabId, overwrite: false })
    expect(isOk(blockedApply)).toBe(false)
    if (!isOk(blockedApply)) expect(blockedApply.code).toBe('studio_anim_draft_base_changed')

    // overwrite=true 应用成功，且支持 Undo / Redo 与检查点回滚（绝不调用 JSON UI renderScene）
    renderSpy.mockClear()
    const applied = await ops.animDraftApply({ tabId, overwrite: true })
    expect(isOk(applied)).toBe(true)
    if (isOk(applied)) {
      expect(applied.value.applied).toBe(true)
      expect(applied.value.canUndo).toBe(true)
      expect(applied.value.text).toContain('mob.player.attack.sweep')
    }

    const undone = await service.undo({ tabId })
    expect(isOk(undone)).toBe(true)
    const afterUndoInspect = await ops.animInspect({ tabId, includeTracks: true })
    expect(isOk(afterUndoInspect)).toBe(true)
    if (isOk(afterUndoInspect)) {
      expect(afterUndoInspect.value.clips[0]?.effectEvents).toHaveLength(0)
    }

    const redone = await service.redo({ tabId })
    expect(isOk(redone)).toBe(true)
    const afterRedoInspect = await ops.animInspect({ tabId, includeTracks: true })
    expect(isOk(afterRedoInspect)).toBe(true)
    if (isOk(afterRedoInspect)) {
      expect(afterRedoInspect.value.clips[0]?.effectEvents).toHaveLength(1)
    }

    const restored = await service.restoreCheckpoint({
      tabId,
      checkpointId: cpBefore.value.id,
      notifyRenderer: true
    })
    expect(isOk(restored)).toBe(true)
    const afterRestoreInspect = await ops.animInspect({ tabId, includeTracks: true })
    expect(isOk(afterRestoreInspect)).toBe(true)
    if (isOk(afterRestoreInspect)) {
      const tracks = (
        afterRestoreInspect.value.clips[0] as
          { readonly tracks?: readonly { readonly boneName: string }[] } | undefined
      )?.tracks
      const headTrack = tracks?.find((t) => t.boneName === 'head')
      expect(headTrack).toBeUndefined()
    }
    expect(renderSpy).not.toHaveBeenCalled()
  })

  it('执行 Pose IK、解析/RPC 物理模拟抽稀烘焙与严格确认落盘，并验证渲染器 RPC 超时与窗口关闭保护', async () => {
    const proj = makeProject()
    const rpcReqSpy = vi.fn(async (input: { readonly method: string }) => {
      if (input.method === 'model-anim:render-contact-sheet') {
        return ok({ pngBase64: 'AQID', width: 256, height: 256, cellCount: 1 })
      }
      return ok({
        samples: [
          { timeSec: 0, position: [0, 10, 0] as const, rotationDeg: [0, 0, 0] as const },
          { timeSec: 0.25, position: [6, 18, 0] as const, rotationDeg: [25, 0, 0] as const },
          { timeSec: 0.5, position: [12, 2, 0] as const, rotationDeg: [60, 0, 0] as const },
          { timeSec: 0.75, position: [15, 6, 0] as const, rotationDeg: [75, 0, 0] as const },
          { timeSec: 1.0, position: [18, 0, 0] as const, rotationDeg: [90, 0, 0] as const }
        ],
        apexTimeSec: 0.25,
        apexPos: [6, 18, 0] as const,
        bounceTimestampsSec: [0.5]
      })
    })
    const { service } = makeHarness(proj, {
      request: rpcReqSpy as unknown as EditorRendererRpcPort['request'],
      reply: () => true
    })
    const ops = service.modelAnimAgentOps!

    const opened = await ops.animOpen({
      projectId: proj.id,
      filePath: 'resource_pack/models/entity/hero.geo.json',
      animationPath: 'resource_pack/animations/hero.animation.json'
    })
    expect(isOk(opened)).toBe(true)
    if (!isOk(opened)) return
    const tabId = opened.value.tabId

    // 1. Pose IK + groundFeet 写入 draft
    const ikRes = await ops.animPoseIk({
      tabId,
      target: 'draft',
      timeSec: 0.4,
      limbs: [{ chain: 'arm_r', targetWorld: [-8, 22, 6] }],
      groundFeet: true
    })
    expect(isOk(ikRes)).toBe(true)
    if (isOk(ikRes)) {
      expect(ikRes.value.solvedBones.length).toBeGreaterThan(0)
    }

    // 2. Contact sheet RPC 附带纯 TS 诊断指标
    const sheetRes = await ops.animRenderSheet({
      tabId,
      target: 'overlay',
      timestamps: [0, 0.4],
      views: ['three_quarter']
    })
    expect(isOk(sheetRes)).toBe(true)
    if (isOk(sheetRes)) {
      expect(sheetRes.value.pngBase64).toBe('AQID')
      expect(sheetRes.value.diagnosticsByTime).toHaveLength(2)
    }

    // 3. 物理模拟（obb_bounce via RPC + apex_aim pure TS）
    const bounceRes = await ops.animSimulatePhysics({
      tabId,
      mode: 'obb_bounce',
      boneName: 'rightArm',
      startTimeSec: 0,
      endTimeSec: 1,
      startPos: [0, 10, 0],
      targetPos: [18, 0, 0]
    })
    expect(isOk(bounceRes)).toBe(true)
    if (isOk(bounceRes)) {
      expect(bounceRes.value.apexTimeSec).toBe(0.25)
      expect(bounceRes.value.bounceTimestampsSec).toEqual([0.5])
      expect(bounceRes.value.keyframeCount).toBeGreaterThan(0)
    }

    const drySave = await ops.animValidateSave({ tabId, confirmSave: false })
    expect(isOk(drySave)).toBe(true)
    if (isOk(drySave)) {
      expect(drySave.value.saved).toBe(false)
      expect(drySave.value.pendingDraft).toBe(true)
    }

    const realSave = await ops.animValidateSave({
      tabId,
      confirmSave: true,
      includeDraft: true
    })
    expect(isOk(realSave)).toBe(true)
    if (isOk(realSave)) {
      expect(realSave.value.saved).toBe(true)
    }
    const diskText = readFileSync(proj.animFile, 'utf8')
    expect(decodeBedrockAnimation(diskText).animations[0]?.tracks.length).toBeGreaterThan(0)

    // 4. 独立验证 createEditorRendererRpc 超时与窗口关闭熔断
    const sentReqs: EditorRendererRpcRequest[] = []
    const onCloseHandlers: ((w: string) => void)[] = []
    const realRpc = createEditorRendererRpc(
      {
        open: () => undefined,
        focus: () => true,
        close: () => undefined,
        send: (_w, _ch, payload) => {
          sentReqs.push(payload as EditorRendererRpcRequest)
          return true
        },
        onClosed: (fn) => (onCloseHandlers.push(fn), () => undefined),
        setDirtyChecker: () => undefined,
        closeAll: () => undefined
      },
      { defaultTimeoutMs: 60 }
    )
    const sheetParams = {
      tabId,
      clipName: 'c',
      targetMode: 'live' as const,
      animText: '{}',
      draftAnimText: null,
      sidecarJson: null,
      draftSidecarJson: null,
      timestamps: [0],
      views: ['front' as const],
      cellWidth: 128,
      cellHeight: 128,
      showGuides: false,
      previewModel: null,
      attachments: []
    }
    const timedOut = await realRpc.request({
      windowId: 'ew_1',
      tabId,
      method: 'model-anim:render-contact-sheet',
      params: sheetParams
    })
    expect(isOk(timedOut)).toBe(false)
    if (!isOk(timedOut)) expect(timedOut.code).toBe('editor_renderer_rpc_timeout')

    const closePromise = realRpc.request({
      windowId: 'ew_close',
      tabId,
      method: 'model-anim:render-contact-sheet',
      params: sheetParams,
      timeoutMs: 5000
    })
    for (const fn of onCloseHandlers) fn('ew_close')
    const closedRes = await closePromise
    expect(isOk(closedRes)).toBe(false)
    if (!isOk(closedRes)) expect(closedRes.code).toBe('editor_renderer_unavailable')
    realRpc.dispose?.()
  })

  it('62 步合法后第 63 步失败整批原子回滚且拒绝越界路径/损坏 JSON', async () => {
    const proj = makeProject()
    const { service } = makeHarness(proj)
    const ops = service.modelAnimAgentOps!

    const outside = await ops.animOpen({
      projectId: proj.id,
      filePath: '../outside.animation.json'
    })
    expect(isOk(outside)).toBe(false)
    if (!isOk(outside)) expect(outside.code).toBe('editor_file_outside_project')

    const opened = await ops.animOpen({
      projectId: proj.id,
      filePath: 'resource_pack/animations/hero.animation.json'
    })
    expect(isOk(opened)).toBe(true)
    if (!isOk(opened)) return
    const tabId = opened.value.tabId

    const steps63 = [
      ...Array.from({ length: 62 }, (_, i) => ({
        op: 'set_keyframe' as const,
        boneName: 'head',
        channel: 'rotation' as const,
        timeSec: Number((i * 0.01).toFixed(2)),
        value: [i, 0, 0] as [number, number, number]
      })),
      {
        op: 'delete_keyframe' as const,
        boneName: 'missingBone',
        channel: 'rotation' as const,
        timeSec: 9.9
      }
    ]
    const rollbackRes = await ops.animEditTimeline({ tabId, target: 'draft', steps: steps63 })
    expect(isOk(rollbackRes)).toBe(false)
    if (!isOk(rollbackRes)) expect(rollbackRes.code).toBe('studio_anim_timeline_step_invalid')
    const preview = await ops.animDraftPreview(tabId)
    expect(isOk(preview) && !preview.value.hasDraft).toBe(true)

    // 损坏 JSON 必须在 confirmSave=true 时拦截且零写盘
    const badJson = '{ broken json'
    writeFileSync(proj.animFile, badJson)
    const badHarness = makeHarness(proj)
    const badOps = badHarness.service.modelAnimAgentOps!
    const badOpened = await badOps.animOpen({
      projectId: proj.id,
      filePath: 'resource_pack/animations/hero.animation.json'
    })
    expect(isOk(badOpened)).toBe(true)
    if (isOk(badOpened)) {
      const badSave = await badOps.animValidateSave({
        tabId: badOpened.value.tabId,
        confirmSave: true
      })
      expect(isOk(badSave)).toBe(false)
      if (!isOk(badSave)) expect(badSave.code).toBe('studio_anim_validation_failed')
      expect(readFileSync(proj.animFile, 'utf8')).toBe(badJson)
    }
  })

  it('回归：仅修改关键帧时不应产生虚假 Sidecar 变更（不额外生成 .rig.json）', async () => {
    const proj = makeProject()
    const { service } = makeHarness(proj)
    const ops = service.modelAnimAgentOps!
    const opened = await ops.animOpen({
      projectId: proj.id,
      filePath: 'resource_pack/animations/hero.animation.json'
    })
    if (!isOk(opened)) return
    const tabId = opened.value.tabId

    await ops.animEditTimeline({
      tabId,
      target: 'draft',
      steps: [
        {
          op: 'set_keyframe',
          boneName: 'head',
          channel: 'rotation',
          timeSec: 0.2,
          value: [10, 0, 0]
        }
      ]
    })
    const cmp = await ops.animDraftPreview(tabId)
    expect(isOk(cmp)).toBe(true)
    if (isOk(cmp)) {
      expect(cmp.value.summary?.hasSidecarChanges).toBe(false)
    }
    const applied = await ops.animDraftApply({ tabId })
    expect(isOk(applied)).toBe(true)
    if (isOk(applied)) {
      expect(applied.value.sidecarApplied).toBe(false)
    }
    const dry = await ops.animValidateSave({ tabId, confirmSave: false })
    expect(isOk(dry)).toBe(true)
    if (isOk(dry)) {
      expect(dry.value.filesToWrite).toEqual([proj.animFile])
    }
  })

  it('回归：包含战斗帧窗口变更的草稿应用后支持完整 Undo/Redo 回退与重做', async () => {
    const proj = makeProject()
    const { service } = makeHarness(proj)
    const ops = service.modelAnimAgentOps!
    const opened = await ops.animOpen({
      projectId: proj.id,
      filePath: 'resource_pack/animations/hero.animation.json'
    })
    if (!isOk(opened)) return
    const tabId = opened.value.tabId

    await ops.animEditTimeline({
      tabId,
      target: 'draft',
      steps: [
        {
          op: 'set_keyframe',
          boneName: 'head',
          channel: 'rotation',
          timeSec: 0.2,
          value: [15, 0, 0]
        },
        {
          op: 'set_combat_window',
          combatId: 'cw_undo_1',
          combatKind: 'active',
          startTimeSec: 0.1,
          endTimeSec: 0.4,
          label: 'Hit'
        }
      ]
    })
    await ops.animDraftApply({ tabId })
    await service.undo({ tabId })
    const afterUndo = await ops.animInspect({ tabId })
    expect(isOk(afterUndo)).toBe(true)
    if (isOk(afterUndo)) {
      expect(afterUndo.value.clips[0]?.combatFrames).toEqual([])
    }
    await service.redo({ tabId })
    const afterRedo = await ops.animInspect({ tabId })
    expect(isOk(afterRedo)).toBe(true)
    if (isOk(afterRedo)) {
      expect(afterRedo.value.clips[0]?.combatFrames).toHaveLength(1)
    }
  })

  it('回归：builtin://steve 无挂载动画时 validate_save 失败不得销毁待应用草稿，且 animOpen/rig_config 拦截非法挂载与越界路径', async () => {
    const proj = makeProject()
    const { service } = makeHarness(proj)
    const ops = service.modelAnimAgentOps!

    const nonAnimMount = await ops.animOpen({
      projectId: proj.id,
      builtinVariant: 'steve',
      animationPath: 'resource_pack/ui/hud.json'
    })
    expect(isOk(nonAnimMount)).toBe(false)
    if (!isOk(nonAnimMount)) expect(nonAnimMount.code).toBe('editor_animation_path_invalid')

    const opened = await ops.animOpen({ projectId: proj.id, builtinVariant: 'steve' })
    if (!isOk(opened)) return
    const tabId = opened.value.tabId

    await ops.animRigConfig({
      tabId,
      target: 'draft',
      action: 'set_dqs_bend',
      bendPatch: { enabled: true, splitTorso: true }
    })
    const failSave = await ops.animValidateSave({ tabId, confirmSave: true, includeDraft: true })
    expect(isOk(failSave)).toBe(false)
    if (!isOk(failSave)) expect(failSave.code).toBe('studio_anim_builtin_readonly')
    const draftAfter = await ops.animDraftPreview(tabId)
    expect(isOk(draftAfter) && draftAfter.value.hasDraft).toBe(true)

    const swRes = await ops.animRigConfig({
      tabId,
      action: 'switch_preview_model',
      previewModelPath: '../../outside/secret.geo.json'
    })
    expect(isOk(swRes)).toBe(false)
    if (!isOk(swRes)) expect(swRes.code).toBe('editor_file_outside_project')
  })

  it('回归: sidecar_only 的 .geo.json 零动画挂载编辑与保存绝不截断宿主几何体，且 render_sheet 绑定 Pose 正常', async () => {
    const proj = makeProject()
    const beforeGeo = readFileSync(proj.modelFile, 'utf8')
    const rpcSpy = vi.fn(async (_req: { params: Record<string, unknown> }) =>
      ok({ pngBase64: 'iVBORw0KGgo=', width: 256, height: 256, cellCount: 3 })
    )
    const { service } = makeHarness(proj, {
      request: async (req) => rpcSpy(req as never) as never,
      reply: () => false,
      cancelTab: () => undefined,
      dispose: () => undefined
    })
    const ops = service.modelAnimAgentOps!
    const opened = await ops.animOpen({ projectId: proj.id, filePath: proj.modelFile })
    expect(isOk(opened)).toBe(true)
    if (!isOk(opened)) return
    const tabId = opened.value.tabId

    // 无挂载动画时编辑 Sidecar 草稿（set_stance_pose）
    const cfg = await ops.animRigConfig({
      tabId,
      target: 'draft',
      action: 'set_stance_pose',
      stancePatch: { enabled: true, squatDepth: 0.2, armBend: 18 }
    })
    expect(isOk(cfg)).toBe(true)

    const preview = await ops.animDraftPreview(tabId)
    expect(isOk(preview)).toBe(true)
    if (isOk(preview)) {
      expect(preview.value.targetSource).toBe('sidecar_only')
      expect(preview.value.baseAnimText).toBeNull()
      expect(preview.value.draftAnimText).toBeNull()
      expect(preview.value.diffs.some((d) => d.boneName === 'stanceBasePose')).toBe(true)
    }

    const applied = await ops.animDraftApply({ tabId })
    expect(isOk(applied)).toBe(true)
    if (isOk(applied)) {
      expect(applied.value.targetSource).toBe('sidecar_only')
      expect(applied.value.text).toBeNull()
    }
    expect(readFileSync(proj.modelFile, 'utf8')).toBe(beforeGeo)

    const sheet = await ops.animRenderSheet({ tabId })
    expect(isOk(sheet)).toBe(true)
    expect(rpcSpy).toHaveBeenCalled()

    const saved = await ops.animValidateSave({ tabId, confirmSave: true })
    expect(isOk(saved)).toBe(true)
    if (isOk(saved)) {
      expect(saved.value.saved).toBe(true)
      expect(saved.value.filesToWrite.some((f) => f.endsWith('.geo.json'))).toBe(false)
      expect(saved.value.filesToWrite.some((f) => f.endsWith('.rig.json'))).toBe(true)
    }
    expect(readFileSync(proj.modelFile, 'utf8')).toBe(beforeGeo)
  })

  it('回归: pose_ik 保留未改动骨骼、消费 pelvis.targetWorld/stanceBasePose 并展开 DQS 骨骼；inspect 坐标四舍五入至 4 位', async () => {
    const proj = makeProject()
    const { service } = makeHarness(proj)
    const ops = service.modelAnimAgentOps!
    const opened = await ops.animOpen({
      projectId: proj.id,
      builtinVariant: 'steve',
      animationPath: proj.animFile
    })
    expect(isOk(opened)).toBe(true)
    if (!isOk(opened)) return
    const tabId = opened.value.tabId

    await ops.animRigConfig({
      tabId,
      target: 'live',
      action: 'set_dqs_bend',
      bendPatch: { enabled: true, splitTorso: true }
    })
    await ops.animRigConfig({
      tabId,
      target: 'live',
      action: 'set_stance_pose',
      stancePatch: { enabled: true, squatDepth: 0.15, armBend: 20 }
    })

    const ik = await ops.animPoseIk({
      tabId,
      target: 'draft',
      timeSec: 0.25,
      pelvis: { targetWorld: [0, 10, 0] },
      limbs: [{ chain: 'arm_l', targetWorld: [8, 18, 6] }]
    })
    expect(isOk(ik)).toBe(true)
    const cmp = await ops.animDraftPreview(tabId)
    expect(isOk(cmp)).toBe(true)
    if (isOk(cmp) && cmp.value.draftAnimText) {
      const clips = decodeBedrockAnimation(cmp.value.draftAnimText).animations
      const slash = clips.find((c) => c.name === 'animation.hero.slash')
      const headTrack = slash?.tracks.find((t) => t.boneName.toLowerCase() === 'head')
      // 未参与 IK 的 head 不应被写入无意义关键帧
      expect(headTrack).toBeUndefined()
      // pelvis.targetWorld 应驱动 body/pelvis 产生位置关键帧
      const pelvisPosTrack = slash?.tracks.find(
        (t) =>
          (t.boneName.toLowerCase() === 'body' || t.boneName.toLowerCase() === 'pelvis') &&
          t.channel === 'position'
      )
      expect(pelvisPosTrack?.keyframes.some((k) => Math.abs(k.time - 0.25) < 1e-4)).toBe(true)
    }

    const insp = await ops.animInspect({ tabId, target: 'live' })
    expect(isOk(insp)).toBe(true)
    if (isOk(insp)) {
      expect(insp.value.bones.length).toBeGreaterThan(6)
      for (const b of insp.value.bones as readonly {
        origin?: readonly number[]
        worldPos?: readonly number[]
        localPos?: readonly number[]
        localRotDeg?: readonly number[]
      }[]) {
        expect(b.origin?.length).toBe(3)
        expect(b.worldPos?.length).toBe(3)
        for (const n of [
          ...(b.origin ?? []),
          ...(b.worldPos ?? []),
          ...(b.localPos ?? []),
          ...(b.localRotDeg ?? [])
        ]) {
          expect(Number(n.toFixed(4))).toBe(n)
        }
      }
    }
  })

  it('回归: physics(apex_aim/space_switch/secondary_spring/Rapier RPC) 与 timeline(bezier/mirror/scale_speed/captureStance/poseScope)', async () => {
    const proj = makeProject()
    const rpcSpy = vi.fn(async (_req: unknown) =>
      ok({
        samples: [{ timeSec: 0.2, position: [0, 8, 4], rotationDeg: [10, 0, 0] }],
        apexTimeSec: 0.2,
        apexPos: [0, 8, 4] as [number, number, number],
        bounceTimestampsSec: []
      })
    )
    const { service } = makeHarness(proj, {
      request: async (req) => rpcSpy(req) as never,
      reply: () => false,
      cancelTab: () => undefined,
      dispose: () => undefined
    })
    const ops = service.modelAnimAgentOps!
    const opened = await ops.animOpen({
      projectId: proj.id,
      builtinVariant: 'steve',
      animationPath: proj.animFile
    })
    expect(isOk(opened)).toBe(true)
    if (!isOk(opened)) return
    const tabId = opened.value.tabId

    // 1) Timeline: bezier 手柄、arm_r_lower 镜像保留、scale_speed 更新 clip.length
    const tl = await ops.animEditTimeline({
      tabId,
      target: 'draft',
      steps: [
        {
          op: 'set_keyframe',
          boneName: 'arm_r_lower',
          channel: 'rotation',
          timeSec: 0.2,
          value: [15, 0, 0]
        },
        {
          op: 'set_bezier_handles',
          boneName: 'rightArm',
          channel: 'rotation',
          timeSec: 0.5,
          bezierIn: [-0.2, 5],
          bezierOut: [0.2, -5]
        },
        { op: 'mirror_pose', mirrorMode: 'right_to_left' },
        { op: 'scale_speed', speedScale: 0.5 }
      ]
    })
    expect(isOk(tl)).toBe(true)
    if (isOk(tl)) {
      const cmp = await ops.animDraftPreview(tabId)
      if (isOk(cmp) && cmp.value.draftAnimText) {
        const clip = decodeBedrockAnimation(cmp.value.draftAnimText).animations[0]
        expect(clip?.length).toBeGreaterThanOrEqual(2)
        expect(clip?.tracks.some((t) => t.boneName === 'arm_r_lower')).toBe(true)
      }
    }

    // 2) Stance captureFromClipTimeSec & poseScope
    const capStance = await ops.animRigConfig({
      tabId,
      target: 'live',
      action: 'set_stance_pose',
      stancePatch: { enabled: true, captureFromClipTimeSec: 0.5 }
    })
    expect(isOk(capStance)).toBe(true)
    await ops.animRigConfig({
      tabId,
      action: 'save_pose',
      poseName: 'combat_pose',
      timeSec: 0.5,
      poseScope: 'upper_body'
    })
    const applyPose = await ops.animRigConfig({
      tabId,
      target: 'draft',
      action: 'apply_pose',
      poseName: 'combat_pose',
      poseScope: 'upper_body',
      timeSec: 0.75
    })
    expect(isOk(applyPose)).toBe(true)

    // 3) Physics: apex_aim + space_switch + secondary_spring + Rapier RPC forwarding
    const apex = await ops.animSimulatePhysics({
      tabId,
      target: 'draft',
      mode: 'apex_aim',
      boneName: 'rightArm',
      startTimeSec: 0.2,
      startPos: [0, 12, 0],
      targetPos: [0, 12, 16],
      arcHeightOffset: 10
    })
    expect(isOk(apex)).toBe(true)
    const afterApex = await ops.animDraftPreview(tabId)
    if (isOk(afterApex) && afterApex.value.draftAnimText) {
      const slash = decodeBedrockAnimation(afterApex.value.draftAnimText).animations[0]
      const rightPos = slash?.tracks.find(
        (t) => t.boneName === 'rightArm' && t.channel === 'position'
      )
      // apex_aim 的首帧应落在 startTimeSec 附近且区间外关键帧仍保留
      expect(rightPos?.keyframes[0]?.time).toBeGreaterThanOrEqual(0.2 - 1e-3)
      const rightRot = slash?.tracks.find(
        (t) => t.boneName === 'rightArm' && t.channel === 'rotation'
      )
      expect(rightRot?.keyframes.some((k) => k.time >= 1.99)).toBe(true)
    }

    const sw = await ops.animSimulatePhysics({
      tabId,
      target: 'draft',
      mode: 'space_switch',
      boneName: 'rightArm',
      spaceTarget: 'world',
      startTimeSec: 0,
      endTimeSec: 0.5
    })
    expect(isOk(sw)).toBe(true)
    const afterSw = await ops.animDraftPreview(tabId)
    if (isOk(afterSw) && afterSw.value.draftAnimText) {
      const slash = decodeBedrockAnimation(afterSw.value.draftAnimText).animations[0]
      const rightRot = slash?.tracks.find(
        (t) => t.boneName === 'rightArm' && t.channel === 'rotation'
      )
      expect(rightRot?.keyframes.some((k) => k.time >= 0 && k.time <= 0.5)).toBe(true)
      expect(rightRot?.keyframes.some((k) => k.time >= 1.99)).toBe(true)
    }

    const spr = await ops.animSimulatePhysics({
      tabId,
      target: 'draft',
      mode: 'secondary_spring',
      boneName: 'body',
      startTimeSec: 0,
      endTimeSec: 0.5
    })
    expect(isOk(spr)).toBe(true)

    const rapier = await ops.animSimulatePhysics({
      tabId,
      target: 'draft',
      mode: 'throw_catch',
      boneName: 'rightArm',
      clipName: 'animation.hero.slash',
      startTimeSec: 0,
      endTimeSec: 0.4,
      targetPos: [0, 10, 12],
      arcHeightOffset: 24
    })
    expect(isOk(rapier)).toBe(true)
    expect(rpcSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        method: 'model-anim:simulate-physics',
        params: expect.objectContaining({
          clipName: 'animation.hero.slash',
          arcHeightOffset: 24
        })
      })
    )
  })

  it('回归: RPC fast-fail 与 cancelTab；同长度关键帧数值/插值 diff；基态冲突 overwrite 校验', async () => {
    const rpcSend = vi.fn(() => false)
    const unavailableHandlers: ((winId: string) => void)[] = []
    const rpc = createEditorRendererRpc(
      {
        open: () => undefined,
        focus: () => true,
        close: () => undefined,
        send: rpcSend,
        onClosed: () => () => undefined,
        onUnavailable: (fn) => {
          unavailableHandlers.push(fn)
          return () => undefined
        },
        setDirtyChecker: () => undefined,
        closeAll: () => undefined
      },
      { defaultTimeoutMs: 5000 }
    )
    const fastFail = await rpc.request({
      windowId: 'win_dead',
      tabId: 'tab_dead',
      method: 'model-anim:render-contact-sheet',
      params: {} as never
    })
    expect(isOk(fastFail)).toBe(false)
    if (!isOk(fastFail)) expect(fastFail.code).toBe('editor_renderer_unavailable')

    rpcSend.mockReturnValue(true)
    const pendingByTab = rpc.request({
      windowId: 'win_ok',
      tabId: 'tab_closed',
      method: 'model-anim:render-contact-sheet',
      params: {} as never
    })
    rpc.cancelTab?.('tab_closed')
    const tabCancelled = await pendingByTab
    expect(isOk(tabCancelled)).toBe(false)

    // 同长度数值修改 diff 与 baseChanged overwrite 拦截
    const proj = makeProject()
    const { service } = makeHarness(proj)
    const ops = service.modelAnimAgentOps!
    const opened = await ops.animOpen({
      projectId: proj.id,
      builtinVariant: 'steve',
      animationPath: proj.animFile
    })
    if (!isOk(opened)) return
    const tabId = opened.value.tabId

    await ops.animEditTimeline({
      tabId,
      target: 'draft',
      steps: [
        {
          op: 'set_keyframe',
          boneName: 'rightArm',
          channel: 'rotation',
          timeSec: 0.5,
          value: [-90, 0, 0],
          interpolation: 'catmullrom'
        }
      ]
    })
    const diffRes = await ops.animDraftPreview(tabId)
    expect(isOk(diffRes)).toBe(true)
    if (isOk(diffRes)) {
      const entry = diffRes.value.diffs.find((d) => d.boneName === 'rightArm')
      expect(entry?.details.some((l) => l.includes('modified'))).toBe(true)
    }

    // 修改 live 触发 baseChanged=true
    await ops.animEditTimeline({
      tabId,
      target: 'live',
      steps: [
        {
          op: 'set_keyframe',
          boneName: 'head',
          channel: 'rotation',
          timeSec: 0,
          value: [5, 0, 0]
        }
      ]
    })
    const blockedApply = await ops.animDraftApply({ tabId })
    expect(isOk(blockedApply)).toBe(false)
    if (!isOk(blockedApply)) expect(blockedApply.code).toBe('studio_anim_draft_base_changed')

    const blockedSave = await ops.animValidateSave({
      tabId,
      includeDraft: true,
      confirmSave: true,
      overwrite: false
    })
    expect(isOk(blockedSave)).toBe(false)
    if (!isOk(blockedSave)) expect(blockedSave.code).toBe('studio_anim_draft_base_changed')

    const okSave = await ops.animValidateSave({
      tabId,
      includeDraft: true,
      confirmSave: true,
      overwrite: true
    })
    expect(isOk(okSave) && okSave.value.saved).toBe(true)
  })

  it('回归: 开启 DQS 弯曲后 validate_save 只落盘未展开的原始 rigMeta', async () => {
    const proj = makeProject()
    const { service } = makeHarness(proj)
    const ops = service.modelAnimAgentOps!
    const opened = await ops.animOpen({
      projectId: proj.id,
      builtinVariant: 'steve',
      animationPath: proj.animFile
    })
    expect(isOk(opened)).toBe(true)
    if (!isOk(opened)) return
    const tabId = opened.value.tabId

    await ops.animRigConfig({
      tabId,
      target: 'draft',
      action: 'set_dqs_bend',
      bendPatch: { enabled: true, splitTorso: true }
    })
    const saved = await ops.animValidateSave({
      tabId,
      includeDraft: true,
      confirmSave: true
    })
    expect(isOk(saved) && saved.value.saved).toBe(true)
    if (isOk(saved)) {
      const rigPath = saved.value.filesToWrite.find((f) => f.endsWith('.rig.json'))
      expect(rigPath).toBeTruthy()
      if (rigPath) {
        const diskRig = JSON.parse(readFileSync(rigPath, 'utf8')) as {
          rigMeta: { skeletonKind: string; boneRoles: Record<string, string> }
        }
        expect(diskRig.rigMeta.skeletonKind).toBe('humanoid_6')
        expect(diskRig.rigMeta.boneRoles['arm_r_lower']).toBeUndefined()
      }
    }
    const reinspected = await ops.animInspect({ tabId, target: 'live' })
    expect(isOk(reinspected) && reinspected.value.bones.length > 6).toBe(true)
  })

  it('回归: 静态旋转骨骼在关闭 stanceBasePose 时执行 Euler 补偿并设置 quaternionInterpolation=false，启用时跳过补偿并保留原标志', async () => {
    const baseClip: AnimationClip = {
      id: 'clip_1',
      name: 'animation.hero.slash',
      length: 1,
      loop: 'once',
      override: false,
      snapping: 24,
      effects: [],
      tracks: [
        {
          boneName: 'rightArm',
          channel: 'rotation',
          quaternionInterpolation: true,
          keyframes: [
            {
              id: 'kf_0',
              time: 0,
              interpolation: 'linear',
              uniform: true,
              dataPoints: [{ pre: [0, 0, 0] }]
            }
          ]
        }
      ]
    }
    const posTrack: BoneTrack = {
      boneName: 'rightArm',
      channel: 'position',
      keyframes: [
        {
          id: 'kf_pos_0',
          time: 0,
          interpolation: 'linear',
          uniform: true,
          dataPoints: [{ pre: [0, 0, 0] }]
        }
      ]
    }
    const rotTrackIn: BoneTrack = {
      boneName: 'rightArm',
      channel: 'rotation',
      keyframes: [
        {
          id: 'kf_rot_0',
          time: 0,
          interpolation: 'linear',
          uniform: true,
          dataPoints: [{ pre: [15, 45, 10] }]
        }
      ]
    }
    const eulerClip = mergePhysicsTracks(baseClip, [posTrack, rotTrackIn], {
      startTimeSec: 0,
      endTimeSec: 0.3,
      forceEulerRot: true
    })
    expect(
      eulerClip.tracks.find((t) => t.boneName === 'rightArm' && t.channel === 'rotation')
        ?.quaternionInterpolation
    ).toBe(false)

    const quatClip = mergePhysicsTracks(baseClip, [posTrack, rotTrackIn], {
      startTimeSec: 0,
      endTimeSec: 0.3,
      forceEulerRot: false
    })
    expect(
      quatClip.tracks.find((t) => t.boneName === 'rightArm' && t.channel === 'rotation')
        ?.quaternionInterpolation
    ).toBe(true)

    const proj = makeProject()
    const tiltedModel = JSON.parse(readFileSync(proj.modelFile, 'utf8')) as {
      'minecraft:geometry': { bones: { name: string; rotation?: number[] }[] }[]
    }
    const arm = tiltedModel['minecraft:geometry'][0]?.bones.find((b) => b.name === 'rightArm')
    if (arm) arm.rotation = [0, 30, 0]
    writeFileSync(proj.modelFile, JSON.stringify(tiltedModel, null, 2), 'utf8')

    const rpcSpy = vi.fn(async () =>
      ok({
        samples: [
          { timeSec: 0, position: [-5, 22, 0], rotationDeg: [15, 45, 10] },
          { timeSec: 0.3, position: [-5, 22, 6], rotationDeg: [15, 45, 10] }
        ],
        apexTimeSec: 0.15,
        apexPos: [-5, 24, 3] as [number, number, number],
        bounceTimestampsSec: []
      })
    )
    const { service } = makeHarness(proj, {
      request: async () => rpcSpy() as never,
      reply: () => false,
      cancelTab: () => undefined,
      dispose: () => undefined
    })
    const ops = service.modelAnimAgentOps!
    const opened = await ops.animOpen({
      projectId: proj.id,
      filePath: proj.modelFile,
      animationPath: proj.animFile
    })
    expect(isOk(opened)).toBe(true)
    if (!isOk(opened)) return
    const tabId = opened.value.tabId

    // 1) 未启用 stanceBasePose：执行 staticQuat Euler 补偿，结果应不同于原始 rotationDeg [15, 45, 10]
    const simEuler = await ops.animSimulatePhysics({
      tabId,
      target: 'draft',
      mode: 'throw_catch',
      boneName: 'rightArm',
      startTimeSec: 0,
      endTimeSec: 0.3,
      targetPos: [-5, 22, 6]
    })
    expect(isOk(simEuler)).toBe(true)
    const prevEuler = await ops.animDraftPreview(tabId)
    expect(isOk(prevEuler)).toBe(true)
    let eulerRot0: readonly number[] | undefined
    if (isOk(prevEuler) && prevEuler.value.draftAnimText) {
      const rotTrack = decodeBedrockAnimation(
        prevEuler.value.draftAnimText
      ).animations[0]?.tracks.find((t) => t.boneName === 'rightArm' && t.channel === 'rotation')
      const pre = rotTrack?.keyframes[0]?.dataPoints[0]?.pre
      expect(Array.isArray(pre)).toBe(true)
      if (Array.isArray(pre)) {
        eulerRot0 = pre as readonly number[]
        expect(eulerRot0).not.toEqual([15, 45, 10])
      }
    }

    // 2) 启用 stanceBasePose（useQuatFk=true）：跳过 staticQuat Euler 补偿，保留局部增量 [15, 45, 10]
    await ops.animDraftDiscard({ tabId })
    await ops.animRigConfig({
      tabId,
      target: 'live',
      action: 'set_stance_pose',
      stancePatch: { enabled: true, squatDepth: 0.1 }
    })
    const simQuat = await ops.animSimulatePhysics({
      tabId,
      target: 'draft',
      mode: 'throw_catch',
      boneName: 'rightArm',
      startTimeSec: 0,
      endTimeSec: 0.3,
      targetPos: [-5, 22, 6]
    })
    expect(isOk(simQuat)).toBe(true)
    const prevQuat = await ops.animDraftPreview(tabId)
    expect(isOk(prevQuat)).toBe(true)
    if (isOk(prevQuat) && prevQuat.value.draftAnimText) {
      const rotTrack = decodeBedrockAnimation(
        prevQuat.value.draftAnimText
      ).animations[0]?.tracks.find((t) => t.boneName === 'rightArm' && t.channel === 'rotation')
      const pre = rotTrack?.keyframes[0]?.dataPoints[0]?.pre
      expect(Array.isArray(pre)).toBe(true)
      if (Array.isArray(pre) && eulerRot0) {
        expect(pre).not.toEqual(eulerRot0)
      }
    }
  })

  it('回归: sidecar/mountedAnim 脏态保存绕过 builtin:// 只读拦截且不重写未改几何体，live sidecar 变更广播并隔离草稿姿态', async () => {
    const proj = makeProject()
    const { service, sent } = makeHarness(proj)
    const ops = service.modelAnimAgentOps!

    const openedBuiltin = await ops.animOpen({
      projectId: proj.id,
      builtinVariant: 'steve',
      animationPath: proj.animFile
    })
    expect(isOk(openedBuiltin)).toBe(true)
    if (!isOk(openedBuiltin)) return
    const builtinTab = openedBuiltin.value.tabId

    sent.length = 0
    const liveSidecar = await ops.animRigConfig({
      tabId: builtinTab,
      target: 'live',
      action: 'set_stance_pose',
      stancePatch: { enabled: true, squatDepth: 0.25 }
    })
    expect(isOk(liveSidecar)).toBe(true)
    expect(
      sent.some(
        (m) =>
          m.channel === 'studio-editor:scene-changed' &&
          (m.payload as { scope?: string })?.scope === 'sidecar'
      )
    ).toBe(true)

    await ops.animEditTimeline({
      tabId: builtinTab,
      target: 'live',
      steps: [
        {
          op: 'set_keyframe',
          boneName: 'rightArm',
          channel: 'rotation',
          timeSec: 0,
          value: [-25, 0, 0]
        }
      ]
    })
    const savedBuiltin = await service.saveSession(builtinTab)
    expect(isOk(savedBuiltin) && savedBuiltin.value.dirty === false).toBe(true)
    expect(readFileSync(proj.animFile, 'utf8')).toContain('[25, 0, 0]')

    await ops.animRigConfig({
      tabId: builtinTab,
      target: 'draft',
      action: 'set_dqs_bend',
      bendPatch: { enabled: true, splitTorso: true }
    })
    const savedPose = await ops.animRigConfig({
      tabId: builtinTab,
      action: 'save_pose',
      poseName: 'clean_pose'
    })
    expect(isOk(savedPose)).toBe(true)
    const liveAfterPose = await ops.animInspect({ tabId: builtinTab, target: 'live' })
    expect(isOk(liveAfterPose)).toBe(true)
    if (isOk(liveAfterPose)) {
      expect(liveAfterPose.value.bendConfig).toBeNull()
    }

    const openedModel = await ops.animOpen({ projectId: proj.id, filePath: proj.modelFile })
    expect(isOk(openedModel)).toBe(true)
    if (!isOk(openedModel)) return
    const modelTab = openedModel.value.tabId
    const inspNoAnim = await ops.animInspect({ tabId: modelTab, timeSec: 0 })
    expect(isOk(inspNoAnim)).toBe(true)
    if (isOk(inspNoAnim)) {
      expect(inspNoAnim.value.targetSource).toBe('sidecar_only')
    }
    const geoBefore = readFileSync(proj.modelFile, 'utf8')
    await ops.animRigConfig({
      tabId: modelTab,
      target: 'draft',
      action: 'set_dqs_bend',
      bendPatch: { enabled: true }
    })
    await ops.animDraftApply({ tabId: modelTab })
    const blockedClose = await service.closeTab({
      windowId: openedModel.value.windowId,
      tabId: modelTab
    })
    expect(isOk(blockedClose)).toBe(false)
    if (!isOk(blockedClose)) expect(blockedClose.code).toBe('editor_tab_dirty')
    const savedModel = await service.saveSession(modelTab)
    expect(isOk(savedModel) && savedModel.value.dirty === false).toBe(true)
    expect(readFileSync(proj.modelFile, 'utf8')).toBe(geoBefore)
  })

  it('回归: 动画会话关联项目/外部预览模型时正确解析来源键并加载外部几何体文档', async () => {
    const proj = makeProject()
    let seenRenderPreview: unknown = null
    const mockRpc: EditorRendererRpcPort = {
      request: (async (req: EditorRendererRpcRequest) => {
        if (req.method === 'model-anim:render-contact-sheet') {
          seenRenderPreview = req.params.previewModel
          return ok({ pngBase64: 'AA==', width: 64, height: 64, cellCount: 1 })
        }
        return ok({ samples: [], apexTimeSec: null, apexPos: null, bounceTimestampsSec: [] })
      }) as EditorRendererRpcPort['request'],
      reply: () => true
    }
    const { service } = makeHarness(proj, mockRpc)
    const ops = service.modelAnimAgentOps!
    const openedAnim = await ops.animOpen({ projectId: proj.id, filePath: proj.animFile })
    expect(isOk(openedAnim)).toBe(true)
    if (!isOk(openedAnim)) return
    const tabId = openedAnim.value.tabId

    await ops.animRigConfig({
      tabId,
      action: 'switch_preview_model',
      previewModelPath: 'resource_pack/models/entity/hero.geo.json'
    })
    await ops.animRigConfig({
      tabId,
      target: 'live',
      action: 'set_stance_pose',
      stancePatch: { enabled: true, squatDepth: 0.3 }
    })
    const loadedProjectSidecar = await service.rigMetaLoad({
      projectId: proj.id,
      sourceKey: { kind: 'project', relativePath: 'resource_pack/models/entity/hero.geo.json' }
    })
    expect(isOk(loadedProjectSidecar) && loadedProjectSidecar.value.found).toBe(true)

    const extRawText = JSON.stringify({
      format_version: '1.12.0',
      'minecraft:geometry': [
        {
          description: { identifier: 'geometry.boss', texture_width: 64, texture_height: 64 },
          bones: [{ name: 'bossSpine', pivot: [0, 10, 0] }]
        }
      ]
    })
    await ops.syncAnimMeta({
      tabId,
      previewModel: {
        kind: 'external',
        name: 'boss.geo.json',
        fileExt: '.geo.json',
        rawText: extRawText
      }
    })
    const inspExt = await ops.animInspect({ tabId })
    expect(isOk(inspExt)).toBe(true)
    if (isOk(inspExt)) {
      expect(inspExt.value.bones.some((b) => b.name === 'bossSpine')).toBe(true)
      expect(inspExt.value.previewModel?.rawText).toBeUndefined()
    }
    const sheetRes = await ops.animRenderSheet({ tabId })
    expect(isOk(sheetRes)).toBe(true)
    expect((seenRenderPreview as { rawText?: string })?.rawText).toBe(extRawText)
  })
})
