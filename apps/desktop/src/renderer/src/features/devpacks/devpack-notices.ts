/** 开发包页顶部的更新提示：由扫描结果算出，按需要处理的程度排列（docs/architecture/devpacks.md §6）。 */
import type {
  DevPackDownloadProgress,
  DevPacksOverview,
  DevPackVersion
} from '../../../../shared/dto/devpacks'
import { isDownloadStageActive } from '../../stores/devpacks.store'

export type DevPackNotice =
  /** 官方推荐正式版尚未安装，可在工作台直接下载。 */
  | { readonly kind: 'official'; readonly version: string }
  /** MC Studio 开始了这个版本的更新但还没有完成。 */
  | { readonly kind: 'updating'; readonly version: string }
  /** MC Studio 正在下载这个版本。 */
  | { readonly kind: 'downloading'; readonly version: string }
  /** 已下载比手动设定的默认版本更新的完整版本。 */
  | { readonly kind: 'newer'; readonly version: string; readonly target: DevPackVersion }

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
  const { officialLatest, versions, downloading } = overview
  if (!officialLatest) return null
  if (versions.some((v) => v.version === officialLatest)) return null
  if (downloading.includes(officialLatest)) return null
  if (isWorkbenchDownloading(activeDownload ?? overview.activeDownload, officialLatest)) return null
  return officialLatest
}

export function devpackNotices(
  overview: DevPacksOverview,
  activeDownload?: DevPackDownloadProgress | null
): DevPackNotice[] {
  const { versions, downloading, hint, defaultVersion } = overview
  const notices: DevPackNotice[] = []
  const missingOfficial = shouldShowOfficial(overview, activeDownload)
  if (missingOfficial) notices.push({ kind: 'official', version: missingOfficial })
  for (const v of versions) if (v.updating) notices.push({ kind: 'updating', version: v.version })
  for (const version of downloading) notices.push({ kind: 'downloading', version })
  const newest = versions.find((v) => v.status === 'ok')
  if (hint === 'update' && newest && defaultVersion?.explicit) {
    notices.push({ kind: 'newer', version: newest.version, target: newest })
  }
  return notices
}
