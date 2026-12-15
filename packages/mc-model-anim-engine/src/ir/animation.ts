/** 动画片段、关键帧轨道、事件轨与动画控制器状态机 IR 定义。 */
import type { Vec3 } from './types'

export type MolangScalar = number | string
export type MolangVec3 = readonly [MolangScalar, MolangScalar, MolangScalar]

export type InterpolationMode = 'linear' | 'catmullrom' | 'bezier' | 'step'
export type AnimationLoopMode = 'once' | 'loop' | 'hold_on_last_frame'
export type BoneChannel = 'position' | 'rotation' | 'scale'
export type EffectChannel = 'sound' | 'particle' | 'timeline'

export interface KeyframeDataPoint {
  readonly pre: MolangVec3
  readonly post?: MolangVec3
}

export interface Keyframe {
  readonly id: string
  readonly time: number
  readonly interpolation: InterpolationMode
  readonly uniform: boolean
  readonly dataPoints: readonly KeyframeDataPoint[]
  readonly bezierLeftTime?: Vec3
  readonly bezierLeftValue?: Vec3
  readonly bezierRightTime?: Vec3
  readonly bezierRightValue?: Vec3
  readonly easing?: string
  readonly easingArgs?: readonly number[]
}

export interface BoneTrack {
  readonly boneName: string
  readonly channel: BoneChannel
  readonly rotationGlobal?: boolean
  readonly quaternionInterpolation?: boolean
  readonly keyframes: readonly Keyframe[]
}

export interface EffectKeyframe {
  readonly id: string
  readonly time: number
  readonly effect: string
  readonly locator?: string
  readonly preEffectScript?: string
}

export interface EffectTrack {
  readonly channel: EffectChannel
  readonly keyframes: readonly EffectKeyframe[]
}

export interface AnimationClip {
  readonly id: string
  readonly name: string
  readonly loop: AnimationLoopMode
  readonly override: boolean
  readonly length: number
  readonly snapping: number
  readonly animTimeUpdate?: string
  readonly blendWeight?: string
  readonly startDelay?: string
  readonly loopDelay?: string
  readonly extraFields?: Readonly<Record<string, unknown>>
  readonly tracks: readonly BoneTrack[]
  readonly effects: readonly EffectTrack[]
  readonly rawSpanPath?: string
}

export interface ControllerTransition {
  readonly targetState: string
  readonly condition: string
}

export type ControllerAnimationRef = string | Readonly<Record<string, string>>

export interface ControllerState {
  readonly animations: readonly ControllerAnimationRef[]
  readonly transitions: readonly ControllerTransition[]
  readonly blendTransition?: number
  readonly blendViaShortestPath?: boolean
  readonly onEntry?: readonly string[]
  readonly onExit?: readonly string[]
  readonly variables?: Readonly<
    Record<
      string,
      {
        readonly input: string
        readonly remapCurve?: Readonly<Record<string, number>>
      }
    >
  >
}

export interface AnimationController {
  readonly id: string
  readonly name: string
  readonly initialState: string
  readonly states: Readonly<Record<string, ControllerState>>
}
