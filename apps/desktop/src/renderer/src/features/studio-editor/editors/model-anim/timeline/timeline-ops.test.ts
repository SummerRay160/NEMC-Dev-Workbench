/** 时间轴虚拟化摄影表、曲线采样、音画波形、粒子预览与多语言片段单元测试。 */
import * as THREE from 'three'
import { effectScope, ref, computed } from 'vue'
import { compileScript, compileTemplate, parse } from 'vue/compiler-sfc'
import { describe, expect, it, vi } from 'vitest'
import {
  buildProceduralPlayerRigDocument,
  expandSingleSegmentBendRig,
  getFormatProfile,
  inferRigPhysicsMeta,
  solveBezierHandlesFromPoint,
  type AnimationClip,
  type BoneChannel,
  type BoneTrack,
  type Keyframe,
  type KeyframeClipboardItem
} from '@workbench/mc-model-anim-engine'
import { fail, ok } from '@workbench/shared'
import timelineEnUS from '../../../../../i18n/locales/studio-editor-model-anim-timeline.en-US'
import timelineZhCN from '../../../../../i18n/locales/studio-editor-model-anim-timeline.zh-CN'
import {
  evaluateComposedAnimPoses,
  resolveLoopNextTime,
  stepRegisteredAudioPlayback,
  useTimelineAudioSync,
  type AudioTrackState
} from '../composables'
import type { TimelinePlaybackState } from '../rendering/types'
import { dispatchModelAnimShortcut } from '../model-anim-shortcuts'
import { studioEditorApi } from '../../../studio-editor-api'
import animationTimelinePanelSource from './AnimationTimelinePanel.vue?raw'
import dopeSheetCanvasSource from './dope-sheet/DopeSheetCanvas.vue?raw'
import dopeSheetTreeSource from './dope-sheet/DopeSheetTree.vue?raw'
import effectTrackRowSource from './effects/EffectTrackRow.vue?raw'
import graphEditorRailSource from './graph/GraphEditorRail.vue?raw'
import timelineBodyHostSource from './TimelineBodyHost.vue?raw'
import timelineKeyframeEditorSource from './dope-sheet/TimelineKeyframeEditor.vue?raw'
import {
  createParticlePreviewController,
  type ParticleBurstOptions
} from '../viewport/particle-preview'
import {
  drawEffectTrackCanvas,
  extractWaveformPeaks,
  MAX_SCRUB_SLICE_SEC,
  playScrubSlice
} from './audio-waveform'
import { createDopeSheetController } from './dope-sheet/dope-sheet-actions'
import {
  applySelectionInterpolation,
  mirrorSelectedKeyframes
} from './dope-sheet/dope-sheet-context-menu'
import { drawDopeSheetCanvas, type DopeSheetPalette } from './dope-sheet/dope-sheet-draw'
import {
  computeNextWheelView,
  hitDopeSheetKeyframe,
  hitLoopRangeHandle
} from './dope-sheet/dope-sheet-pointer'
import { createEffectTrackPointer, hitTestEffectMarker } from './effects/effect-track-pointer'
import { drawGraphEditorCanvas } from './graph/graph-editor-draw'
import { computeGraphValueRange } from './graph/graph-editor-draw'
import { patchDraggedKeyframeValue, stepGraphDragClip } from './graph/graph-editor-drag'
import {
  applyGraphEasingPreset,
  patchKeyframeBezierHandles,
  sampleChannelCurvePoints
} from './graph/timeline-graph-ops'
import {
  buildDopeSheetRows,
  computeVisibleRowRange,
  hitTestDopeSheetMarquee,
  lowerBoundKeyframeTime,
  removeEffectMarker,
  upsertEffectMarker,
  upsertKeyframeOnClip
} from './timeline-ops'
import { makePoseSampledKeyframe, samplePoseKeyframeValue } from './timeline-pose-sample'

function makeMockCanvasCtx(): CanvasRenderingContext2D {
  const noop = (): void => undefined
  return {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    font: '',
    textBaseline: 'top',
    globalAlpha: 1,
    fillRect: noop,
    strokeRect: noop,
    beginPath: noop,
    closePath: noop,
    moveTo: noop,
    lineTo: noop,
    arc: noop,
    fill: noop,
    stroke: noop,
    fillText: noop,
    save: noop,
    restore: noop,
    rect: noop,
    clip: noop,
    setTransform: noop
  } as unknown as CanvasRenderingContext2D
}

function makeHeavyClip(trackCount: number, framesPerTrack: number): AnimationClip {
  const tracks: BoneTrack[] = []
  for (let t = 0; t < trackCount; t++) {
    const kfs: Keyframe[] = []
    for (let f = 0; f < framesPerTrack; f++) {
      kfs.push({
        id: `kf_${t}_${f}`,
        time: Number((f * 0.05).toFixed(3)),
        interpolation: 'linear',
        uniform: false,
        dataPoints: [{ pre: [f % 30, (f * 2) % 45, 0] }]
      })
    }
    tracks.push({
      boneName: `bone_${t}`,
      channel: t % 3 === 0 ? 'rotation' : t % 3 === 1 ? 'position' : 'scale',
      keyframes: kfs
    })
  }
  return {
    id: 'heavy',
    name: 'heavy',
    loop: 'loop',
    override: false,
    length: framesPerTrack * 0.05,
    snapping: 20,
    tracks,
    effects: []
  }
}

describe('多轨虚拟化 Dope Sheet 与性能预算', () => {
  it('正确计算可见行切片、二分查找及框选命中集合', () => {
    const clip = makeHeavyClip(10, 20)
    const rows = buildDopeSheetRows(null, clip)
    expect(rows).toHaveLength(10)

    const slice = computeVisibleRowRange({
      scrollTop: 48,
      viewportHeight: 96,
      rowHeight: 24,
      totalRows: rows.length
    })
    expect(slice).toEqual({ firstRow: 2, lastRow: 6 })

    expect(lowerBoundKeyframeTime(clip.tracks[0]!.keyframes, 0.25)).toBe(5)

    const hits = hitTestDopeSheetMarquee({
      rows,
      clip,
      minRow: 1,
      maxRow: 2,
      minTime: 0.1,
      maxTime: 0.2
    })
    expect(hits.has('kf_1_2')).toBe(true)
    expect(hits.has('kf_2_4')).toBe(true)
    expect(hits.has('kf_0_2')).toBe(false)
  })

  it('100 轨 × 1,000 帧双维虚拟化 Canvas 重绘耗时低于 4 ms', () => {
    const clip = makeHeavyClip(100, 1000)
    const rows = buildDopeSheetRows(null, clip)
    const ctx = makeMockCanvasCtx()
    const palette: DopeSheetPalette = {
      bgBase: 'dimgray',
      bgRaised: 'slategray',
      border: 'gray',
      borderStrong: 'darkgray',
      text2: 'gainsboro',
      primary: 'forestgreen',
      cyan: 'deepskyblue',
      gold: 'goldenrod',
      info: 'dodgerblue'
    }

    // 预热一次消除 JIT 首帧偏差
    drawDopeSheetCanvas({
      ctx,
      width: 800,
      height: 180,
      scrollTop: 240,
      tMin: 5,
      tMax: 9,
      rows,
      clip,
      selectedIds: new Set(['kf_12_120']),
      currentTime: 6.5,
      palette
    })

    const start = performance.now()
    for (let i = 0; i < 10; i++) {
      drawDopeSheetCanvas({
        ctx,
        width: 800,
        height: 180,
        scrollTop: 240 + i * 24,
        tMin: 5 + i * 0.2,
        tMax: 9 + i * 0.2,
        rows,
        clip,
        selectedIds: new Set(['kf_12_120']),
        currentTime: 6.5,
        palette
      })
    }
    const ciBudgetFactor = (
      globalThis as { process?: { env?: Record<string, string | undefined> } }
    ).process?.env?.['CI']
      ? 6
      : 1
    const avgMs = (performance.now() - start) / 10
    expect(avgMs).toBeLessThan(4 * ciBudgetFactor)
  })
})

