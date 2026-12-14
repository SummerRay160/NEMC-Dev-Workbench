/** PreviewRigPopover 纯视图投影：来源元信息、骨骼匹配诊断与候选列表筛选。 */
import type { BoneMatchDiagnosticResult } from '@workbench/mc-model-anim-engine'
import * as Lucide from 'lucide-vue-next'
import type { Component } from 'vue'
import type { RankedPreviewRigCandidate } from '../composables/preview-rig-ranking'
import type { UsePreviewRigReturn } from '../composables/use-preview-rig'

export type PreviewRigLabelFn = (key: string, params?: Record<string, unknown>) => string

export interface PreviewRigSourceMeta {
  readonly icon: Component
  readonly label: string
  readonly badge: string
}

function resolveAutoSourceMeta(
  auto: { readonly label: string; readonly fromEntity: boolean } | null | undefined,
  L: PreviewRigLabelFn
): PreviewRigSourceMeta {
  if (!auto) return { icon: Lucide.Box, label: L('noneSelected'), badge: L('noneSelected') }
  return {
    icon: auto.fromEntity ? Lucide.Boxes : Lucide.Box,
    label: auto.label,
    badge: L(auto.fromEntity ? 'sourceEntity' : 'sourceProject')
  }
}

export function resolvePreviewRigSourceMeta(
  rig: UsePreviewRigReturn,
  L: PreviewRigLabelFn
): PreviewRigSourceMeta {
  const s = rig.rigSource.value
  if (s.kind === 'builtin') {
    return {
      icon: Lucide.User,
      label: L(s.variant === 'alex' ? 'builtinAlex' : 'builtinSteve'),
      badge: L('sourceBuiltin')
    }
  }
  if (s.kind === 'external') {
    return { icon: Lucide.Layers, label: s.name, badge: L('sourceExternal') }
  }
  if (s.kind !== 'project') return resolveAutoSourceMeta(rig.autoHostMeta?.value, L)
  const isEnt = s.assetKind === 'entity' || s.assetKind === 'attachable'
  return {
    icon: isEnt ? Lucide.Boxes : Lucide.Box,
    label: s.relativePath.split('/').at(-1) ?? s.relativePath,
    badge: L(isEnt ? 'sourceEntity' : 'sourceProject')
  }
}

export function buildPreviewRigDiagView(
  rig: UsePreviewRigReturn,
  hasActiveClip: boolean,
  L: PreviewRigLabelFn
) {
  const match: BoneMatchDiagnosticResult = rig.boneMatch.value
  const { matchedCount: m, totalTrackBones: tot, caseMismatchCount: cm, missedTracks } = match
  if (!rig.autoHostMeta?.value && (!rig.rigDoc.value || rig.rigSource.value.kind === 'none')) {
    return { kind: 'muted' as const, text: L('diagEmptyRig'), badge: null }
  }
  if (!hasActiveClip || tot === 0) {
    return { kind: 'muted' as const, text: L('diagNoClip'), badge: null }
  }
  const tagType = (m === 0 ? 'error' : m === tot && cm === 0 ? 'success' : 'warning') as
    'success' | 'warning' | 'error'
  const rows = missedTracks.map((tr) => ({
    bone: tr.trackBone,
    type: (tr.kind === 'case_mismatch' ? 'warning' : 'error') as 'warning' | 'error',
    text:
      tr.kind === 'case_mismatch'
        ? L('diagCaseMismatch', { rig: tr.matchedRigBone ?? '' })
        : tr.suggestedRigBone
          ? L('diagSuggest', { bone: tr.suggestedRigBone })
          : L('diagMissing')
  }))
  const counts = { matched: m, total: tot }
  return {
    kind: 'active' as const,
    tagType,
    badge: L('matchPercent', counts),
    summary: L('diagMatched', counts),
    rows
  }
}

export interface CandidateListArgs {
  readonly candidates: readonly RankedPreviewRigCandidate[]
  readonly activePath: string
  readonly query: string
}

export function buildPreviewRigCandidateItems(args: CandidateListArgs, L: PreviewRigLabelFn) {
  const q = args.query.trim().toLowerCase()
  return args.candidates
    .filter(
      ({ candidate: c }) =>
        !q || `${c.name} ${c.relativePath} ${c.identifier}`.toLowerCase().includes(q)
    )
    .map(({ candidate: c, lastUsed, totalTrackBones, boneOverlapCount }) => {
      const tags: { readonly text: string; readonly type: 'info' | 'success' }[] = []
      if (lastUsed) tags.push({ text: L('lastUsedBadge'), type: 'info' })
      if (totalTrackBones > 0) {
        tags.push({
          text: L('matchPercent', { matched: boneOverlapCount, total: totalTrackBones }),
          type: 'success'
        })
      }
      return {
        filePath: c.filePath,
        name: c.name,
        relativePath: c.relativePath,
        active: args.activePath === c.filePath,
        tags,
        kindLabel: L(
          c.assetKind === 'entity' || c.assetKind === 'attachable'
            ? 'sourceEntity'
            : 'sourceProject'
        )
      }
    })
}
