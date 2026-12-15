/** GitHub Release 直连安装器：解析 owner/repo[@tag]、提取 SHA256 摘要并安全下载安装包。 */
import { z } from 'zod'
import { fail, isOk, ok, type Result } from '@workbench/shared'
import type { PluginNetPort } from '../plugins.ports'

const REPO_PART_RE = /^[A-Za-z0-9_.-]+$/
const TAG_RE = /^[A-Za-z0-9_.+-]{1,128}$/
const DIGEST_RE = /^sha256:([0-9a-f]{64})$/i
const HEX_SHA_RE = /\b([0-9a-f]{64})\b/i
export const MAX_PLUGIN_ARCHIVE_BYTES = 100 * 1024 * 1024

const releaseAssetSchema = z.object({
  name: z.string(),
  size: z.number(),
  digest: z.string().nullable().optional(),
  browser_download_url: z.string().url()
})

const releaseSchema = z.object({
  tag_name: z.string(),
  assets: z.array(releaseAssetSchema)
})

type ReleaseAsset = z.infer<typeof releaseAssetSchema>

interface ParsedGithubTarget {
  readonly owner: string
  readonly repo: string
  readonly tag: string | null
}

interface ResolvedReleasePackage {
  readonly repoFullName: string
  readonly tag: string
  readonly assetName: string
  readonly downloadUrl: string
  readonly sha256: string
  readonly size: number
}

