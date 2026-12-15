import { describe, expect, it } from 'vitest'
import {
  getPermissionMeta,
  isHighRiskPermission,
  isValidPluginPermission,
  PLUGIN_PERMISSIONS,
  PLUGIN_STATES,
  PLUGIN_TIERS,
  PLUGIN_TRUST_LEVELS
} from './index'

describe('生命周期与权限契约', () => {
  it('精确包含 12 个生命周期状态且无重复', () => {
    expect(PLUGIN_STATES).toEqual([
      'discovered',
      'invalid',
      'incompatible',
      'staged',
      'pending_consent',
      'installed_disabled',
      'enabled_dormant',
      'activating',
      'active',
      'deactivating',
      'upgrading',
      'faulted'
    ])
    expect(new Set(PLUGIN_STATES).size).toBe(12)
  })

  it('包含三层运行时与四种信任等级', () => {
    expect(PLUGIN_TIERS).toEqual(['declarative', 'worker', 'sidecar'])
    expect(PLUGIN_TRUST_LEVELS).toEqual(['official', 'verified', 'community', 'local'])
  })

  it('正确识别权限与高危权限标记', () => {
    expect(PLUGIN_PERMISSIONS.length).toBe(14)
    for (const perm of PLUGIN_PERMISSIONS) {
      expect(isValidPluginPermission(perm)).toBe(true)
      expect(getPermissionMeta(perm).permission).toBe(perm)
    }
    expect(isValidPluginPermission('unknown:perm')).toBe(false)
    expect(isHighRiskPermission('testing:mcdk-dll')).toBe(true)
    expect(isHighRiskPermission('testing:mcdk-execute')).toBe(true)
    expect(isHighRiskPermission('sidecar:spawn')).toBe(true)
    expect(isHighRiskPermission('testing:packs')).toBe(false)
  })
})
