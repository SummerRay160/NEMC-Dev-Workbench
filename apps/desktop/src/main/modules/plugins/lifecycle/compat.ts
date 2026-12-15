/** 插件运行环境与语义化版本范围兼容性检查（pluginApi、系统平台、MCDK 与开发包）。 */
import { PLUGIN_CONTRACT_VERSION, type PluginManifest } from '@workbench/plugin-contract'

interface SemverParts {
  readonly major: number
  readonly minor: number
  readonly patch: number
}

function parseSemver(raw: string): SemverParts | null {
  const m = /^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?/.exec(raw.trim())
  if (!m) return null
  return {
    major: Number(m[1] ?? 0),
    minor: Number(m[2] ?? 0),
    patch: Number(m[3] ?? 0)
  }
}

function cmpSemver(a: SemverParts, b: SemverParts): number {
  if (a.major !== b.major) return Math.sign(a.major - b.major)
  if (a.minor !== b.minor) return Math.sign(a.minor - b.minor)
  return Math.sign(a.patch - b.patch)
}

function matchCaret(cur: SemverParts, base: SemverParts): boolean {
  if (cmpSemver(cur, base) < 0) return false
  if (base.major > 0) return cur.major === base.major
  if (base.minor > 0) return cur.major === 0 && cur.minor === base.minor
  return cur.major === 0 && cur.minor === 0 && cur.patch === base.patch
}

function matchTilde(cur: SemverParts, base: SemverParts): boolean {
  return cmpSemver(cur, base) >= 0 && cur.major === base.major && cur.minor === base.minor
}

function compareByOperator(diff: number, op: string): boolean {
  if (op === '>=') return diff >= 0
  if (op === '<=') return diff <= 0
  if (op === '>') return diff > 0
  if (op === '<') return diff < 0
  return diff === 0
}

function matchClause(cur: SemverParts, clause: string): boolean {
  const c = clause.trim()
  if (!c || c === '*') return true
  if (c.startsWith('^') || c.startsWith('~')) {
    const base = parseSemver(c.slice(1))
    if (!base) return false
    return c.startsWith('^') ? matchCaret(cur, base) : matchTilde(cur, base)
  }
  const opMatch = /^(>=|<=|>|<|=)?\s*(.+)$/.exec(c)
  const base = opMatch ? parseSemver(opMatch[2] ?? '') : null
  if (!opMatch || !base) return false
  return compareByOperator(cmpSemver(cur, base), opMatch[1] ?? '=')
}

export function satisfiesVersionRange(current: string, range: string): boolean {
  const cur = parseSemver(current)
  if (!cur) return false
  const orBranches = range
    .split('||')
    .map((s) => s.trim())
    .filter(Boolean)
  if (orBranches.length === 0) return true
  return orBranches.some((branch) => branch.split(/\s+/).every((part) => matchClause(cur, part)))
}

interface CompatCheckResult {
  readonly compatible: boolean
  readonly reason: string | null
}

function checkSidecarPlatforms(
  manifest: PluginManifest,
  platform: NodeJS.Platform
): CompatCheckResult | null {
  for (const s of manifest.contributes?.sidecar ?? []) {
    if (s.platforms && !s.platforms.includes(platform as 'win32')) {
      return {
        compatible: false,
        reason: `Sidecar 工具 ${s.id} 仅支持 ${s.platforms.join(', ')}`
      }
    }
  }
  return null
}

function checkOptionalEngine(
  label: string,
  required: string | undefined,
  actual: string | null | undefined
): CompatCheckResult | null {
  if (!required || !actual || satisfiesVersionRange(actual, required)) return null
  return { compatible: false, reason: `插件要求 ${label} ${required}，当前版本为 ${actual}` }
}

export function checkManifestCompatibility(
  manifest: PluginManifest,
  env: {
    readonly platform: NodeJS.Platform
    readonly mcdkVersion?: string | null
    readonly devpackVersion?: string | null
  }
): CompatCheckResult {
  if (!satisfiesVersionRange(PLUGIN_CONTRACT_VERSION, manifest.engines.pluginApi)) {
    return {
      compatible: false,
      reason: `插件要求 pluginApi ${manifest.engines.pluginApi}，当前契约版本为 ${PLUGIN_CONTRACT_VERSION}`
    }
  }
  return (
    checkSidecarPlatforms(manifest, env.platform) ??
    checkOptionalEngine('MCDK', manifest.engines.mcdk, env.mcdkVersion) ??
    checkOptionalEngine('开发包', manifest.engines.devpack, env.devpackVersion) ?? {
      compatible: true,
      reason: null
    }
  )
}
