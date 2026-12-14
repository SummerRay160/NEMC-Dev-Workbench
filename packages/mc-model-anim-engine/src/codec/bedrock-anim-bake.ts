/** Bedrock 动画编码前的可选平级 6 骨烘焙桥接器，用于隔离分层骨架写回逻辑。 */
import type { AnimationClip, SceneDiagnostic } from '../ir'
import { bakeHierarchicalClipToFlatSixBone } from './flat-rig-bake'
import type { CodecEncodeOptions } from './types'

/** 根据编码选项将分层片段烘焙为原版 6 骨平级轨道，并汇总导出诊断告警。 */
export function prepareBedrockAnimationClips(
  clips: readonly AnimationClip[],
  options: CodecEncodeOptions
): { readonly clips: readonly AnimationClip[]; readonly diagnostics: readonly SceneDiagnostic[] } {
  if (!options.bedrockFlatTarget || !options.sourceDoc || options.bakeHierarchyToFlat === false) {
    return { clips, diagnostics: [] }
  }
  const bakedClips: AnimationClip[] = []
  const diagnostics: SceneDiagnostic[] = []
  for (const clip of clips) {
    const baked = bakeHierarchicalClipToFlatSixBone(clip, options.sourceDoc, {
      target: 'bedrock_6',
      isolateFirstPersonArms: options.isolateFirstPersonArms ?? false,
      stanceBasePose: options.stanceBasePose
    })
    bakedClips.push(baked.clip)
    diagnostics.push(...baked.diagnostics)
  }
  return { clips: bakedClips, diagnostics }
}