function splitRepoAndTag(
  rawRepo: string,
  explicitTag?: string
): {
  readonly parts: readonly string[]
  readonly tag: string | null
} {
  let cleaned = rawRepo
    .trim()
    .replace(/^https?:\/\/github\.com\//i, '')
    .replace(/\.git$/i, '')
  let inlineTag: string | null = null
  const atIdx = cleaned.indexOf('@')
  if (atIdx > 0) {
    inlineTag = cleaned.slice(atIdx + 1).trim() || null
    cleaned = cleaned.slice(0, atIdx)
  }
  const parts = cleaned.split('/').filter(Boolean)
  const tag = explicitTag?.trim() || inlineTag || null
  return { parts, tag }
}

export function parseGithubRepoRef(
  rawRepo: string,
  explicitTag?: string
): Result<ParsedGithubTarget> {
  const { parts, tag } = splitRepoAndTag(rawRepo, explicitTag)
  const [owner, repo] = parts
  if (
    parts.length !== 2 ||
    !owner ||
    !repo ||
    !REPO_PART_RE.test(owner) ||
    !REPO_PART_RE.test(repo)
  ) {
    return fail('invalid', 'GitHub 仓库格式应为 owner/repo[@tag]', {
      code: 'plugin_github_invalid_repo'
    })
  }
  if (tag && !TAG_RE.test(tag)) {
    return fail('invalid', 'GitHub 标签格式不合法', { code: 'plugin_github_invalid_repo' })
  }
  return ok({ owner, repo, tag })
}

function pickPackageAsset(assets: readonly ReleaseAsset[]): ReleaseAsset | null {
  const nwplugin = assets.find((a) => a.name.toLowerCase().endsWith('.nwplugin'))
  if (nwplugin) return nwplugin
  return assets.find((a) => a.name.toLowerCase().endsWith('.zip')) ?? null
}

async function resolveAssetSha256(
  net: PluginNetPort,
  asset: ReleaseAsset,
  assets: readonly ReleaseAsset[]
): Promise<Result<string>> {
  const fromDigest = DIGEST_RE.exec(asset.digest ?? '')?.[1]
  if (fromDigest) return ok(fromDigest.toLowerCase())
  const sidecar =
    assets.find((a) => a.name === `${asset.name}.sha256`) ??
    assets.find((a) => a.name.toLowerCase().endsWith('.sha256'))
  if (!sidecar || !sidecar.browser_download_url.startsWith('https://')) {
    return fail('unknown', 'GitHub Release 缺少压缩包 SHA256 摘要', {
      code: 'plugin_release_digest_missing'
    })
  }
  try {
    const res = await net.fetchText(sidecar.browser_download_url, {
      maxBytes: 16 * 1024,
      timeoutMs: 10_000
    })
    if (res.status < 200 || res.status >= 300) {
      return fail('unknown', '无法读取 SHA256 摘要文件', { code: 'plugin_release_digest_missing' })
    }
    const matched = HEX_SHA_RE.exec(res.text)?.[1]
    if (!matched) {
      return fail('unknown', 'SHA256 摘要文件格式无法识别', {
        code: 'plugin_release_digest_missing'
      })
    }
    return ok(matched.toLowerCase())
  } catch {
    return fail('unknown', '读取 SHA256 摘要文件失败', { code: 'plugin_release_digest_missing' })
  }
}

function parseReleasePayload(text: string): Result<z.infer<typeof releaseSchema>> {
  try {
    const parsed = releaseSchema.safeParse(JSON.parse(text))
    if (parsed.success) return ok(parsed.data)
  } catch {
    // 忽略 JSON 解析异常并统一按发布页格式错误返回
  }
  return fail('unknown', 'GitHub Release 响应格式无效', { code: 'plugin_release_not_found' })
}

export async function resolveGithubReleasePackage(input: {
  readonly net: PluginNetPort
  readonly repo: string
  readonly tag?: string
}): Promise<Result<ResolvedReleasePackage>> {
  const target = parseGithubRepoRef(input.repo, input.tag)
  if (!isOk(target)) return target
  const { owner, repo, tag } = target.value
  const apiUrl = tag
    ? `https://api.github.com/repos/${owner}/${repo}/releases/tags/${encodeURIComponent(tag)}`
    : `https://api.github.com/repos/${owner}/${repo}/releases/latest`
  let rawText: string
  try {
    const res = await input.net.fetchText(apiUrl, { timeoutMs: 12_000 })
    if (res.status < 200 || res.status >= 300) {
      return fail('unknown', `找不到 GitHub Release（HTTP ${res.status}）`, {
        code: 'plugin_release_not_found'
      })
    }
    rawText = res.text
  } catch {
    return fail('unknown', '请求 GitHub Release 失败', { code: 'plugin_release_not_found' })
  }
  const parsed = parseReleasePayload(rawText)
  if (!isOk(parsed)) return parsed
  const asset = pickPackageAsset(parsed.value.assets)
  if (!asset || !asset.browser_download_url.startsWith('https://')) {
    return fail('unknown', 'Release 中没有 .nwplugin 或 .zip 安装包', {
      code: 'plugin_release_not_found'
    })
  }
  if (asset.size > MAX_PLUGIN_ARCHIVE_BYTES) {
    return fail('invalid', '插件压缩包超过 100 MB 上限', { code: 'plugin_archive_too_large' })
  }
  const sha = await resolveAssetSha256(input.net, asset, parsed.value.assets)
  if (!isOk(sha)) return sha
  return ok({
    repoFullName: `${owner}/${repo}`,
    tag: parsed.value.tag_name,
    assetName: asset.name,
    downloadUrl: asset.browser_download_url,
    sha256: sha.value,
    size: asset.size
  })
}

export async function downloadAndVerifyPackage(input: {
  readonly net: PluginNetPort
  readonly url: string
  readonly destFile: string
  readonly expectedSha256: string
  readonly onProgress?: (received: number, total: number) => void
}): Promise<Result<{ readonly size: number; readonly sha256: string }>> {
  try {
    const result = await input.net.downloadFile(input.url, input.destFile, {
      expectedSha256: input.expectedSha256.toLowerCase(),
      maxBytes: MAX_PLUGIN_ARCHIVE_BYTES,
      onProgress: input.onProgress,
      timeoutMs: 60_000
    })
    if (result.sha256.toLowerCase() !== input.expectedSha256.toLowerCase()) {
      return fail('invalid', '下载的插件压缩包 SHA256 校验不符', { code: 'digest_mismatch' })
    }
    return ok({ size: result.size, sha256: result.sha256.toLowerCase() })
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    if (reason.toLowerCase().includes('sha256') || reason.toLowerCase().includes('digest')) {
      return fail('invalid', '下载的插件压缩包校验不符', { code: 'digest_mismatch' })
    }
    return fail('unknown', `下载插件失败：${reason}`, {
      code: 'download_failed',
      params: { reason }
    })
  }
}
