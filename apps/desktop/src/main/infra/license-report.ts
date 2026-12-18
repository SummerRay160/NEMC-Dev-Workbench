import { readFile } from 'node:fs/promises'
import type { LicenseEntry, LicenseReport } from '../../shared/dto/app'

/** Chromium 的许可随 Electron 发行，文件很大，不嵌入清单，只给出位置。 */
const CHROMIUM_ENTRY: LicenseEntry = {
  name: 'Chromium (随 Electron 分发)',
  version: '',
  license: 'BSD-3-Clause 等',
  text: 'Chromium 及其第三方组件的许可见应用安装目录中的 LICENSES.chromium.html。'
}

interface CollectedFile {
  entries: LicenseEntry[]
}

/**
 * 合并构建时生成的许可清单（scripts/license-collector.ts 输出）。
 * 开发模式下渲染进程不打包，对应清单可能不存在，此时 complete 为 false。
 */
export async function loadLicenseReport(files: readonly string[]): Promise<LicenseReport> {
  const byKey = new Map<string, LicenseEntry>()
  let complete = true
  for (const file of files) {
    try {
      const parsed = JSON.parse(await readFile(file, 'utf8')) as CollectedFile
      for (const entry of parsed.entries) byKey.set(`${entry.name}@${entry.version}`, entry)
    } catch {
      complete = false
    }
  }
  const entries = [...byKey.values()].sort((a, b) => a.name.localeCompare(b.name))
  return { entries: [...entries, CHROMIUM_ENTRY], complete }
}