describe('Graph Editor 曲线采样、缓动预设与手柄反算', () => {
  it('防过冲贝塞尔采样与缓动预设保持值域并支持单轴手柄写入', () => {
    const k0: Keyframe = {
      id: 'k0',
      time: 0,
      interpolation: 'bezier',
      uniform: false,
      dataPoints: [{ pre: [0, 0, 0] }],
      bezierRightTime: [0.3, 0.3, 0.3],
      bezierRightValue: [50, 0, 0]
    }
    const k1: Keyframe = {
      id: 'k1',
      time: 1,
      interpolation: 'bezier',
      uniform: false,
      dataPoints: [{ pre: [10, 20, -10] }],
      bezierLeftTime: [-0.3, -0.3, -0.3],
      bezierLeftValue: [0, 0, 0]
    }
    const track: BoneTrack = { boneName: 'arm', channel: 'rotation', keyframes: [k0, k1] }

    const samples = sampleChannelCurvePoints({ track, axis: 0, tMin: 0, tMax: 1, sampleCount: 20 })
    expect(samples).toHaveLength(21)
    for (const pt of samples) {
      expect(pt.value).toBeGreaterThanOrEqual(-1e-6)
      expect(pt.value).toBeLessThanOrEqual(10 + 1e-6)
    }

    const solved = solveBezierHandlesFromPoint({
      dt: 1,
      v0: 0,
      v1: 10,
      tNorm: 0.4,
      targetValue: 6,
      side: 'right',
      currentSegment: {
        dt: 1,
        v0: 0,
        v1: 10,
        rightTime: 0.3,
        rightValue: 0,
        leftTime: -0.3,
        leftValue: 0
      },
      locked: true
    })
    const patched = patchKeyframeBezierHandles({
      keyframe: k0,
      axis: 0,
      solved,
      dt: 1,
      updateRight: true,
      updateLeft: true
    })
    expect(patched.bezierRightTime?.[0]).toBeCloseTo(0.4, 4)
    expect(patched.bezierRightValue?.[0]).toBeCloseTo(6, 4)
    expect(patched.bezierLeftTime?.[0]).toBeCloseTo(-0.4, 4)

    const eased = applyGraphEasingPreset({ keyframe: k0, preset: 'easeInOut', dtNext: 1 })
    expect(eased.interpolation).toBe('bezier')

    const [vMin, vMax] = computeGraphValueRange(track, [true, true, true])
    expect(vMin).toBeLessThan(-10)
    expect(vMax).toBeGreaterThan(20)

    const ctx = makeMockCanvasCtx()
    drawGraphEditorCanvas({
      ctx,
      bounds: { tMin: 0, tMax: 1, vMin, vMax, width: 400, height: 140 },
      track,
      visibleAxes: [true, true, true],
      selectedKfId: 'k0',
      currentTime: 0.5
    })
  })
})

describe('音画波形提取、刮擦试听限幅、粒子预览与语言碎片', () => {
  it('提取正负波形峰值并限制刮擦切片 <= 250ms', () => {
    const pcm = new Float32Array([0.2, -0.5, 0.8, -0.3, 0.1, -0.9, 0.4, 0.6])
    const peaks = extractWaveformPeaks(pcm, 2)
    expect(peaks).toHaveLength(4)
    expect(peaks[0]).toBeCloseTo(-0.5, 4)
    expect(peaks[1]).toBeCloseTo(0.8, 4)
    expect(peaks[2]).toBeCloseTo(-0.9, 4)
    expect(peaks[3]).toBeCloseTo(0.6, 4)

    const startSpy = vi.fn()
    const fakeCtx = {
      state: 'running',
      destination: {},
      resume: vi.fn(),
      createBufferSource: () => ({ buffer: null, connect: vi.fn(), start: startSpy })
    } as unknown as AudioContext
    const fakeBuffer = { duration: 4.0 } as AudioBuffer
    playScrubSlice({ ctx: fakeCtx, buffer: fakeBuffer, offsetSec: 1.2, durationSec: 2.0 })
    expect(startSpy).toHaveBeenCalledWith(0, 1.2, MAX_SCRUB_SLICE_SEC)

    const clip = upsertEffectMarker(makeHeavyClip(1, 2), 'timeline', {
      id: 'm1',
      time: 0.5,
      effect: 'v.hit = 1;'
    })
    drawEffectTrackCanvas({
      ctx: makeMockCanvasCtx(),
      width: 400,
      height: 52,
      tMin: 0,
      tMax: 2,
      currentTime: 0.5,
      peaks,
      audioDurationSec: 2,
      clip
    })
  })

  it('粒子脉冲控制器支持触发、步进衰减与销毁清理', () => {
    const scene = new THREE.Scene()
    const ctrl = createParticlePreviewController(scene)
    expect(scene.children).toHaveLength(1)
    const burst: ParticleBurstOptions = { position: [0, 1, 0], count: 12, lifetimeSec: 0.5 }
    ctrl.triggerBurst(burst)
    expect(ctrl.activeCount()).toBe(12)
    ctrl.step(0.25)
    expect(ctrl.activeCount()).toBe(12)
    ctrl.step(0.3)
    expect(ctrl.activeCount()).toBe(0)
    ctrl.dispose()
    expect(scene.children).toHaveLength(0)
  })

  it('时间轴中英文语言碎片键完全一致且不含 @ 或 |', () => {
    const zhKeys = Object.keys(timelineZhCN.timeline).sort()
    const enKeys = Object.keys(timelineEnUS.timeline).sort()
    expect(enKeys).toEqual(zhKeys)
    for (const k of zhKeys) {
      const zhVal = timelineZhCN.timeline[k as keyof typeof timelineZhCN.timeline]
      const enVal = timelineEnUS.timeline[k as keyof typeof timelineEnUS.timeline]
      expect(zhVal.trim()).not.toBe('')
      expect(enVal.trim()).not.toBe('')
      expect(zhVal).not.toMatch(/[@|]/)
      expect(enVal).not.toMatch(/[@|]/)
    }
  })
})

