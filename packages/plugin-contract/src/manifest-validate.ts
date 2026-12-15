/** 插件清单零依赖运行时校验器：校验基础字段、路径安全性、激活事件、权限与资源声明。 */
import { isValidPluginPermission, PLUGIN_TIERS } from './lifecycle'
import type { PluginManifest } from './manifest'
import { validateContributes, type ManifestValidationIssue } from './manifest-contributes-validate'
import {
  isFiniteNumber,
  isNonEmptyString,
  isRecord,
  isSafeRelativePath,
  PLUGIN_ID_RE,
  SEMVER_RE,
  type UnknownRecord
} from './validate-helpers'

export type { ManifestValidationIssue } from './manifest-contributes-validate'

export type ManifestValidationResult =
  | { readonly ok: true; readonly value: PluginManifest }
  | { readonly ok: false; readonly issues: readonly ManifestValidationIssue[] }

const TIER_SET: ReadonlySet<string> = new Set(PLUGIN_TIERS)
const RASTER_ICON_RE = /\.(png|jpe?g|webp|ico)$/i
const EXACT_ACTIVATIONS = new Set(['onStartup', 'onProjectOpen', 'onBeforeTestLaunch'])
const PREFIX_ACTIVATIONS = ['onCommand:', 'onView:', 'onMcpTool:', 'onEditorDomain:'] as const

function isValidActivationEvent(value: unknown): boolean {
  if (typeof value !== 'string' || value.length === 0 || value === '*') return false
  if (EXACT_ACTIVATIONS.has(value)) return true
  return PREFIX_ACTIVATIONS.some(
    (prefix) => value.startsWith(prefix) && value.slice(prefix.length).trim().length > 0
  )
}

function validateCoreFields(raw: UnknownRecord, issues: ManifestValidationIssue[]): void {
  if (raw['schemaVersion'] !== 1) {
    issues.push({ path: 'schemaVersion', message: 'schemaVersion 必须为 1' })
  }
  const id = raw['id']
  if (typeof id !== 'string' || !PLUGIN_ID_RE.test(id)) {
    issues.push({ path: 'id', message: 'id 必须为 3-64 位 kebab-case 标识' })
  }
  const name = raw['name']
  if (!isNonEmptyString(name) || name.trim().length > 64) {
    issues.push({ path: 'name', message: 'name 必须为 1-64 字符的非空字符串' })
  }
  const version = raw['version']
  if (typeof version !== 'string' || !SEMVER_RE.test(version)) {
    issues.push({ path: 'version', message: 'version 必须为合法 SemVer 版本号' })
  }
  const tier = raw['tier']
  if (typeof tier !== 'string' || !TIER_SET.has(tier)) {
    issues.push({ path: 'tier', message: 'tier 必须为 declarative、worker 或 sidecar' })
  }
}

function validateEnginesAndMain(raw: UnknownRecord, issues: ManifestValidationIssue[]): void {
  const engines = raw['engines']
  if (!isRecord(engines) || !isNonEmptyString(engines['pluginApi'])) {
    issues.push({ path: 'engines.pluginApi', message: 'engines.pluginApi 不能为空' })
  }
  const tier = raw['tier']
  const main = raw['main']
  const requiresMain = tier === 'worker' || tier === 'sidecar'
  if (requiresMain && !isSafeRelativePath(main)) {
    issues.push({ path: 'main', message: 'worker 与 sidecar 插件必须提供安全相对路径 main' })
    return
  }
  if (main !== undefined && !isSafeRelativePath(main)) {
    issues.push({ path: 'main', message: 'main 必须为安全相对路径' })
  }
}

function validateIcon(raw: unknown, issues: ManifestValidationIssue[]): void {
  if (raw === undefined) return
  if (!isRecord(raw)) {
    issues.push({ path: 'icon', message: 'icon 必须为对象' })
    return
  }
  const path = raw['path']
  if (path !== undefined && (!isSafeRelativePath(path) || !RASTER_ICON_RE.test(path))) {
    issues.push({
      path: 'icon.path',
      message: 'icon.path 必须为包内相对光栅图片路径（png/jpg/webp/ico）'
    })
  }
  const preset = raw['gradientPreset']
  if (
    preset !== undefined &&
    (!isFiniteNumber(preset) || !Number.isInteger(preset) || preset < 0)
  ) {
    issues.push({ path: 'icon.gradientPreset', message: 'icon.gradientPreset 必须为非负整数' })
  }
}

function validateEventsAndPermissions(raw: UnknownRecord, issues: ManifestValidationIssue[]): void {
  const events = raw['activationEvents']
  if (!Array.isArray(events)) {
    issues.push({ path: 'activationEvents', message: 'activationEvents 必须为数组' })
  } else {
    events.forEach((evt, idx) => {
      if (!isValidActivationEvent(evt)) {
        issues.push({ path: `activationEvents[${idx}]`, message: '不支持或格式非法的激活事件' })
      }
    })
  }
  const perms = raw['permissions']
  if (!Array.isArray(perms)) {
    issues.push({ path: 'permissions', message: 'permissions 必须为数组' })
  } else {
    perms.forEach((perm, idx) => {
      if (!isValidPluginPermission(perm)) {
        issues.push({ path: `permissions[${idx}]`, message: `未知权限 ${String(perm)}` })
      }
    })
  }
}

function validateResources(raw: unknown, issues: ManifestValidationIssue[]): void {
  if (raw === undefined) return
  if (!isRecord(raw)) {
    issues.push({ path: 'resources', message: 'resources 必须为对象' })
    return
  }
  const mem = raw['memoryMb']
  if (mem === undefined) return
  if (!isFiniteNumber(mem) || !Number.isInteger(mem) || mem < 64 || mem > 256) {
    issues.push({ path: 'resources.memoryMb', message: 'resources.memoryMb 必须为 64..256 的整数' })
  }
}

export function validatePluginManifest(raw: unknown): ManifestValidationResult {
  if (!isRecord(raw)) {
    return { ok: false, issues: [{ path: '$', message: '清单根节点必须为 JSON 对象' }] }
  }
  const issues: ManifestValidationIssue[] = []
  validateCoreFields(raw, issues)
  validateEnginesAndMain(raw, issues)
  validateIcon(raw['icon'], issues)
  validateEventsAndPermissions(raw, issues)
  validateResources(raw['resources'], issues)
  validateContributes(raw['contributes'], issues)
  if (issues.length > 0) return { ok: false, issues }
  return { ok: true, value: raw as unknown as PluginManifest }
}
