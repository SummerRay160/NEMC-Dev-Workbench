/** 项目 UI 资产扫描、符号链接安全路径校验、新建 JSON UI 模板与通用工程文件。 */
import { access, lstat, mkdir, readdir, readFile, realpath } from 'node:fs/promises'
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from 'node:path'
import { parseJsonc } from '@etrnex-studio/jsonui-engine'
import { fail, ok, type Result } from '@workbench/shared'
import { collectTree, PACKAGE_LIMITS } from '@workbench/workspace-core'
import { writeAtomically } from '../../../infra/json-store'
import type {
  EditorSubmode,
  ProjectAssetCategory,
  ProjectAssetEntry,
  ProjectAssetPackKind,
  ProjectAssetSemanticKind,
  ProjectUiAsset,
  StudioEditorKind
} from '../../../../shared/dto/studio-editor'
import type { ProjectEditorTarget } from '../studio-editor.ports'

const IGNORED_FILES = new Set(['_ui_defs.json', '_global_variables.json'])
const TEXTURE_EXTS = new Set(['.png', '.tga', '.jpg', '.jpeg'])
const FONT_EXTS = new Set(['.ttf', '.otf'])
const SCRIPT_EXTS = new Set(['.py', '.js', '.ts'])

const BLOCKED_EXTERNAL_EXTS = new Set([
  '.exe',
  '.bat',
  '.cmd',
  '.ps1',
  '.vbs',
  '.js',
  '.mjs',
  '.cjs',
  '.lnk',
  '.scr',
  '.msi',
  '.com',
  '.pif',
  '.hta'
])

function normalizeForCompare(target: string): string {
  const abs = resolve(target)
  return process.platform === 'win32' ? abs.toLowerCase() : abs
}

function isInsideDir(dir: string, file: string, allowSame = false): boolean {
  const rel = relative(normalizeForCompare(dir), normalizeForCompare(file))
  if (rel === '') return allowSame
  return !rel.startsWith('..') && !isAbsolute(rel)
}

/** 解析符号链接/目录联接后校验目标路径是否仍位于根目录内。 */
export async function isRealPathInsideDir(
  dir: string,
  file: string,
  allowSame = false
): Promise<boolean> {
  try {
    const [realDir, realFile] = await Promise.all([realpath(dir), realpath(file)])
    return isInsideDir(realDir, realFile, allowSame)
  } catch {
    // 路径不存在或无法解析真实路径时默认拒绝
    return false
  }
}

async function findExistingAncestor(dirPath: string): Promise<string | null> {
  let cur = resolve(dirPath)
  while (true) {
    try {
      await lstat(cur)
      return cur
    } catch {
      const parent = dirname(cur)
      if (parent === cur) return null
      cur = parent
    }
  }
}

/** 校验目标路径及其最深已存在祖先目录是否发生符号链接/联接越界。 */
export async function hasSymlinkEscape(projDir: string, targetPath: string): Promise<boolean> {
  const existingAncestor = await findExistingAncestor(dirname(targetPath))
  if (!existingAncestor || !(await isRealPathInsideDir(projDir, existingAncestor, true))) {
    return true
  }
  try {
    const [realProj, realAncestor] = await Promise.all([
      realpath(projDir),
      realpath(existingAncestor)
    ])
    const resolvedViaReal = resolve(realAncestor, relative(existingAncestor, targetPath))
    if (!isInsideDir(realProj, resolvedViaReal)) return true
  } catch {
    return true
  }
  try {
    await lstat(targetPath)
    return !(await isRealPathInsideDir(projDir, targetPath, false))
  } catch {
    return false
  }
}

export function isBlockedExternalFile(filePath: string): boolean {
  return BLOCKED_EXTERNAL_EXTS.has(extname(resolve(filePath)).toLowerCase())
}

async function fileExists(filePath: string): Promise<boolean> {
  try {
    await access(filePath)
    return true
  } catch {
    // 不存在或无权限均视为未命中
    return false
  }
}

async function walkUiJson(uiDir: string, out: string[]): Promise<void> {
  let entries
  try {
    entries = await readdir(uiDir, { withFileTypes: true })
  } catch {
    // 目录缺失或无权限时跳过
    return
  }
  for (const entry of entries) {
    const full = join(uiDir, entry.name)
    if (entry.isDirectory()) await walkUiJson(full, out)
    else if (entry.isFile() && entry.name.endsWith('.json') && !IGNORED_FILES.has(entry.name)) {
      out.push(full)
    }
  }
}

