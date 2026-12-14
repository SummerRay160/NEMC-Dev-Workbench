/** 骨骼装配抽屉常量与带走马灯省略标签渲染辅助。 */
import { h } from 'vue'
import type { SelectOption } from 'naive-ui'
import type {
  RigBoneRole,
  SceneDocument,
  StanceBasePoseConfig
} from '@workbench/mc-model-anim-engine'
import MarqueeText from '../../../../../components/base/MarqueeText.vue'

export const DEFAULT_STANCE_BASE_POSE: StanceBasePoseConfig = {
  enabled: false,
  squatDepth: 0,
  armBend: 0,
  boneOffsets: {}
}

const RIG_BONE_ROLES: readonly RigBoneRole[] = [
  'root',
  'pelvis',
  'spine',
  'chest',
  'head',
  'arm_l',
  'forearm_l',
  'hand_l',
  'arm_r',
  'forearm_r',
  'hand_r',
  'thigh_l',
  'shin_l',
  'foot_l',
  'thigh_r',
  'shin_r',
  'foot_r',
  'tail',
  'cape',
  'weapon',
  'custom'
]

export function renderRigMarqueeLabel(option: SelectOption) {
  const text = String(option.label ?? '')
  return h(MarqueeText, { text, title: text })
}

function resolveSelectedBoneName(
  doc: SceneDocument | null,
  selectedNodeIds: readonly string[]
): string | null {
  if (!doc) return null
  for (const id of selectedNodeIds) {
    let cur = doc.nodes[id]
    while (cur) {
      if (cur.kind === 'group') return cur.name
      cur = cur.parentId ? doc.nodes[cur.parentId] : undefined
    }
  }
  return null
}

export function buildBoneSelectOptions(doc: SceneDocument | null): SelectOption[] {
  if (!doc) return []
  return Object.values(doc.nodes)
    .filter((n) => n.kind === 'group' && n.name)
    .map((n) => ({ label: n.name, value: n.name }))
}

export interface BendSliderSpec {
  readonly key: 'splitRatio' | 'seamOverlap' | 'coreInflateDelta' | 'outerInflateDelta'
  readonly labelKey: string
  readonly min: number
  readonly max: number
  readonly step: number
  readonly fallback: number
  readonly decimals?: number
}

export const RIG_BEND_SLIDERS: readonly BendSliderSpec[] = [
  {
    key: 'splitRatio',
    labelKey: 'rigBendSplitRatio',
    min: 0.35,
    max: 0.65,
    step: 0.01,
    fallback: 0.5
  },
  {
    key: 'seamOverlap',
    labelKey: 'rigBendSeamOverlap',
    min: 0,
    max: 3.0,
    step: 0.05,
    fallback: 0.25
  },
  {
    key: 'coreInflateDelta',
    labelKey: 'rigBendCoreInflate',
    min: -0.05,
    max: 0.05,
    step: 0.001,
    fallback: -0.012,
    decimals: 3
  },
  {
    key: 'outerInflateDelta',
    labelKey: 'rigBendOuterInflate',
    min: -0.05,
    max: 0.05,
    step: 0.001,
    fallback: -0.015,
    decimals: 3
  }
]

export function buildRoleSelectOptions(tr: (key: string) => string): SelectOption[] {
  return RIG_BONE_ROLES.map((role) => ({ label: tr(`rigRoles.${role}`), value: role }))
}

export function resolvePickedBoneName(opts: {
  readonly doc: SceneDocument | null
  readonly selectedNodeIds: readonly string[]
  readonly current: string | null
  readonly options: readonly SelectOption[]
}): string | null {
  const resolved = resolveSelectedBoneName(opts.doc, opts.selectedNodeIds)
  if (resolved) return resolved
  return opts.current && !opts.options.some((o) => o.value === opts.current) ? null : opts.current
}
