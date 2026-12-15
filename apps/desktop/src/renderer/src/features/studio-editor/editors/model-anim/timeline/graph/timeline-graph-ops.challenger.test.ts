/** 曲线编辑器贝塞尔求值与引擎求值在段尾关键帧存在 pre/post 断点时的一致性回归测试。 */
import { evaluateClipPose, type AnimationClip } from '@workbench/mc-model-anim-engine'
import { describe, expect, it } from 'vitest'
import { sampleChannelCurvePoints } from './timeline-graph-ops'

describe('timeline-graph-ops discontinuous endpoint parity', () => {
  it('matches engine evaluateClipPose when the segment end keyframe has a pre/post discontinuity', () => {
    const clip: AnimationClip = {
      id: 'c_graph_disc',
      name: 'graph_disc',
      length: 1,
      loop: 'once',
      override: false,
      snapping: 30,
      tracks: [
        {
          boneName: 'head',
          channel: 'rotation',
          keyframes: [
            {
              id: 'k0',
              time: 0,
              interpolation: 'bezier',
              uniform: false,
              dataPoints: [{ pre: [0, 0, 0] }],
              bezierRightTime: [0.33, 0.33, 0.33],
              bezierRightValue: [50, 0, 0]
            },
            {
              id: 'k1',
              time: 1,
              interpolation: 'bezier',
              uniform: false,
              dataPoints: [{ pre: [10, 0, 0], post: [20, 0, 0] }],
              bezierLeftTime: [-0.33, -0.33, -0.33],
              bezierLeftValue: [0, 0, 0]
            }
          ]
        }
      ],
      effects: []
    }

    const engineAt05 = evaluateClipPose(clip, 0.5).get('head')?.rotationDeg?.[0] ?? 0
    const track = clip.tracks[0]
    expect(track).toBeDefined()
    if (!track) return
    const graphPts = sampleChannelCurvePoints({
      track,
      axis: 0,
      tMin: 0,
      tMax: 1,
      sampleCount: 2
    })
    const graphAt05 = graphPts[1]?.value ?? 0
    expect(Math.abs(graphAt05 - engineAt05)).toBeLessThan(1e-3)
  })
})