export interface PackAssetClassification {
  readonly packKind: ProjectAssetPackKind
  readonly packRoot: string
  readonly packName: string
  readonly category: ProjectAssetCategory
  readonly assetKind: ProjectAssetSemanticKind
  readonly openableInStudio: boolean
  readonly editorKind: StudioEditorKind | null
  readonly editorSubmode?: EditorSubmode
}

function resolvePackContext(project: ProjectEditorTarget, filePath: string) {
  const matched = project.packs.find((p) => isInsideDir(p.path, filePath))
  if (!matched)
    return { packKind: 'project' as const, packRoot: project.dir, packName: project.name }
  const packKind: ProjectAssetPackKind =
    matched.kind === 'behavior' || matched.kind === 'resource' ? matched.kind : 'project'
  return { packKind, packRoot: matched.path, packName: matched.name }
}

function isTextureMetaPath(relInPack: string, base: string, ext: string): boolean {
  if (relInPack.endsWith('.png.mcmeta') || relInPack.endsWith('.texture_set.json')) return true
  if (base === 'flipbook_textures.json') return true
  return relInPack.startsWith('textures/') && relInPack.includes('/ui/') && ext === '.json'
}

const hasPackSegment = (rel: string, seg: string, ext: string): boolean =>
  rel.startsWith(`${seg}/`) || rel.includes(`/${seg}/`) || rel.endsWith(ext)

function classifyJsonSemanticKind(
  relInPack: string,
  base: string,
  packKind: ProjectAssetPackKind
): ProjectAssetSemanticKind {
  if (packKind !== 'behavior' && relInPack.startsWith('ui/') && !IGNORED_FILES.has(base))
    return 'ui'
  if (isTextureMetaPath(relInPack, base, '.json')) return 'texture_meta'
  if (hasPackSegment(relInPack, 'models', '.geo.json')) return 'model'
  if (hasPackSegment(relInPack, 'animations', '.animation.json')) return 'animation'
  if (hasPackSegment(relInPack, 'animation_controllers', '.animation_controllers.json')) {
    return 'animation_controller'
  }
  const isEntity =
    relInPack.startsWith('entity/') ||
    relInPack.startsWith('entities/') ||
    relInPack.endsWith('.entity.json')
  if (isEntity) return 'entity'
  return relInPack.startsWith('attachables/') ? 'attachable' : 'json'
}

function classifySemanticKind(
  relInPack: string,
  packKind: ProjectAssetPackKind
): ProjectAssetSemanticKind {
  const ext = extname(relInPack)
  const base = basename(relInPack)
  if (ext === '.bbmodel') return 'bbmodel'
  if (TEXTURE_EXTS.has(ext)) return 'texture'
  if (relInPack.endsWith('.png.mcmeta')) return 'texture_meta'
  if (ext === '.json') return classifyJsonSemanticKind(relInPack, base, packKind)
  if (FONT_EXTS.has(ext) || relInPack.includes('/font/') || relInPack.startsWith('font/')) {
    return 'font'
  }
  return SCRIPT_EXTS.has(ext) ? 'script' : 'other'
}

function toLegacyCategory(
  ext: string,
  relInPack: string,
  assetKind: ProjectAssetSemanticKind
): ProjectAssetCategory {
  if (assetKind === 'ui') return 'ui'
  if (assetKind === 'texture') return 'texture'
  if (assetKind === 'font') return 'font'
  if (assetKind === 'script') return 'script'
  if (ext === '.json' || relInPack.endsWith('.bbmodel')) return 'json'
  return 'other'
}

const EDITOR_TARGETS: Readonly<
  Partial<
    Record<
      ProjectAssetSemanticKind,
      { readonly editorKind: StudioEditorKind; readonly editorSubmode?: EditorSubmode }
    >
  >
> = {
  ui: { editorKind: 'jsonui' },
  texture: { editorKind: 'model_anim', editorSubmode: 'texture_inspector' },
  texture_meta: { editorKind: 'model_anim', editorSubmode: 'texture_inspector' },
  animation: { editorKind: 'model_anim', editorSubmode: 'animation' },
  animation_controller: { editorKind: 'model_anim', editorSubmode: 'animation' },
  model: { editorKind: 'model_anim', editorSubmode: 'model' },
  entity: { editorKind: 'model_anim', editorSubmode: 'model' },
  attachable: { editorKind: 'model_anim', editorSubmode: 'model' },
  bbmodel: { editorKind: 'model_anim', editorSubmode: 'model' }
}

