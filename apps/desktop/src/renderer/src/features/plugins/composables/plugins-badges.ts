/** 插件状态与信任等级映射：统一提供 12 态生命周期标签、信任等级与风险色映射。 */
import type {
  PluginPermissionRisk,
  PluginState,
  PluginTrustLevel
} from '@workbench/plugin-contract'
import type { StatusDotTone } from '../../../components/base/StatusDot.vue'

export type TagTone = 'default' | 'info' | 'success' | 'warning' | 'error'

const STATE_TONES: Readonly<Record<PluginState, TagTone>> = {
  discovered: 'default',
  invalid: 'error',
  incompatible: 'warning',
  staged: 'info',
  pending_consent: 'warning',
  installed_disabled: 'default',
  enabled_dormant: 'info',
  activating: 'info',
  active: 'success',
  deactivating: 'warning',
  upgrading: 'info',
  faulted: 'error'
}

const TRUST_TONES: Readonly<Record<PluginTrustLevel, TagTone>> = {
  official: 'success',
  verified: 'info',
  community: 'warning',
  local: 'default'
}

const RISK_TONES: Readonly<Record<PluginPermissionRisk, TagTone>> = {
  low: 'default',
  medium: 'warning',
  high: 'error'
}

export function stateTagTone(state: PluginState): TagTone {
  return STATE_TONES[state]
}

export function trustTagTone(level: PluginTrustLevel): TagTone {
  return TRUST_TONES[level]
}

export function riskTagTone(risk: PluginPermissionRisk): TagTone {
  return RISK_TONES[risk]
}

export function stateDotTone(state: PluginState): StatusDotTone {
  const tone = STATE_TONES[state]
  return tone === 'default' ? 'muted' : tone
}

export function stateDotPulse(state: PluginState): boolean {
  return state === 'active' || state === 'activating' || state === 'upgrading'
}
