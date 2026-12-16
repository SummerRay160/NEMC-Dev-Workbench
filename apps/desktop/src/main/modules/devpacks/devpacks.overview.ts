/** 组装开发包概览视图：汇总来源、缓存扫描、默认选中、运行占用与通道状态。 */
import type {
  DevPackDownloadProgress,
  DevPacksOverview,
  DevPackVersion
} from '../../../shared/dto/devpacks'
import type { ChannelsManager } from './devpacks.channels'
import type { RunningDevPackRef } from './devpacks.cleanup'
import { chooseDefault } from './devpacks.default'
import { listSources, scanVersions } from './devpacks.scan'
import type { DevPacksDeps } from './devpacks.types'

const isVersionInUse = (
  v: { readonly path: string; readonly version: string },
  running: readonly RunningDevPackRef[],
  same: (a: string, b: string) => boolean
): boolean =>
  running.some((r) => (r.path !== null ? same(r.path, v.path) : r.version === v.version))

export interface OverviewInput {
  readonly deps: DevPacksDeps
  readonly same: (a: string, b: string) => boolean
  readonly channels: ChannelsManager
  readonly activeDownload: () => DevPackDownloadProgress | null
}

export async function buildDevPacksOverview(input: OverviewInput): Promise<{
  readonly overview: DevPacksOverview
  readonly scanned: readonly DevPackVersion[]
}> {
  const { deps, same } = input
  const started = Date.now()
  const settings = await deps.settings.get()
  const downloadDirPath = settings.devpackDownloadDir ?? (await deps.defaultDownloadDir())
  const found = await deps.locate().catch(() => null)
  const sources = await listSources(found, downloadDirPath)
  const [versions, channels] = await Promise.all([
    scanVersions(sources, {
      platform: deps.platform,
      workerHost: deps.workerHost,
      scanStore: deps.scanStore
    }),
    input.channels.getCached()
  ])
  const officialLatest = channels?.tracks.stable.recommendedVersion ?? null
  const running = deps.runningDevpacks()
  const { defaultVersion, hint } = chooseDefault({ versions, officialLatest })
  const scanned: DevPackVersion[] = versions.map((v) => ({
    ...v,
    isDefault: defaultVersion !== null && same(v.path, defaultVersion.path),
    isLatest: officialLatest !== null && v.version === officialLatest,
    inUse: isVersionInUse(v, running, same)
  }))
  deps.logger.info(
    'devpacks',
    `扫描完成：${sources.length} 个来源，${versions.length} 个版本，${Date.now() - started}ms`
  )
  return {
    scanned,
    overview: {
      supported: true,
      sources,
      versions: scanned,
      defaultVersion,
      hint,
      launchArgs: settings.devpackLaunchArgs,
      officialLatest,
      downloadDir: { path: downloadDirPath, custom: settings.devpackDownloadDir !== null },
      channels,
      activeDownload: input.activeDownload()
    }
  }
}