function resolveEditorTarget(assetKind: ProjectAssetSemanticKind) {
  const hit = EDITOR_TARGETS[assetKind]
  return hit ? { openableInStudio: true, ...hit } : { openableInStudio: false, editorKind: null }
}

/** 依据所属包上下文、目录前缀与文件特征判定统一包对象语义与工作台打开路由。 */
export function classifyPackAsset(
  project: ProjectEditorTarget,
  filePath: string
): PackAssetClassification {
  const { packKind, packRoot, packName } = resolvePackContext(project, filePath)
  const relInPack = relative(packRoot, filePath).replaceAll('\\', '/').toLowerCase()
  const assetKind = classifySemanticKind(relInPack, packKind)
  const category = toLegacyCategory(extname(relInPack), relInPack, assetKind)
  return { packKind, packRoot, packName, category, assetKind, ...resolveEditorTarget(assetKind) }
}

/** 复用 workspace-core 打包收集规则列出项目内的全部工程文件（自动跳过 .git/.mcwb 等）。 */
export async function scanProjectFiles(project: ProjectEditorTarget): Promise<ProjectAssetEntry[]> {
  try {
    const entries = await collectTree(project.dir, '', {
      maxEntries: PACKAGE_LIMITS.maxEntries,
      maxBytes: PACKAGE_LIMITS.maxBytes
    })
    return entries
      .filter((e) => !e.path.endsWith('/'))
      .map((e) => {
        const dir = dirname(e.path)
        const cls = classifyPackAsset(project, e.source)
        return {
          filePath: e.source,
          relativePath: e.path,
          dir: dir === '.' ? '' : dir,
          name: basename(e.path),
          category: cls.category,
          packKind: cls.packKind,
          packRoot: cls.packRoot,
          packName: cls.packName,
          assetKind: cls.assetKind,
          openableInStudio: cls.openableInStudio
        }
      })
  } catch {
    // 扫描工程目录失败时回退为空列表
    return []
  }
}

/** 列出项目中所有资源包下的 JSON UI 文件，供编辑器启动页选择。 */
export async function scanProjectUiAssets(project: ProjectEditorTarget): Promise<ProjectUiAsset[]> {
  const roots = project.packs
    .filter((p) => p.kind === 'resource')
    .map((p) => ({ root: p.path, name: p.name }))
  if (!roots.length) roots.push({ root: project.dir, name: project.name })
  const assets: ProjectUiAsset[] = []
  for (const { root, name } of roots) {
    const uiDir = join(root, 'ui')
    const files: string[] = []
    await walkUiJson(uiDir, files)
    for (const filePath of files.sort()) {
      assets.push({
        filePath,
        relativePath: relative(project.dir, filePath).replaceAll('\\', '/'),
        packRoot: root,
        packName: name,
        name: basename(filePath)
      })
    }
  }
  return assets
}

export function defaultResourcePackRoot(project: ProjectEditorTarget): string {
  return project.packs.find((p) => p.kind === 'resource')?.path ?? project.dir
}

export const resolvePackRootForFile = (project: ProjectEditorTarget, filePath: string): string =>
  resolvePackContext(project, filePath).packRoot

export type UiStarterTemplate = 'panel' | 'base_screen' | 'dialog'

function makeTitleLabel(
  ns: string,
  opts: { readonly color: number[]; readonly offsetY: number; readonly layer?: number }
) {
  return {
    type: 'label',
    text: ns,
    localize: false,
    color: opts.color,
    anchor_from: 'top_middle',
    anchor_to: 'top_middle',
    offset: [0, opts.offsetY],
    ...(opts.layer ? { layer: opts.layer } : {})
  }
}

