/** 开发包页顶部的更新提示：官方推荐正式版尚未完整安装且未在下载中时提示一键下载（docs/architecture/devpacks.md §6）。 */
import type { DevPackDownloadProgress, DevPacksOverview } from '../../../../shared/dto/devpacks'
import { isDownloadStageActive } from '../../stores/devpacks.store'

export type DevPackNotice =
  /** 官方推荐正式版尚未完整安装，可在工作台直接下载。 */
  { readonly kind: 'official'; readonly version: string }

function isWorkbenchDownloading(
  progress: DevPackDownloadProgress | null | undefined,
  version: string
): boolean {
  return Boolean(progress && progress.version === version && isDownloadStageActive(progress.stage))
}

function shouldShowOfficial(
  overview: DevPacksOverview,
  activeDownload?: DevPackDownloadProgress | null
): string | null {
  const { officialLatest, versions } = overview
  if (!officialLatest) return null
  if (versions.some((v) => v.version === officialLatest && v.status === 'ok')) return null
  if (isWorkbenchDownloading(activeDownload ?? overview.activeDownload, officialLatest)) return null
  return officialLatest
}

export function devpackNotices(
  overview: DevPacksOverview,
  activeDownload?: DevPackDownloadProgress | null
): DevPackNotice[] {
  const missingOfficial = shouldShowOfficial(overview, activeDownload)
  return missingOfficial ? [{ kind: 'official', version: missingOfficial }] : []
}
