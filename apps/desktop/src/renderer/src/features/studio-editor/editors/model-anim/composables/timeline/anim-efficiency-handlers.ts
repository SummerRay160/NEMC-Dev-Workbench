/** 动作效率工具操作句柄：统一封装区间编辑、中间帧偏置预览提交、层烘焙及姿态捕获镜像。 */
import type { Ref } from 'vue'
import type {
  AnimationClip,
  BoneChannel,
  ModelFormatProfile,
  SceneDocument
} from '@workbench/mc-model-anim-engine'
import type { useAnimLayers } from './use-anim-layers'

export type AnimLayersApi = ReturnType<typeof useAnimLayers>

export interface EfficiencyActionHandlers {
  readonly applyInterval: (target: {
    readonly clip: AnimationClip
    readonly bone: string
    readonly channel: BoneChannel
  }) => void
  readonly previewTween: (
    target: { readonly clip: AnimationClip; readonly bone: string; readonly channel: BoneChannel },
    bias: number
  ) => void
  readonly commitTween: (target: {
    readonly clip: AnimationClip
    readonly bone: string
    readonly channel: BoneChannel
  }) => void
  readonly bakeLayer: (clip: AnimationClip, layerId: string) => void
  readonly capturePose: (clip: AnimationClip) => void
  readonly applyPose: (clip: AnimationClip, poseId: string, mirror: boolean) => void
}

export interface EfficiencyCtx {
  readonly doc: Ref<SceneDocument | null>
  readonly profile: Ref<ModelFormatProfile | null>
  readonly clips: Ref<readonly AnimationClip[]>
  readonly currentTime: Ref<number>
  readonly molangVars: Ref<Record<string, number>>
  readonly animLayers: AnimLayersApi
  readonly commitClips: (next: readonly AnimationClip[]) => Promise<void>
  readonly setPreviewClips: (next: readonly AnimationClip[] | null) => void
}

function buildTweenAndIntervalOps(
  ctx: EfficiencyCtx,
  replaceClip: (nextClip: AnimationClip) => readonly AnimationClip[]
) {
  return {
    applyInterval: (target: {
      readonly clip: AnimationClip
      readonly bone: string
      readonly channel: BoneChannel
    }): void => {
      const next = ctx.animLayers.runIntervalEdit(target.clip, {
        boneNames: target.bone ? [target.bone] : undefined,
        channel: target.channel,
        centerTime: ctx.currentTime.value
      })
      ctx.setPreviewClips(null)
      void ctx.commitClips(replaceClip(next))
    },
    previewTween: (
      target: {
        readonly clip: AnimationClip
        readonly bone: string
        readonly channel: BoneChannel
      },
      bias: number
    ): void => {
      ctx.animLayers.setTweenBias(bias)
      if (!target.bone) return
      if (Math.abs(bias) < 1e-4) {
        ctx.setPreviewClips(null)
        return
      }
      const next = ctx.animLayers.previewTween(target.clip, {
        boneName: target.bone,
        channel: target.channel,
        time: ctx.currentTime.value
      })
      ctx.setPreviewClips(replaceClip(next))
    },
    commitTween: (target: {
      readonly clip: AnimationClip
      readonly bone: string
      readonly channel: BoneChannel
    }): void => {
      if (!target.bone) return
      const next = ctx.animLayers.commitTween(target.clip, {
        boneName: target.bone,
        channel: target.channel,
        time: ctx.currentTime.value
      })
      ctx.setPreviewClips(null)
      void ctx.commitClips(replaceClip(next))
    }
  }
}

/** 创建效率工具条动作回调集合，将层烘焙与姿态库镜像绑定到当前激活剪辑与时间。 */
export function createEfficiencyActionHandlers(ctx: EfficiencyCtx): EfficiencyActionHandlers {
  const replaceClip = (nextClip: AnimationClip): readonly AnimationClip[] =>
    ctx.clips.value.map((c) => (c.id === nextClip.id ? nextClip : c))
  return {
    ...buildTweenAndIntervalOps(ctx, replaceClip),
    bakeLayer: (clip: AnimationClip, layerId: string): void => {
      const baked = ctx.animLayers.bakeLayer(clip, {
        layerId,
        allClips: ctx.clips.value,
        eulerOrder: ctx.profile.value?.eulerOrder
      })
      if (baked) void ctx.commitClips(replaceClip(baked))
    },
    capturePose: (clip: AnimationClip): void => {
      ctx.animLayers.capturePose(clip, ctx.currentTime.value, {
        doc: ctx.doc.value ?? undefined,
        profile: ctx.profile.value ?? undefined,
        vars: ctx.molangVars.value
      })
    },
    applyPose: (clip: AnimationClip, poseId: string, mirror: boolean): void => {
      const next = ctx.animLayers.applyPose(clip, poseId, {
        timeSec: ctx.currentTime.value,
        mirror
      })
      void ctx.commitClips(replaceClip(next))
    }
  }
}
