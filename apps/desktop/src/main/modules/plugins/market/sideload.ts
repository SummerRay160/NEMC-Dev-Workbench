/** 本地插件侧载检查：解压 .nwplugin/.zip 压缩包或直接校验开发目录内的 plugin.json。 */
import { mkdir, readdir, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { validatePluginManifest, type PluginManifest } from '@workbench/plugin-contract'
import { fail, isOk, ok, type Result } from '@workbench/shared'
import { isDirectory, pathExists } from '../../../infra/fs-probe'
import { removeTemp } from '../../../infra/fs-tree'
import { extractZip, zipBudget } from '../../../infra/zip-archive'
import { sha256File } from '../storage'
import { MAX_PLUGIN_ARCHIVE_BYTES } from './github-direct'

interface ExtractedPluginStage {
  readonly stagingDir: string
  readonly contentDir: string
  readonly manifest: PluginManifest
  readonly sha256: string
}

export async function readManifestFromDir(dir: string): Promise<Result<PluginManifest>> {
  const manifestPath = join(dir, 'plugin.json')
  const rawText = await readFile(manifestPath, 'utf8').catch(() => null)
  if (!rawText) {
    return fail('invalid', '插件目录缺少有效的 plugin.json', { code: 'plugin_manifest_invalid' })
  }
  let parsedJson: unknown
  try {
    parsedJson = JSON.parse(rawText)
  } catch {
    return fail('invalid', 'plugin.json 不是有效的 JSON 文件', { code: 'plugin_manifest_invalid' })
  }
  const checked = validatePluginManifest(parsedJson)
  if (!checked.ok) {
    const detail = checked.issues.map((i) => `${i.path}: ${i.message}`).join('；')
    return fail('invalid', `插件清单校验失败：${detail}`, { code: 'plugin_manifest_invalid' })
  }
  return ok(checked.value)
}

async function resolveExtractedRoot(extractDir: string): Promise<string> {
  if (await pathExists(join(extractDir, 'plugin.json'))) return extractDir
  const entries = await readdir(extractDir, { withFileTypes: true }).catch(() => [])
  const dirs = entries.filter((e) => e.isDirectory() && !e.name.startsWith('.'))
  if (dirs.length === 1 && entries.length === 1) {
    const nested = join(extractDir, dirs[0]?.name ?? '')
    if (await pathExists(join(nested, 'plugin.json'))) return nested
  }
  return extractDir
}

export async function extractPluginArchiveToStage(
  archivePath: string,
  stagingDir: string
): Promise<Result<ExtractedPluginStage>> {
  const info = await stat(archivePath).catch(() => null)
  if (!info || !info.isFile()) {
    return fail('invalid', '找不到插件压缩包', { code: 'zip_missing' })
  }
  if (info.size > MAX_PLUGIN_ARCHIVE_BYTES) {
    return fail('invalid', '插件压缩包超过 100 MB 上限', { code: 'plugin_archive_too_large' })
  }
  const sha256 = await sha256File(archivePath)
  await mkdir(stagingDir, { recursive: true })
  const extracted = await extractZip(archivePath, stagingDir, zipBudget())
  if (!isOk(extracted)) {
    await removeTemp(stagingDir)
    return extracted
  }
  const contentDir = await resolveExtractedRoot(stagingDir)
  const manifest = await readManifestFromDir(contentDir)
  if (!isOk(manifest)) {
    await removeTemp(stagingDir)
    return manifest
  }
  return ok({ stagingDir, contentDir, manifest: manifest.value, sha256 })
}

export async function inspectDevPluginDir(dirPath: string): Promise<Result<PluginManifest>> {
  if (!(await isDirectory(dirPath))) {
    return fail('invalid', '所选插件开发目录不存在', { code: 'plugin_unsafe_path' })
  }
  return readManifestFromDir(dirPath)
}
