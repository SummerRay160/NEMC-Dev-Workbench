/** 本机更新状态判定：扫描 MC Studio 下载缓存目录中正在下载的版本压缩包。 */
import { readdir } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { isVersionName } from './devpacks.version'

/** 官方工作站正在下载的版本：下载目录 gamecache\x64_mc 中以版本号命名的压缩包。 */
export async function downloadingVersions(downloadPath: string): Promise<string[]> {
  const names = await readdir(join(downloadPath, 'gamecache', 'x64_mc')).catch(() => [] as string[])
  return names
    .filter((name) => name.toLowerCase().endsWith('.zip'))
    .map((name) => basename(name, '.zip'))
    .filter(isVersionName)
}