function resolveJsonUiStarter(ns: string, template: UiStarterTemplate): Record<string, unknown> {
  if (template === 'base_screen') {
    return {
      namespace: ns,
      'main@common.base_screen': { type: 'screen', $screen_content: `${ns}.root_panel` },
      root_panel: {
        type: 'panel',
        size: ['100%', '100%'],
        controls: [{ title: makeTitleLabel(ns, { color: [1, 1, 1], offsetY: 12 }) }]
      }
    }
  }
  const controls: Record<string, unknown>[] =
    template === 'dialog'
      ? [
          {
            background: {
              type: 'image',
              texture: 'textures/ui/dialog_background_opaque',
              size: ['100%', '100%'],
              layer: 1
            }
          },
          { title: makeTitleLabel(ns, { color: [0.25, 0.25, 0.25], offsetY: 10, layer: 2 }) }
        ]
      : [{ title: makeTitleLabel(ns, { color: [1, 1, 1], offsetY: 10 }) }]
  return {
    namespace: ns,
    main: { type: 'panel', size: [220, 140], anchor_from: 'center', anchor_to: 'center', controls }
  }
}

/** 在指定资源包 ui/ 下创建起步 JSON UI 并登记到 _ui_defs.json。 */
export async function createStarterUiFile(options: {
  readonly packRoot: string
  readonly fileName: string
  readonly namespace: string
  readonly template?: UiStarterTemplate
  readonly markSelfWrite?: (filePath: string) => void
}): Promise<Result<string>> {
  const cleanName = options.fileName.replace(/\.json$/i, '').replace(/[^\w-]/g, '_') || 'untitled'
  const ns = options.namespace.trim().replace(/[^\w-]/g, '_') || cleanName
  const uiDir = join(options.packRoot, 'ui')
  await mkdir(uiDir, { recursive: true })
  const target = join(uiDir, `${cleanName}.json`)
  if (await fileExists(target)) {
    return fail('invalid', `目标 UI 文件已存在：${cleanName}.json`, {
      code: 'editor_file_unreadable'
    })
  }
  const starter = resolveJsonUiStarter(ns, options.template ?? 'panel')
  options.markSelfWrite?.(target)
  await writeAtomically(target, `${JSON.stringify(starter, null, 2)}\n`)
  await registerUiDef(uiDir, `ui/${cleanName}.json`, options.markSelfWrite)
  return ok(target)
}

/** 在当前项目内创建通用配置（JSON）或脚本（Python）模板文件。 */
export async function createStarterProjectFile(options: {
  readonly project: ProjectEditorTarget
  readonly kind: 'json_config' | 'python_script'
  readonly fileName: string
  readonly markSelfWrite?: (filePath: string) => void
}): Promise<Result<{ readonly filePath: string; readonly relativePath: string }>> {
  const isScript = options.kind === 'python_script'
  const cleanName =
    options.fileName.replace(/\.(json|py)$/i, '').replace(/[^\w-]/g, '_') || 'untitled'
  const basePack = isScript
    ? (options.project.packs.find((p) => p.kind === 'behavior')?.path ?? options.project.dir)
    : defaultResourcePackRoot(options.project)
  const targetDir = isScript ? join(basePack, 'scripts') : basePack
  await mkdir(targetDir, { recursive: true })
  const filePath = join(targetDir, isScript ? `${cleanName}.py` : `${cleanName}.json`)
  if (await fileExists(filePath)) {
    return fail('invalid', `目标文件已存在：${basename(filePath)}`, {
      code: 'editor_file_unreadable'
    })
  }
  const content = isScript
    ? `# -*- coding: utf-8 -*-\n"""${cleanName} module."""\n`
    : '{\n  "format_version": "1.20.0"\n}\n'
  options.markSelfWrite?.(filePath)
  await writeAtomically(filePath, content)
  return ok({
    filePath,
    relativePath: relative(options.project.dir, filePath).replaceAll('\\', '/')
  })
}

async function registerUiDef(
  uiDir: string,
  entry: string,
  markSelfWrite?: (filePath: string) => void
): Promise<void> {
  const defsFile = join(uiDir, '_ui_defs.json')
  let defs: string[] = []
  if (await fileExists(defsFile)) {
    try {
      const parsed = parseJsonc(await readFile(defsFile, 'utf8')) as { ui_defs?: unknown }
      if (Array.isArray(parsed?.ui_defs)) {
        defs = parsed.ui_defs.filter((v): v is string => typeof v === 'string')
      }
    } catch {
      // 已有 _ui_defs.json 语法损坏时不覆盖，避免破坏用户文件
      return
    }
  }
  if (!defs.includes(entry)) {
    defs.push(entry)
    markSelfWrite?.(defsFile)
    await writeAtomically(defsFile, `${JSON.stringify({ ui_defs: defs }, null, 2)}\n`)
  }
}
