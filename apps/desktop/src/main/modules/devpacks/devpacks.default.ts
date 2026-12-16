/** 默认版本与侧栏提示的计算规则（docs/architecture/devpacks.md §4）。 */
import type { DevPackHint, DevPacksOverview } from '../../../shared/dto/devpacks'
import type { ScannedVersion } from './devpacks.scan'
import { newestFirst } from './devpacks.version'

interface DefaultInput {
  /** 扫描到的版本列表。 */
  readonly versions: readonly ScannedVersion[]
  /** 官方推荐正式版本号；未知时为 null。 */
  readonly officialLatest: string | null
}

/** 选出最新的完整版本；同版本优先工作台下载目录。 */
function pickNewestOk(versions: readonly ScannedVersion[]): ScannedVersion | null {
  let best: ScannedVersion | null = null
  for (const v of versions) {
    if (v.status !== 'ok') continue
    if (!best) {
      best = v
      continue
    }
    const cmp = newestFirst(v.version, best.version)
    if (cmp < 0 || (cmp === 0 && v.source === 'workbench' && best.source !== 'workbench')) {
      best = v
    }
  }
  return best
}

/** 自动选择最新的完整版本（同版本优先工作台下载目录），并计算侧栏提示。 */
export function chooseDefault({
  versions,
  officialLatest
}: DefaultInput): Pick<DevPacksOverview, 'defaultVersion' | 'hint'> {
  const newest = pickNewestOk(versions)
  return {
    defaultVersion: newest ? { version: newest.version, path: newest.path } : null,
    hint: hintFor({ versions, newest, officialLatest })
  }
}

/** none 未安装；attention 无可用完整版本；update 官方推荐正式版本尚未在本机完整安装。 */
function hintFor(input: {
  readonly versions: readonly ScannedVersion[]
  readonly newest: ScannedVersion | null
  readonly officialLatest: string | null
}): DevPackHint | null {
  if (input.versions.length === 0) return 'none'
  if (!input.newest) return 'attention'
  if (
    input.officialLatest !== null &&
    !input.versions.some((v) => v.status === 'ok' && v.version === input.officialLatest)
  ) {
    return 'update'
  }
  return null
}