describe('时间轴交互重构：轨道树汇总、姿态采样插帧、缩放平移、循环区间与快捷键隔离', () => {
  it('构建汇总行与可折叠骨骼分组，支持仅看有关键帧骨骼过滤及汇总/折叠菱形全选命中', () => {
    const doc = buildProceduralPlayerRigDocument('steve')
    const clip = upsertKeyframeOnClip(
      upsertKeyframeOnClip(makeHeavyClip(0, 0), {
        boneName: 'head',
        channel: 'rotation',
        keyframe: {
          id: 'kf_head_rot',
          time: 0.5,
          interpolation: 'linear',
          uniform: false,
          dataPoints: [{ pre: [10, 20, 0] }]
        }
      }),
      {
        boneName: 'head',
        channel: 'position',
        keyframe: {
          id: 'kf_head_pos',
          time: 0.5,
          interpolation: 'linear',
          uniform: false,
          dataPoints: [{ pre: [1, 2, 3] }]
        }
      }
    )

    const collapsedRows = buildDopeSheetRows(doc, clip, {
      includeSummary: true,
      expandedBones: new Set(),
      keyedOnly: true
    })
    expect(collapsedRows.map((r) => [r.kind, r.boneName])).toEqual([
      ['summary', '__summary__'],
      ['bone', 'head']
    ])

    const expandedRows = buildDopeSheetRows(doc, clip, {
      includeSummary: true,
      expandedBones: new Set(['head']),
      keyedOnly: true
    })
    expect(expandedRows).toHaveLength(5)

    // 汇总行命中 0.5s 应同时返回该时刻所有骨骼通道的关键帧 ID
    const sumHit = hitDopeSheetKeyframe({
      x: 100,
      y: 24 + 12,
      scrollTop: 0,
      tMin: 0,
      tMax: 2,
      width: 400,
      rows: collapsedRows,
      clip
    })
    expect(sumHit?.ids).toEqual(['kf_head_rot', 'kf_head_pos'])

    // 折叠骨骼行命中 0.5s 应返回该骨骼全部子通道关键帧 ID
    const boneHit = hitDopeSheetKeyframe({
      x: 100,
      y: 24 + 24 + 12,
      scrollTop: 0,
      tMin: 0,
      tMax: 2,
      width: 400,
      rows: collapsedRows,
      clip
    })
    expect(boneHit?.ids).toEqual(['kf_head_rot', 'kf_head_pos'])
  })

  it('姿态采样插帧保持当前求值姿态并剥离站姿基准，不归零重置', () => {
    const doc = buildProceduralPlayerRigDocument('steve')
    const profile = getFormatProfile('bedrock_entity')
    const clip = upsertKeyframeOnClip(makeHeavyClip(0, 0), {
      boneName: 'rightArm',
      channel: 'rotation',
      keyframe: {
        id: 'kf_0',
        time: 0,
        interpolation: 'linear',
        uniform: false,
        dataPoints: [{ pre: [20, 40, -10] }]
      }
    })
    const sampled = samplePoseKeyframeValue({
      doc,
      clip,
      currentTime: 0.5,
      boneName: 'rightArm',
      channel: 'rotation',
      profile
    })
    expect(sampled).toEqual([20, 40, -10])

    const stanceSample = samplePoseKeyframeValue({
      doc,
      clip,
      currentTime: 0.5,
      boneName: 'rightArm',
      channel: 'rotation',
      profile,
      stanceBasePose: {
        enabled: true,
        squatDepth: 0.3,
        boneOffsets: { rightArm: { rotation: [5, 0, 0] } }
      }
    })
    expect(stanceSample[0]).toBeCloseTo(20, 1)
    expect(stanceSample[1]).toBeCloseTo(40, 1)

    const kf = makePoseSampledKeyframe({
      doc,
      clip,
      currentTime: 0.5,
      boneName: 'rightArm',
      channel: 'rotation',
      profile
    })
    expect(kf.dataPoints[0]?.pre).toEqual([20, 40, -10])
  })

  it('光标锚定 Ctrl+滚轮缩放、Shift+滚轮/横滑平移、普通滚轮纵向滚动与 Loop Range 循环边界', () => {
    const zoomRes = computeNextWheelView({
      deltaX: 0,
      deltaY: -100,
      ctrlKey: true,
      cursorX: 120,
      canvasWidth: 480,
      tMin: 1,
      tMax: 5,
      scrollTop: 0,
      rowCount: 10,
      canvasHeight: 200
    })
    expect(zoomRes.view).toBeDefined()
    const [zMin, zMax] = zoomRes.view!
    const tAnchorBefore = 1 + (120 / 480) * 4
    const tAnchorAfter = zMin + (120 / 480) * (zMax - zMin)
    expect(tAnchorAfter).toBeCloseTo(tAnchorBefore, 5)

    const panRes = computeNextWheelView({
      deltaX: 60,
      deltaY: 0,
      ctrlKey: false,
      canvasWidth: 480,
      maxTime: 10,
      tMin: 1,
      tMax: 5,
      scrollTop: 0,
      rowCount: 10,
      canvasHeight: 200
    })
    expect(panRes.view).toBeDefined()
    expect(panRes.view![1] - panRes.view![0]).toBeCloseTo(4, 5)
    expect(panRes.view![0]).toBeGreaterThan(1)

    const vScrollRes = computeNextWheelView({
      deltaX: 0,
      deltaY: 48,
      ctrlKey: false,
      canvasWidth: 480,
      tMin: 0,
      tMax: 2,
      scrollTop: 0,
      rowCount: 20,
      canvasHeight: 120
    })
    expect(vScrollRes.scrollTop).toBe(24)

    const clip = { ...makeHeavyClip(1, 2), length: 2 }
    const looped = resolveLoopNextTime(
      1.45,
      {
        clipId: clip.id,
        playing: true,
        currentTime: 1.45,
        duration: 2,
        fps: 30,
        playbackRate: 1,
        loopMode: 'loop',
        loopRange: { enabled: true, start: 0.5, end: 1.5 }
      },
      { clips: [clip], dt: 0.1 }
    )
    expect(looped.nextPlaying).toBe(true)
    expect(looped.nextTime).toBeCloseTo(0.55, 5)

    expect(
      hitLoopRangeHandle({
        x: 100,
        y: 10,
        tMin: 0,
        tMax: 2,
        width: 400,
        loopRange: { enabled: true, start: 0.5, end: 1.5 }
      })
    ).toBe('loop-start')
  })

  it('上下文菜单插值/镜像、事件轨命中删除与 .tl 快捷键隔离', () => {
    const clip = upsertKeyframeOnClip(makeHeavyClip(0, 0), {
      boneName: 'arm',
      channel: 'rotation',
      keyframe: {
        id: 'k1',
        time: 0.2,
        interpolation: 'linear',
        uniform: false,
        dataPoints: [{ pre: [10, 25, -15] }]
      }
    })
    const stepped = applySelectionInterpolation(clip, new Set(['k1']), 'step')
    expect(stepped.tracks[0]?.keyframes[0]?.interpolation).toBe('step')

    const mirrored = mirrorSelectedKeyframes(stepped, new Set(['k1']))
    expect(mirrored.tracks[0]?.keyframes[0]?.dataPoints[0]?.pre).toEqual([10, -25, 15])

    const withMarker = upsertEffectMarker(mirrored, 'particle', {
      id: 'm_p1',
      time: 1.0,
      effect: 'minecraft:flame_particle'
    })
    const markerHit = hitTestEffectMarker({
      x: 200,
      y: 26,
      width: 400,
      tMin: 0,
      tMax: 2,
      clip: withMarker
    })
    expect(markerHit?.channel).toBe('particle')
    expect(markerHit?.marker.id).toBe('m_p1')
    expect(removeEffectMarker(withMarker, 'particle', 'm_p1').effects).toHaveLength(0)

    const deleteScene = vi.fn()
    const dupScene = vi.fn()
    const insideTlEvent = {
      key: 'Delete',
      code: 'Delete',
      ctrlKey: false,
      metaKey: false,
      altKey: false,
      shiftKey: false,
      target: { closest: (sel: string) => (sel === '.tl' ? {} : null) },
      preventDefault: vi.fn()
    } as unknown as KeyboardEvent
    const handled = dispatchModelAnimShortcut(insideTlEvent, {
      submode: () => 'animation',
      gizmoSpace: () => 'global',
      hasSelection: () => true,
      save: () => undefined,
      undo: () => undefined,
      redo: () => undefined,
      duplicateSelected: dupScene,
      deleteSelected: deleteScene,
      focusSelection: () => undefined,
      setGizmoMode: () => undefined,
      setGizmoSpace: () => undefined,
      togglePlay: () => undefined,
      cancelDrag: () => false,
      clearSelection: () => undefined
    })
    expect(handled).toBe(false)
    expect(deleteScene).not.toHaveBeenCalled()
  })

  it('校验设计系统令牌、默认折叠音轨、无重复标尺、左槽对齐及后台音频同步宿主', async () => {
    for (const src of [
      animationTimelinePanelSource,
      timelineBodyHostSource,
      dopeSheetTreeSource,
      dopeSheetCanvasSource,
      effectTrackRowSource,
      timelineKeyframeEditorSource,
      graphEditorRailSource
    ]) {
      expect(src).not.toContain('NCollapse')
      expect(src).not.toContain('--nw-danger')
      expect(src).not.toMatch(/#[0-9a-fA-F]{3,8}/)
      expect(src).not.toMatch(/\brgba?\s*\(/)
    }

    expect(timelineBodyHostSource).toContain('const showEffects = ref(false)')
    expect(timelineBodyHostSource).not.toContain('TimelineTrackRuler')
    expect(timelineBodyHostSource).toContain('tl-host__drawer-scroll')
    expect(animationTimelinePanelSource).toContain('--nw-timeline-gutter-w: 176px')
    expect(animationTimelinePanelSource).toContain('--nw-timeline-gutter-w: 124px')
    expect(animationTimelinePanelSource).toContain('.tl__inner')
    expect(animationTimelinePanelSource).toContain('tl__row1')
    expect(dopeSheetTreeSource).toContain('--nw-timeline-gutter-w')
    expect(effectTrackRowSource).toContain('--nw-timeline-gutter-w')
    expect(graphEditorRailSource).toContain('--nw-timeline-gutter-w')

    const listSpy = vi
      .spyOn(studioEditorApi, 'listProjectAudio')
      .mockResolvedValue(ok({ resourcePackRoot: '/rp', entries: [] }))
    const scope = effectScope()
    const clip = { ...makeHeavyClip(1, 2), length: 2 }
    scope.run(() => {
      const api = useTimelineAudioSync({
        tabId: ref('tab_audio_test'),
        projectId: ref('proj_1'),
        activeClip: computed(() => clip),
        timeline: ref({
          clipId: clip.id,
          playing: false,
          currentTime: 0,
          duration: 2,
          fps: 30,
          playbackRate: 1,
          loopMode: 'loop'
        })
      })
      api.updateAudioState({
        filePath: 'sounds/hit.ogg',
        volume: 0.6,
        muted: false,
        offsetSec: 0.1
      })
      expect(api.audioState.value.filePath).toBe('sounds/hit.ogg')
      stepRegisteredAudioPlayback('tab_audio_test', {
        playing: false,
        timeSec: 0.2,
        prevTime: 0.1,
        playbackRate: 1,
        clip
      })
    })
    scope.stop()
    listSpy.mockRestore()
  })

  it('Summary Track 整帧拖拽移动/复制/复制副本/删除、时间轴快捷键与可编辑输入隔离', () => {
    const doc = buildProceduralPlayerRigDocument('steve')
    let curClip: AnimationClip = { ...makeHeavyClip(0, 0), length: 2, snapping: 20 }
    for (const [id, boneName, val] of [
      ['kf_h', 'head', [10, 0, 0]],
      ['kf_la', 'leftArm', [0, 25, 0]],
      ['kf_ra', 'rightArm', [0, -25, 0]]
    ] as const) {
      curClip = upsertKeyframeOnClip(curClip, {
        boneName,
        channel: 'rotation',
        keyframe: {
          id,
          time: 0.5,
          interpolation: 'linear',
          uniform: false,
          dataPoints: [{ pre: [...val] }]
        }
      })
    }

    const timeline = ref<TimelinePlaybackState>({
      clipId: curClip.id,
      playing: false,
      currentTime: 0.5,
      duration: 2,
      fps: 20,
      playbackRate: 1,
      loopMode: 'loop'
    })
    const selectedBone = ref('head')
    const selectedChannel = ref<BoneChannel>('rotation')
    const selectedKfId = ref<string | null>(null)
    const selectedIds = ref<Set<string>>(new Set())
    const clipboard = ref<readonly KeyframeClipboardItem[]>([])
    const bookmarks = ref<number[]>([])
    const rows = computed(() =>
      buildDopeSheetRows(doc, curClip, {
        includeSummary: true,
        expandedBones: new Set(),
        keyedOnly: false
      })
    )
    const canvasEl = {
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 400, height: 140 }),
      setPointerCapture: vi.fn(),
      releasePointerCapture: vi.fn()
    } as unknown as HTMLCanvasElement

    const ctrl = createDopeSheetController({
      canvasRef: ref(canvasEl),
      canvasSize: ref({ width: 400, height: 140 }),
      scrollTop: ref(0),
      selectedIds,
      clipboard,
      bookmarks,
      dragDeltaTime: ref(0),
      marquee: ref(null),
      ctxMenu: ref({ show: false, x: 0, y: 0 }),
      rows,
      effectiveFps: computed(() => timeline.value.fps),
      clipDuration: computed(() => timeline.value.duration),
      getProps: () => ({
        doc,
        clip: curClip,
        clips: [curClip],
        timeline: timeline.value,
        molangVars: {},
        selectedBone: selectedBone.value,
        selectedChannel: selectedChannel.value,
        snapEnabled: true,
        tMin: 0,
        tMax: 2
      }),
      emitUpdateTimeline: (v) => (timeline.value = v),
      emitUpdateClips: (next) => {
        curClip = next[0] ?? curClip
      },
      emitSelectBone: (b) => (selectedBone.value = b),
      emitSelectChannel: (c) => (selectedChannel.value = c),
      emitSelectKfId: (id) => (selectedKfId.value = id),
      emitViewWindow: vi.fn(),
      emitAudition: vi.fn(),
      syncTreeScroll: vi.fn()
    })

    // 点击 Summary 行 t=0.5s (x=100, y=24+12=36) 选中全部 3 根骨骼关键帧并拖拽到 t=1.0s (x=200)
    ctrl.onPointerDown({
      button: 0,
      clientX: 100,
      clientY: 36,
      shiftKey: false,
      altKey: false,
      pointerId: 1
    } as unknown as PointerEvent)
    expect(selectedIds.value).toEqual(new Set(['kf_h', 'kf_la', 'kf_ra']))
    ctrl.onPointerMove({
      clientX: 200,
      clientY: 36,
      altKey: false
    } as unknown as PointerEvent)
    ctrl.onPointerUp({
      clientX: 200,
      clientY: 36,
      altKey: false,
      pointerId: 1
    } as unknown as PointerEvent)
    for (const tr of curClip.tracks) expect(tr.keyframes[0]?.time).toBeCloseTo(1.0, 4)

    // Ctrl+C -> 步进两帧 -> Ctrl+V 在新时刻粘贴全部 3 根骨骼关键帧
    const mkKey = (key: string, opts: Partial<KeyboardEvent> = {}): KeyboardEvent =>
      ({
        key,
        code: key === ' ' ? 'Space' : key,
        ctrlKey: false,
        metaKey: false,
        altKey: false,
        shiftKey: false,
        target: { tagName: 'DIV', isContentEditable: false },
        preventDefault: vi.fn(),
        stopPropagation: vi.fn(),
        ...opts
      }) as unknown as KeyboardEvent

    ctrl.onKeyDown(mkKey('c', { ctrlKey: true }))
    expect(clipboard.value).toHaveLength(3)
    ctrl.onKeyDown(mkKey('ArrowRight'))
    expect(timeline.value.currentTime).toBeCloseTo(0.55, 4)
    ctrl.onKeyDown(mkKey('.'))
    expect(timeline.value.currentTime).toBeCloseTo(0.6, 4)
    ctrl.onKeyDown(mkKey('ArrowLeft'))
    expect(timeline.value.currentTime).toBeCloseTo(0.55, 4)
    ctrl.onKeyDown(mkKey(','))
    expect(timeline.value.currentTime).toBeCloseTo(0.5, 4)
    ctrl.onKeyDown(mkKey('v', { ctrlKey: true }))
    for (const tr of curClip.tracks) expect(tr.keyframes).toHaveLength(2)

    // Ctrl+D 复制选中、Space 切换播放、I 姿态采样插帧保持非零、Delete 删除选中、INPUT 内忽略按键
    ctrl.onKeyDown(mkKey('d', { ctrlKey: true }))
    for (const tr of curClip.tracks) expect(tr.keyframes).toHaveLength(3)

    ctrl.onKeyDown(mkKey(' '))
    expect(timeline.value.playing).toBe(true)

    selectedBone.value = 'head'
    timeline.value = { ...timeline.value, currentTime: 0.75, playing: false }
    ctrl.onKeyDown(mkKey('i'))
    const headTrack = curClip.tracks.find((t) => t.boneName === 'head')
    const insertedHead = headTrack?.keyframes.find((k) => Math.abs(k.time - 0.75) < 1e-4)
    expect(insertedHead?.dataPoints[0]?.pre[0]).toBeCloseTo(10, 2)

    ctrl.onKeyDown(mkKey('Delete'))
    expect(headTrack?.keyframes.some((k) => k.id === insertedHead?.id)).toBe(true)
    const afterDelete = curClip.tracks
      .find((t) => t.boneName === 'head')
      ?.keyframes.some((k) => k.id === insertedHead?.id)
    expect(afterDelete).toBe(false)

    const beforeSpace = timeline.value.playing
    ctrl.onKeyDown(
      mkKey(' ', {
        target: { tagName: 'INPUT', isContentEditable: false } as unknown as EventTarget
      })
    )
    expect(timeline.value.playing).toBe(beforeSpace)
  })

  it('事件轨指针拖拽改时间、主循环播放同步音频与静音/偏移/音量及极端长路径/骨骼名 SFC 校验', async () => {
    let curClip = upsertEffectMarker(makeHeavyClip(1, 2), 'particle', {
      id: 'm_drag',
      time: 0.5,
      effect: 'minecraft:basic_flame_particle'
    })
    const canvasEl = {
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 400, height: 54 }),
      setPointerCapture: vi.fn(),
      releasePointerCapture: vi.fn()
    } as unknown as HTMLCanvasElement
    const audioState: AudioTrackState = {
      filePath: 'sounds/deeply/nested/combat_arena/very_long_sword_slash_track_0123456789.ogg',
      muted: false,
      volume: 0.75,
      offsetSec: 0.25,
      durationSec: 2
    }
    const previewClip = ref<AnimationClip | null>(null)
    const commitClipSpy = vi.fn((next: AnimationClip) => {
      curClip = next
    })
    const ptr = createEffectTrackPointer({
      canvasRef: ref(canvasEl),
      selectedMarker: ref(null),
      editingOpen: ref(false),
      ctxMenu: ref({ show: false, x: 0, y: 0, timeSec: 0, channel: 'particle' }),
      getProps: () => ({
        clip: previewClip.value ?? curClip,
        timeline: {
          clipId: curClip.id,
          playing: false,
          currentTime: 0.5,
          duration: 2,
          fps: 20,
          playbackRate: 1,
          loopMode: 'loop'
        },
        tMin: 0,
        tMax: 2,
        waveformPeaks: null,
        audioState
      }),
      commitClip: commitClipSpy,
      setPreviewClip: (next) => {
        previewClip.value = next
      },
      updateTimeline: vi.fn(),
      audition: vi.fn()
    })

    // 命中 particle 通道 (y=26) at t=0.5s (x=100)，按 Alt 微调拖拽至 t=1.125s (x=225)
    ptr.onPointerDown({
      button: 0,
      clientX: 100,
      clientY: 26,
      altKey: false,
      pointerId: 1
    } as unknown as PointerEvent)
    ptr.onPointerMove({ clientX: 225, clientY: 26, altKey: true } as unknown as PointerEvent)
    expect(commitClipSpy).not.toHaveBeenCalled()
    expect(previewClip.value?.effects[0]?.keyframes[0]?.time).toBeCloseTo(1.125, 3)
    ptr.onPointerUp({
      clientX: 225,
      clientY: 26,
      altKey: true,
      pointerId: 1
    } as unknown as PointerEvent)
    expect(commitClipSpy).toHaveBeenCalledTimes(1)
    expect(curClip.effects[0]?.keyframes[0]?.time).toBeCloseTo(1.125, 3)

    // 主播放循环中随时间推进触发音效读取且静音时跳过触发
    const longAudioPath =
      'resource_pack/sounds/deeply/nested/arena/ultra_long_boss_battle_slash_sfx_0123456789_abcdef.ogg'
    const readSpy = vi.spyOn(studioEditorApi, 'readProjectAudio').mockResolvedValue(
      ok({
        filePath: longAudioPath,
        relativePath:
          'sounds/deeply/nested/arena/ultra_long_boss_battle_slash_sfx_0123456789_abcdef.ogg',
        mimeType: 'audio/ogg',
        bytes: new Uint8Array([1, 2, 3, 4])
      })
    )
    const listSpy = vi.spyOn(studioEditorApi, 'listProjectAudio').mockResolvedValue(
      ok({
        resourcePackRoot: '/rp',
        entries: [{ filePath: longAudioPath, resourceKey: 'boss.slash', ext: '.ogg', sizeBytes: 4 }]
      })
    )
    const soundClip = upsertEffectMarker(makeHeavyClip(1, 2), 'sound', {
      id: 'sfx_1',
      time: 0.4,
      effect: 'boss.slash'
    })
    const scope = effectScope()
    const tlRef = ref<TimelinePlaybackState>({
      clipId: soundClip.id,
      playing: true,
      currentTime: 0.3,
      duration: 2,
      fps: 30,
      playbackRate: 1,
      loopMode: 'loop'
    })
    scope.run(() => {
      const api = useTimelineAudioSync({
        tabId: ref('tab_sfx_sync'),
        projectId: ref('proj_sfx'),
        activeClip: computed(() => soundClip),
        timeline: tlRef
      })
      api.audioEntries.value = [
        { filePath: longAudioPath, resourceKey: 'boss.slash', ext: '.ogg', sizeBytes: 4 }
      ]
      api.updateAudioState({ muted: true, volume: 0.4, offsetSec: 0.1 })
      stepRegisteredAudioPlayback('tab_sfx_sync', {
        playing: true,
        timeSec: 0.45,
        prevTime: 0.3,
        playbackRate: 1,
        clip: soundClip
      })
      expect(readSpy).not.toHaveBeenCalled()
      api.updateAudioState({ muted: false })
      stepRegisteredAudioPlayback('tab_sfx_sync', {
        playing: true,
        timeSec: 0.45,
        prevTime: 0.3,
        playbackRate: 1,
        clip: soundClip
      })
      expect(readSpy).toHaveBeenCalledWith('proj_sfx', longAudioPath)
    })
    scope.stop()
    readSpy.mockRestore()
    listSpy.mockRestore()

    // 极端超长骨骼名 + 密集关键帧行构建，以及关键帧编辑抽屉/音画轨 SFC 编译无误且无重复标尺
    const longBoneName =
      'bone_extremely_long_articulated_dragon_wing_membrane_joint_0123456789_abcdefghijklmnop'
    const denseLongClip = upsertKeyframeOnClip(makeHeavyClip(50, 20), {
      boneName: longBoneName,
      channel: 'rotation',
      keyframe: {
        id: 'kf_long_bone',
        time: 0.25,
        interpolation: 'linear',
        uniform: false,
        dataPoints: [{ pre: [15, -30, 45] }]
      }
    })
    const denseRows = buildDopeSheetRows(null, denseLongClip, {
      includeSummary: true,
      expandedBones: new Set([longBoneName.toLowerCase()]),
      keyedOnly: true
    })
    expect(denseRows.some((r) => r.boneName === longBoneName)).toBe(true)
    expect(timelineKeyframeEditorSource).not.toContain('TimelineTrackRuler')
    for (const [name, src] of [
      ['AnimationTimelinePanel.vue', animationTimelinePanelSource],
      ['TimelineBodyHost.vue', timelineBodyHostSource],
      ['TimelineKeyframeEditor.vue', timelineKeyframeEditorSource],
      ['EffectTrackRow.vue', effectTrackRowSource],
      ['DopeSheetTree.vue', dopeSheetTreeSource],
      ['DopeSheetCanvas.vue', dopeSheetCanvasSource]
    ] as const) {
      const { descriptor, errors } = parse(src, { filename: name })
      expect(errors).toHaveLength(0)
      const sc = compileScript(descriptor, { id: name })
      const tpl = compileTemplate({
        source: descriptor.template!.content,
        filename: name,
        id: name,
        compilerOptions: { bindingMetadata: sc.bindings }
      })
      expect(tpl.errors).toHaveLength(0)
    }
  })

  it('samplePoseKeyframeValue 在 rotationGlobal 子骨骼轨道上插帧时保持全局朝向无跳变', () => {
    const steve = buildProceduralPlayerRigDocument('steve')
    const expanded = expandSingleSegmentBendRig(steve, inferRigPhysicsMeta(steve), {
      enabled: true,
      splitTorso: true
    })
    const profile = getFormatProfile('bedrock_entity')
    const clip: AnimationClip = {
      id: 'global_child',
      name: 'global_child',
      loop: 'loop',
      override: false,
      length: 1,
      snapping: 24,
      tracks: [
        {
          boneName: 'rightArm',
          channel: 'rotation',
          keyframes: [
            {
              id: 'ra0',
              time: 0,
              interpolation: 'linear',
              uniform: false,
              dataPoints: [{ pre: [0, 45, 0] }]
            }
          ]
        },
        {
          boneName: 'rightForearm',
          channel: 'rotation',
          rotationGlobal: true,
          keyframes: [
            {
              id: 'rf0',
              time: 0,
              interpolation: 'linear',
              uniform: false,
              dataPoints: [{ pre: [0, 90, 0] }]
            },
            {
              id: 'rf1',
              time: 1,
              interpolation: 'linear',
              uniform: false,
              dataPoints: [{ pre: [0, 90, 0] }]
            }
          ]
        }
      ],
      effects: []
    }
    const before = evaluateComposedAnimPoses({
      clip,
      timeSec: 0.5,
      vars: {},
      doc: expanded.doc,
      profile
    })
    const sampled = samplePoseKeyframeValue({
      doc: expanded.doc,
      clip,
      currentTime: 0.5,
      boneName: 'rightForearm',
      channel: 'rotation',
      profile
    })
    const updated = upsertKeyframeOnClip(clip, {
      boneName: 'rightForearm',
      channel: 'rotation',
      keyframe: {
        id: 'rf_ins',
        time: 0.5,
        interpolation: 'linear',
        uniform: false,
        dataPoints: [{ pre: sampled }]
      }
    })
    const after = evaluateComposedAnimPoses({
      clip: updated,
      timeSec: 0.5,
      vars: {},
      doc: expanded.doc,
      profile
    })
    const beforeDeg = before.get('rightForearm')?.rotationDeg ?? [0, 0, 0]
    const afterDeg = after.get('rightForearm')?.rotationDeg ?? [0, 0, 0]
    expect(Math.abs(afterDeg[0] - beforeDeg[0])).toBeLessThan(1e-3)
    expect(Math.abs(afterDeg[1] - beforeDeg[1])).toBeLessThan(1e-3)
    expect(Math.abs(afterDeg[2] - beforeDeg[2])).toBeLessThan(1e-3)
  })

  it('覆盖 Summary 框选、Shift 减选、缩远命中、同帧防重/大小写合并、rotationGlobal+Stance 及 LoopRange 通用包裹', () => {
    const steve = buildProceduralPlayerRigDocument('steve')
    const profile = getFormatProfile('bedrock_entity')
    const clip: AnimationClip = {
      id: 'c_dope',
      name: 'c_dope',
      loop: 'once',
      override: false,
      length: 100,
      snapping: 24,
      tracks: [
        {
          boneName: 'rightArm',
          channel: 'rotation',
          keyframes: [
            {
              id: 'k_dup',
              time: 1.5,
              interpolation: 'linear',
              uniform: false,
              dataPoints: [{ pre: [10, 0, 0] }]
            },
            {
              id: 'k_far',
              time: 50,
              interpolation: 'linear',
              uniform: false,
              dataPoints: [{ pre: [0, 0, 0] }]
            }
          ]
        }
      ],
      effects: []
    }
    const rows = buildDopeSheetRows(steve, clip, {
      includeSummary: true,
      expandedBones: new Set(),
      keyedOnly: true
    })
    expect(rows[0]?.kind).toBe('summary')
    // Summary 行框选命中真实关键帧 ID
    const sumHits = hitTestDopeSheetMarquee({
      rows,
      clip,
      minRow: 0,
      maxRow: 0,
      minTime: 49,
      maxTime: 51
    })
    expect(sumHits.has('k_far')).toBe(true)

    // 缩远视图（tMax=120）下 0.15s 以外、7px 以内的菱形仍可命中
    const hitFar = hitDopeSheetKeyframe({
      x: (50 / 120) * 400 + 4,
      y: 26,
      scrollTop: 0,
      tMin: 0,
      tMax: 120,
      width: 400,
      rows,
      clip
    })
    expect(hitFar?.id).toBe('k_far')

    // Shift 单项减选不重设整组选区且清空 selectedKfId
    const sel = ref(new Set<string>(['k_far']))
    const emitKf = vi.fn()
    const ctrl = createDopeSheetController({
      canvasRef: ref({
        getBoundingClientRect: () => ({ left: 0, top: 0, width: 400, height: 120 })
      } as unknown as HTMLCanvasElement),
      canvasSize: ref({ width: 400, height: 120 }),
      scrollTop: ref(0),
      selectedIds: sel,
      clipboard: ref([]),
      bookmarks: ref([]),
      dragDeltaTime: ref(0),
      marquee: ref(null),
      ctxMenu: ref({ show: false, x: 0, y: 0 }),
      rows: computed(() => rows),
      effectiveFps: computed(() => 24),
      clipDuration: computed(() => 100),
      getProps: () => ({
        doc: steve,
        clip,
        clips: [clip],
        timeline: {
          clipId: clip.id,
          playing: false,
          currentTime: 0,
          duration: 100,
          fps: 24,
          playbackRate: 1,
          loopMode: 'once'
        },
        molangVars: {},
        selectedBone: 'rightArm',
        selectedChannel: 'rotation',
        selectedKfId: 'k_far',
        tMin: 0,
        tMax: 120,
        snapEnabled: true
      }),
      emitUpdateTimeline: vi.fn(),
      emitUpdateClips: vi.fn(),
      emitSelectBone: vi.fn(),
      emitSelectChannel: vi.fn(),
      emitSelectKfId: emitKf,
      emitViewWindow: vi.fn(),
      emitAudition: vi.fn(),
      syncTreeScroll: vi.fn()
    })
    ctrl.onPointerDown({
      button: 0,
      shiftKey: true,
      altKey: false,
      clientX: (50 / 120) * 400 + 2,
      clientY: 26,
      pointerId: 1
    } as unknown as PointerEvent)
    expect(sel.value.size).toBe(0)
    expect(emitKf).toHaveBeenCalledWith(null)

    // upsertKeyframeOnClip 在 1e-4 容差内覆盖同帧且忽略骨骼大小写
    const deduped = upsertKeyframeOnClip(clip, {
      boneName: 'RightArm',
      channel: 'rotation',
      keyframe: {
        id: 'k_replace',
        time: 1.50002,
        interpolation: 'linear',
        uniform: false,
        dataPoints: [{ pre: [25, 0, 0] }]
      }
    })
    expect(deduped.tracks).toHaveLength(1)
    expect(deduped.tracks[0]!.keyframes).toHaveLength(2)

    // rotationGlobal + Stance 采样时不把局部 stance 错减到世界欧拉上
    const expanded = expandSingleSegmentBendRig(steve, inferRigPhysicsMeta(steve, profile), {
      enabled: true,
      splitTorso: true
    })
    const gClip: AnimationClip = {
      ...clip,
      length: 1,
      tracks: [
        {
          boneName: 'rightForearm',
          channel: 'rotation',
          rotationGlobal: true,
          keyframes: [
            {
              id: 'g0',
              time: 0,
              interpolation: 'linear',
              uniform: false,
              dataPoints: [{ pre: [0, 60, 0] }]
            }
          ]
        }
      ]
    }
    const sampledG = samplePoseKeyframeValue({
      doc: expanded.doc,
      clip: gClip,
      currentTime: 0,
      boneName: 'rightForearm',
      channel: 'rotation',
      profile,
      stanceBasePose: {
        enabled: true,
        squatDepth: 0.3,
        armBend: 0.2,
        boneOffsets: { rightForearm: { rotation: [15, 20, 0] } }
      }
    })
    expect(Math.abs(sampledG[1] - 60)).toBeLessThan(1e-2)

    // LoopRange 启用时即便 loopMode !== 'loop' 也按区间循环
    const wrapRes = resolveLoopNextTime(
      0.95,
      {
        clipId: gClip.id,
        playing: true,
        currentTime: 0.95,
        duration: 1,
        fps: 24,
        playbackRate: 1,
        loopMode: 'once',
        loopRange: { enabled: true, start: 0.2, end: 1 }
      },
      { clips: [gClip], dt: 0.1 }
    )
    expect(wrapRes.nextPlaying).toBe(true)
    expect(wrapRes.wrapped).toBe(true)
    expect(wrapRes.nextTime).toBeCloseTo(0.25, 3)

    // animation 子模式下全局 Delete 与 Ctrl+D 不触发生效
    const dupFn = vi.fn()
    const delFn = vi.fn()
    dispatchModelAnimShortcut(
      { key: 'Delete', preventDefault: vi.fn() } as unknown as KeyboardEvent,
      {
        submode: () => 'animation',
        gizmoSpace: () => 'global',
        hasSelection: () => true,
        save: vi.fn(),
        undo: vi.fn(),
        redo: vi.fn(),
        duplicateSelected: dupFn,
        deleteSelected: delFn,
        focusSelection: vi.fn(),
        setGizmoMode: vi.fn(),
        setGizmoSpace: vi.fn(),
        clearSelection: vi.fn(),
        togglePlay: vi.fn(),
        cancelDrag: () => false
      }
    )
    expect(delFn).not.toHaveBeenCalled()
    expect(dupFn).not.toHaveBeenCalled()
  })

  it('修复音频静音/错误清理/并发卸载释放、半开触发去重、dt/3 贝塞尔以及事件轨 pointercancel', async () => {
    // 1. dt / 3 贝塞尔默认柄系数对齐引擎
    const clip = makeHeavyClip(1, 2)
    const kf: Keyframe = {
      id: 'k_bez',
      time: 0,
      interpolation: 'bezier',
      uniform: false,
      dataPoints: [{ pre: [0, 0, 0] }]
    }
    const patchedBez = patchKeyframeBezierHandles({
      keyframe: kf,
      axis: 0,
      solved: { rightTime: 0.5, rightValue: 2, leftTime: -0.5, leftValue: 0 },
      dt: 1.5,
      updateRight: true,
      updateLeft: false
    })
    expect(patchedBez.bezierRightTime?.[1]).toBeCloseTo(0.5, 6)

    // 2. 曲线图 Canvas 多次播放帧重绘无报错且样本缓存按 BoneTrack 命中
    const ctx = makeMockCanvasCtx()
    drawGraphEditorCanvas({
      ctx,
      bounds: { tMin: 0, tMax: 1, vMin: -10, vMax: 10, width: 300, height: 150 },
      track: clip.tracks[0]!,
      visibleAxes: [true, true, true],
      selectedKfId: null,
      currentTime: 0.2
    })

    // 3. 音频半开触发去重与回退不误响
    const soundClip = upsertEffectMarker(clip, 'sound', {
      id: 'sfx_dup',
      time: 0.4,
      effect: 'boss.hit'
    })
    const readSpy = vi
      .spyOn(studioEditorApi, 'readProjectAudio')
      .mockResolvedValue(fail('invalid', 'fail', { code: 'editor_file_unreadable' }))
    const listSpy = vi.spyOn(studioEditorApi, 'listProjectAudio').mockResolvedValue(
      ok({
        resourcePackRoot: '/rp',
        entries: [
          { filePath: 'sounds/hit.ogg', resourceKey: 'boss.hit', ext: '.ogg', sizeBytes: 4 }
        ]
      })
    )
    const closeSpy = vi.fn(async () => undefined)
    const fakeGain = { gain: { value: 1 }, connect: vi.fn() }
    const fakeSrc = {
      buffer: null as unknown,
      playbackRate: { value: 1 },
      connect: vi.fn(),
      start: vi.fn(),
      stop: vi.fn(),
      disconnect: vi.fn(),
      onended: null as (() => void) | null
    }
    const origAudioCtx = (globalThis as { AudioContext?: unknown }).AudioContext
    ;(globalThis as { AudioContext?: unknown }).AudioContext = class {
      state = 'running'
      currentTime = 0
      destination = {}
      createGain = () => fakeGain
      createBufferSource = () => fakeSrc
      decodeAudioData = vi.fn(async () => ({
        duration: 2,
        numberOfChannels: 1,
        getChannelData: () => new Float32Array(10)
      }))
      resume = vi.fn(async () => undefined)
      close = closeSpy
    }
    try {
      // playScrubSlice 复用 GainNode 并挂 onended 断开
      const scrubCtx = new AudioContext()
      const fakeBuf = { duration: 1 } as AudioBuffer
      playScrubSlice({ ctx: scrubCtx, buffer: fakeBuf, offsetSec: 0.1, volume: 0.8 })
      expect(fakeSrc.onended).toBeTypeOf('function')
      fakeSrc.onended?.()
      expect(fakeSrc.disconnect).toHaveBeenCalled()

      // readProjectAudio 失败后清零 durationSec 且 dispose 关闭 AudioContext
      const scope = effectScope()
      const audioTrackRef = ref<{
        filePath: string
        offsetSec: number
        volume: number
        muted: boolean
      } | null>({
        filePath: 'sounds/fail.ogg',
        offsetSec: 0,
        volume: 0.7,
        muted: false
      })
      const tlRef = ref<TimelinePlaybackState>({
        clipId: soundClip.id,
        playing: true,
        currentTime: 0.4,
        duration: 2,
        fps: 30,
        playbackRate: 1,
        loopMode: 'loop'
      })
      let syncApi: ReturnType<typeof useTimelineAudioSync> | null = null
      scope.run(() => {
        syncApi = useTimelineAudioSync({
          tabId: ref('tab_fail_audio'),
          projectId: ref('proj_fail'),
          activeClip: computed(() => soundClip),
          timeline: tlRef,
          audioTrack: audioTrackRef
        })
        syncApi.audioEntries.value = [
          { filePath: 'sounds/hit.ogg', resourceKey: 'boss.hit', ext: '.ogg', sizeBytes: 4 }
        ]
        syncApi.eng.effectBuffers.set('sounds/hit.ogg', fakeBuf)
      })
      await Promise.resolve()
      await Promise.resolve()
      expect(syncApi!.audioState.value.durationSec).toBe(0)

      // 连续两帧刚好踩在 t=0.4 边界仅触发一次音效，且未标记 wrapped 的回跳不触发
      fakeSrc.start.mockClear()
      stepRegisteredAudioPlayback('tab_fail_audio', {
        playing: true,
        timeSec: 0.4,
        prevTime: 0.35,
        playbackRate: 1,
        clip: soundClip
      })
      stepRegisteredAudioPlayback('tab_fail_audio', {
        playing: true,
        timeSec: 0.45,
        prevTime: 0.4,
        playbackRate: 1,
        clip: soundClip
      })
      stepRegisteredAudioPlayback('tab_fail_audio', {
        playing: true,
        timeSec: 0.1,
        prevTime: 0.9,
        wrapped: false,
        playbackRate: 1,
        clip: soundClip
      })
      expect(fakeSrc.start).toHaveBeenCalledTimes(1)

      // 调音量不清空/重载正在播放的伴奏
      readSpy.mockClear()
      syncApi!.updateAudioState({ volume: 0.5 })
      expect(readSpy).not.toHaveBeenCalled()

      // pointercancel 丢弃事件轨预览不提交
      const ptrCancelCommit = vi.fn()
      const previewRef = ref<AnimationClip | null>(null)
      const ptr = createEffectTrackPointer({
        canvasRef: ref({
          getBoundingClientRect: () => ({ left: 0, top: 0, width: 200, height: 52 })
        } as unknown as HTMLCanvasElement),
        selectedMarker: ref(null),
        editingOpen: ref(false),
        ctxMenu: ref({ show: false, x: 0, y: 0, timeSec: 0, channel: 'sound' }),
        getProps: () => ({
          clip: soundClip,
          timeline: tlRef.value,
          tMin: 0,
          tMax: 2,
          waveformPeaks: null,
          audioState: syncApi!.audioState.value
        }),
        commitClip: ptrCancelCommit,
        setPreviewClip: (c) => (previewRef.value = c),
        updateTimeline: vi.fn(),
        audition: vi.fn()
      })
      ptr.onPointerDown({
        button: 0,
        clientX: 40,
        clientY: 10,
        altKey: false,
        pointerId: 1
      } as unknown as PointerEvent)
      ptr.onPointerMove({ clientX: 120, clientY: 10, altKey: true } as unknown as PointerEvent)
      expect(previewRef.value).not.toBeNull()
      ptr.onPointerCancel({ pointerId: 1 } as unknown as PointerEvent)
      expect(previewRef.value).toBeNull()
      expect(ptrCancelCommit).not.toHaveBeenCalled()

      scope.stop()
      expect(closeSpy).toHaveBeenCalledTimes(1)
    } finally {
      ;(globalThis as { AudioContext?: unknown }).AudioContext = origAudioCtx
      readSpy.mockRestore()
      listSpy.mockRestore()
    }
  })

  it('曲线图拖拽在拖动期冻结 Y 轴 dragBounds 不发生值域震荡且保留断点关键帧 pre/post 差值', () => {
    const baseClip: AnimationClip = {
      id: 'c_ge_drag',
      name: 'ge_drag',
      loop: 'once',
      override: false,
      length: 1,
      snapping: 24,
      tracks: [
        {
          boneName: 'arm',
          channel: 'rotation',
          keyframes: [
            {
              id: 'k_disc',
              time: 0.5,
              interpolation: 'bezier',
              uniform: false,
              dataPoints: [{ pre: [10, 0, 0], post: [25, 0, 0] }]
            }
          ]
        }
      ],
      effects: []
    }
    const frozenBounds = { tMin: 0, tMax: 1, vMin: -20, vMax: 40, width: 244, height: 122 }
    const drag = {
      kind: 'keyframe',
      keyframeId: 'k_disc',
      axis: 0,
      dragBounds: frozenBounds
    } as const
    // 从 y=50 拖至超出原 vMax 的 y=12，因使用冻结 dragBounds，两次求值均基于同一 Y 标尺
    const step1 = stepGraphDragClip({
      baseClip,
      track: baseClip.tracks[0]!,
      drag,
      localX: 144,
      localY: 12,
      locked: true
    })!
    const kf1 = step1.tracks[0]!.keyframes[0]!
    expect(kf1.dataPoints[0]?.post?.[0]).toBeCloseTo(46, 2)
    expect(kf1.dataPoints[0]?.pre?.[0]).toBeCloseTo(31, 2)

    const patched2 = patchDraggedKeyframeValue(
      { track: step1.tracks[0]!, kf: kf1, dragAxis: 0 },
      { pointerTime: 0.5, pointerValue: 46 }
    )
    expect(patched2.dataPoints[0]?.post?.[0]).toBeCloseTo(46, 3)
    expect(patched2.dataPoints[0]?.pre?.[0]).toBeCloseTo(31, 3)
  })

  it('部分选中汇总行多关键帧后点击或右键该汇总点会补全选中同组全部关键帧', () => {
    const clip: AnimationClip = {
      id: 'c_sum_sel',
      name: 'sum_sel',
      loop: 'once',
      override: false,
      length: 2,
      snapping: 24,
      tracks: [
        {
          boneName: 'arm',
          channel: 'rotation',
          keyframes: [
            {
              id: 'kf_r',
              time: 0.5,
              interpolation: 'linear',
              uniform: true,
              dataPoints: [{ pre: [10, 0, 0], post: [10, 0, 0] }]
            }
          ]
        },
        {
          boneName: 'arm',
          channel: 'position',
          keyframes: [
            {
              id: 'kf_p',
              time: 0.5,
              interpolation: 'linear',
              uniform: true,
              dataPoints: [{ pre: [1, 2, 3], post: [1, 2, 3] }]
            }
          ]
        }
      ],
      effects: []
    }
    const timeline: TimelinePlaybackState = {
      clipId: clip.id,
      playing: false,
      currentTime: 0,
      duration: 2,
      fps: 24,
      playbackRate: 1,
      loopMode: 'once'
    }
    const selectedIds = ref(new Set<string>(['kf_r']))
    const rows = computed(() => [
      {
        kind: 'summary' as const,
        id: 'summary',
        boneName: '',
        channel: 'rotation' as const,
        trackKey: ''
      }
    ])
    const ctxMenu = ref({ show: false, x: 0, y: 0 })
    const fakeCanvas = {
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 400, height: 120 })
    } as unknown as HTMLCanvasElement
    const ctrl = createDopeSheetController({
      canvasRef: ref(fakeCanvas),
      canvasSize: ref({ width: 400, height: 120 }),
      scrollTop: ref(0),
      dragDeltaTime: ref(0),
      marquee: ref(null),
      ctxMenu,
      rows,
      selectedIds,
      clipboard: ref<readonly KeyframeClipboardItem[]>([]),
      bookmarks: ref<number[]>([]),
      clipDuration: computed(() => 2),
      effectiveFps: computed(() => 24),
      getProps: () => ({
        doc: null,
        clip,
        clips: [clip],
        molangVars: {},
        selectedBone: 'arm',
        selectedBoneName: 'arm',
        selectedChannel: 'rotation',
        selectedKfId: 'kf_r',
        timeline,
        snapEnabled: false,
        tMin: 0,
        tMax: 2
      }),
      emitUpdateClips: vi.fn(),
      emitUpdateTimeline: vi.fn(),
      emitSelectBone: vi.fn(),
      emitSelectChannel: vi.fn(),
      emitSelectKfId: vi.fn(),
      emitViewWindow: vi.fn(),
      emitAudition: vi.fn(),
      syncTreeScroll: vi.fn()
    })

    // 汇总行中心在 y=35（DOPE_RULER_HEIGHT + half row），t=0.5 对应 x=100
    ctrl.onPointerDown({
      button: 0,
      clientX: 100,
      clientY: 35,
      shiftKey: false,
      altKey: false,
      ctrlKey: false,
      metaKey: false,
      pointerId: 1
    } as unknown as PointerEvent)
    expect(selectedIds.value.has('kf_r')).toBe(true)
    expect(selectedIds.value.has('kf_p')).toBe(true)

    // 重置为仅选中 kf_r，再通过右键触发补全选中
    selectedIds.value = new Set(['kf_r'])
    ctrl.onContextMenu({ clientX: 100, clientY: 35 } as unknown as MouseEvent)
    expect(selectedIds.value.has('kf_r')).toBe(true)
    expect(selectedIds.value.has('kf_p')).toBe(true)
    expect(ctxMenu.value.show).toBe(true)
  })
})
