/** 插件 12 态生命周期状态机：定义合法转移表与状态校验守卫。 */
import type { PluginState } from '@workbench/plugin-contract'
import { fail, ok, type Result } from '@workbench/shared'

const VALID_TRANSITIONS: Readonly<Record<PluginState, ReadonlySet<PluginState>>> = {
  discovered: new Set(['invalid', 'incompatible', 'staged']),
  invalid: new Set([]),
  incompatible: new Set(['upgrading']),
  staged: new Set(['pending_consent', 'invalid']),
  pending_consent: new Set(['enabled_dormant', 'installed_disabled', 'upgrading']),
  installed_disabled: new Set(['enabled_dormant', 'upgrading', 'deactivating']),
  enabled_dormant: new Set([
    'activating',
    'active',
    'installed_disabled',
    'upgrading',
    'deactivating'
  ]),
  activating: new Set(['active', 'faulted', 'deactivating']),
  active: new Set(['deactivating', 'faulted', 'enabled_dormant']),
  deactivating: new Set(['enabled_dormant', 'installed_disabled', 'faulted']),
  upgrading: new Set(['pending_consent', 'enabled_dormant', 'installed_disabled', 'faulted']),
  faulted: new Set(['enabled_dormant', 'installed_disabled', 'upgrading', 'deactivating'])
}

export function canTransitionPluginState(from: PluginState, to: PluginState): boolean {
  if (from === to) return true
  return VALID_TRANSITIONS[from].has(to)
}

export function transitionPluginState(from: PluginState, to: PluginState): Result<PluginState> {
  if (!canTransitionPluginState(from, to)) {
    return fail('invalid', `不允许的插件状态转移：${from} -> ${to}`, { code: 'invalid_request' })
  }
  return ok(to)
}
