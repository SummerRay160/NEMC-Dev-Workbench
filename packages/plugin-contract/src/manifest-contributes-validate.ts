/** 插件清单 contributes 字段各子段校验器，供 manifest-validate 调用。 */
import { validateDeclarativeNode } from './ui-schema-validate'
import {
  isFiniteNumber,
  isNonEmptyString,
  isRecord,
  isSafeRelativePath,
  SHA256_HEX_RE,
  type UnknownRecord
} from './validate-helpers'

export interface ManifestValidationIssue {
  readonly path: string
  readonly message: string
}

const VIEW_SLOTS = new Set([
  'plugins-hub',
  'project-tab',
  'tool-window',
  'editor-dock',
  'editor-domain',
  'sidebar-page'
])
const VIEW_RENDERERS = new Set(['declarative', 'iframe'])
const DOCK_SLOTS = new Set(['leftTop', 'leftBottom', 'bottom', 'right'])
const PACK_KINDS = new Set(['behavior', 'resource'])
const PACK_IMPACTS = new Set(['none', 'ephemeral', 'mutating'])
const MCDK_MODES = new Set(['config', 'env'])
const MCDK_ARCHES = new Set(['x64', 'x86', 'arm64'])
const MCP_RISKS = new Set(['read', 'local', 'write'])
const EDITOR_DOMAINS = new Set(['jsonui', 'model_anim', '*'])
const WINDOW_STYLE_KEYS = new Set([
  'alwaysOnTop',
  'hideTitleBar',
  'hideTaskbarIcon',
  'titleBarColor',
  'opacity',
  'size',
  'position',
  'corner'
])
const CORNERS = new Set(['topLeft', 'topRight', 'bottomLeft', 'bottomRight'])

function pushIssue(issues: ManifestValidationIssue[], path: string, message: string): void {
  issues.push({ path, message })
}

function validateCommands(raw: unknown, issues: ManifestValidationIssue[]): void {
  if (raw === undefined) return
  if (!Array.isArray(raw)) {
    pushIssue(issues, 'contributes.commands', 'commands 必须为数组')
    return
  }
  raw.forEach((cmd, idx) => {
    const p = `contributes.commands[${idx}]`
    if (!isRecord(cmd) || !isNonEmptyString(cmd['id']) || !isNonEmptyString(cmd['title'])) {
      pushIssue(issues, p, '命令必须包含非空 id 与 title')
    }
  })
}

function validateViewSchema(
  view: UnknownRecord,
  path: string,
  issues: ManifestValidationIssue[]
): void {
  if (view['order'] !== undefined && !isFiniteNumber(view['order'])) {
    pushIssue(issues, `${path}.order`, '视图排序权重必须为有限数字')
  }
  if (view['icon'] !== undefined && !isSafeRelativePath(view['icon'])) {
    pushIssue(issues, `${path}.icon`, '视图图标路径必须为安全相对路径')
  }
  if (view['renderer'] === 'iframe' && !isSafeRelativePath(view['entry'])) {
    pushIssue(issues, `${path}.entry`, 'iframe 视图必须提供安全相对路径 entry')
  }
  if (view['schemaPath'] !== undefined && !isSafeRelativePath(view['schemaPath'])) {
    pushIssue(issues, `${path}.schemaPath`, 'schemaPath 必须为安全相对路径')
  }
  if (view['schema'] !== undefined) {
    const checked = validateDeclarativeNode(view['schema'])
    if (!checked.ok) {
      pushIssue(issues, `${path}.schema`, checked.errors[0] ?? '声明式视图 Schema 非法')
    }
  }
}

function validateViewEntry(view: unknown, p: string, issues: ManifestValidationIssue[]): void {
  if (!isRecord(view) || !isNonEmptyString(view['id']) || !isNonEmptyString(view['title'])) {
    pushIssue(issues, p, '视图必须包含非空 id 与 title')
    return
  }
  if (typeof view['slot'] !== 'string' || !VIEW_SLOTS.has(view['slot'])) {
    pushIssue(issues, `${p}.slot`, '视图槽位取值非法')
  }
  if (typeof view['renderer'] !== 'string' || !VIEW_RENDERERS.has(view['renderer'])) {
    pushIssue(issues, `${p}.renderer`, '视图渲染器取值非法')
  }
  const dockSlot = view['dockSlot']
  if (dockSlot !== undefined && (typeof dockSlot !== 'string' || !DOCK_SLOTS.has(dockSlot))) {
    pushIssue(issues, `${p}.dockSlot`, '停靠槽位取值非法')
  }
  validateViewSchema(view, p, issues)
}

function validateViews(raw: unknown, issues: ManifestValidationIssue[]): void {
  if (raw === undefined) return
  if (!Array.isArray(raw)) {
    pushIssue(issues, 'contributes.views', 'views 必须为数组')
    return
  }
  raw.forEach((view, idx) => validateViewEntry(view, `contributes.views[${idx}]`, issues))
}

function validatePacks(raw: unknown, issues: ManifestValidationIssue[]): void {
  if (raw === undefined) return
  if (!Array.isArray(raw)) {
    pushIssue(issues, 'contributes.packs', 'packs 必须为数组')
    return
  }
  raw.forEach((pack, idx) => {
    const p = `contributes.packs[${idx}]`
    if (!isRecord(pack) || !isNonEmptyString(pack['id'])) {
      pushIssue(issues, p, '辅助包必须包含非空 id')
      return
    }
    if (typeof pack['kind'] !== 'string' || !PACK_KINDS.has(pack['kind'])) {
      pushIssue(issues, `${p}.kind`, '辅助包类型必须为 behavior 或 resource')
    }
    if (!isSafeRelativePath(pack['path'])) {
      pushIssue(issues, `${p}.path`, '辅助包路径必须为安全相对路径')
    }
    if (
      typeof pack['worldStateImpact'] !== 'string' ||
      !PACK_IMPACTS.has(pack['worldStateImpact'])
    ) {
      pushIssue(issues, `${p}.worldStateImpact`, 'worldStateImpact 取值非法')
    }
  })
}

function validateWindowStyle(raw: unknown, issues: ManifestValidationIssue[]): void {
  if (raw === undefined) return
  if (!isRecord(raw)) {
    pushIssue(issues, 'contributes.mcdk.windowStyle', 'windowStyle 必须为对象')
    return
  }
  for (const key of Object.keys(raw)) {
    if (!WINDOW_STYLE_KEYS.has(key)) {
      pushIssue(issues, `contributes.mcdk.windowStyle.${key}`, `不允许的窗口样式字段 ${key}`)
    }
  }
  const corner = raw['corner']
  if (
    corner !== undefined &&
    corner !== null &&
    (typeof corner !== 'string' || !CORNERS.has(corner))
  ) {
    pushIssue(issues, 'contributes.mcdk.windowStyle.corner', 'corner 取值非法')
  }
}

function validateMcdkVariants(raw: unknown, issues: ManifestValidationIssue[]): void {
  if (raw === undefined) return
  if (!Array.isArray(raw)) {
    pushIssue(issues, 'contributes.mcdk.variants', 'variants 必须为数组')
    return
  }
  raw.forEach((v, idx) => {
    const p = `contributes.mcdk.variants[${idx}]`
    if (!isRecord(v) || typeof v['arch'] !== 'string' || !MCDK_ARCHES.has(v['arch'])) {
      pushIssue(issues, `${p}.arch`, '架构必须为 x64、x86 或 arm64')
    }
    if (!isRecord(v) || !isSafeRelativePath(v['dllPath'])) {
      pushIssue(issues, `${p}.dllPath`, 'dllPath 必须为安全相对路径')
    }
    if (isRecord(v) && v['sha256'] !== undefined && !SHA256_HEX_RE.test(String(v['sha256']))) {
      pushIssue(issues, `${p}.sha256`, 'sha256 格式非法')
    }
  })
}

function validateOptionsTxt(raw: unknown, issues: ManifestValidationIssue[]): void {
  if (raw === undefined) return
  if (!isRecord(raw)) {
    pushIssue(issues, 'contributes.mcdk.optionsTxt', 'optionsTxt 必须为键值对象')
    return
  }
  for (const [k, val] of Object.entries(raw)) {
    const t = typeof val
    if (t !== 'string' && t !== 'number' && t !== 'boolean') {
      pushIssue(issues, `contributes.mcdk.optionsTxt.${k}`, 'optionsTxt 值必须为标量')
    }
  }
}

function validateMcdk(raw: unknown, issues: ManifestValidationIssue[]): void {
  if (raw === undefined) return
  if (!isRecord(raw)) {
    pushIssue(issues, 'contributes.mcdk', 'mcdk 必须为对象')
    return
  }
  if (raw['dllPath'] !== undefined && !isSafeRelativePath(raw['dllPath'])) {
    pushIssue(issues, 'contributes.mcdk.dllPath', 'dllPath 必须为安全相对路径')
  }
  const mode = raw['injectionMode']
  if (mode !== undefined && (typeof mode !== 'string' || !MCDK_MODES.has(mode))) {
    pushIssue(issues, 'contributes.mcdk.injectionMode', 'injectionMode 仅允许 config 或 env')
  }
  if (raw['sha256'] !== undefined && !SHA256_HEX_RE.test(String(raw['sha256']))) {
    pushIssue(issues, 'contributes.mcdk.sha256', 'sha256 格式非法')
  }
  validateMcdkVariants(raw['variants'], issues)
  validateWindowStyle(raw['windowStyle'], issues)
  validateOptionsTxt(raw['optionsTxt'], issues)
}

function validateSidecar(raw: unknown, issues: ManifestValidationIssue[]): void {
  if (raw === undefined) return
  if (!Array.isArray(raw)) {
    pushIssue(issues, 'contributes.sidecar', 'sidecar 必须为数组')
    return
  }
  raw.forEach((s, idx) => {
    const p = `contributes.sidecar[${idx}]`
    if (!isRecord(s) || !isNonEmptyString(s['id']) || !isSafeRelativePath(s['executable'])) {
      pushIssue(issues, p, 'sidecar 必须包含非空 id 与安全相对路径 executable')
      return
    }
    if (s['sha256'] !== undefined && !SHA256_HEX_RE.test(String(s['sha256']))) {
      pushIssue(issues, `${p}.sha256`, 'sha256 格式非法')
    }
  })
}

function validateSharedTools(raw: unknown, issues: ManifestValidationIssue[]): void {
  if (raw === undefined) return
  if (!Array.isArray(raw)) {
    pushIssue(issues, 'contributes.sharedTools', 'sharedTools 必须为数组')
    return
  }
  raw.forEach((item, idx) => {
    const p = `contributes.sharedTools[${idx}]`
    if (!isRecord(item) || !isNonEmptyString(item['id']) || !isNonEmptyString(item['version'])) {
      pushIssue(issues, p, 'sharedTools 必须包含 id 与 version')
      return
    }
    if (!SHA256_HEX_RE.test(String(item['sha256'] ?? ''))) {
      pushIssue(issues, `${p}.sha256`, 'sharedTools 必须提供有效 sha256')
    }
  })
}

function validateMcpTools(raw: unknown, issues: ManifestValidationIssue[]): void {
  if (raw === undefined) return
  if (!Array.isArray(raw)) {
    pushIssue(issues, 'contributes.mcpTools', 'mcpTools 必须为数组')
    return
  }
  raw.forEach((tool, idx) => {
    const p = `contributes.mcpTools[${idx}]`
    if (
      !isRecord(tool) ||
      !isNonEmptyString(tool['name']) ||
      !isNonEmptyString(tool['description'])
    ) {
      pushIssue(issues, p, 'MCP 工具必须包含 name 与 description')
      return
    }
    if (typeof tool['risk'] !== 'string' || !MCP_RISKS.has(tool['risk'])) {
      pushIssue(issues, `${p}.risk`, '插件 MCP 工具风险仅允许 read、local 或 write')
    }
    if (!isRecord(tool['inputSchema']) || tool['inputSchema']['type'] !== 'object') {
      pushIssue(issues, `${p}.inputSchema`, 'inputSchema 必须为 object 类型 JSON Schema')
    }
  })
}

function validateEditor(raw: unknown, issues: ManifestValidationIssue[]): void {
  if (raw === undefined) return
  if (!isRecord(raw)) {
    pushIssue(issues, 'contributes.editor', 'editor 必须为对象')
    return
  }
  if (Array.isArray(raw['domains'])) {
    raw['domains'].forEach((d, idx) => {
      const p = `contributes.editor.domains[${idx}]`
      if (!isRecord(d) || !isNonEmptyString(d['id']) || !isNonEmptyString(d['viewId'])) {
        pushIssue(issues, p, '编辑器域声明必须包含 id 与 viewId')
      }
    })
  }
  if (!Array.isArray(raw['dockTabs'])) return
  raw['dockTabs'].forEach((t, idx) => {
    const p = `contributes.editor.dockTabs[${idx}]`
    if (!isRecord(t) || !isNonEmptyString(t['id']) || !isNonEmptyString(t['viewId'])) {
      pushIssue(issues, p, '编辑器停靠标签必须包含 id 与 viewId')
      return
    }
    if (typeof t['dockSlot'] !== 'string' || !DOCK_SLOTS.has(t['dockSlot'])) {
      pushIssue(issues, `${p}.dockSlot`, 'dockSlot 取值非法')
    }
    if (!Array.isArray(t['domains']) || t['domains'].some((x) => !EDITOR_DOMAINS.has(String(x)))) {
      pushIssue(issues, `${p}.domains`, 'domains 取值非法')
    }
  })
}

export function validateContributes(raw: unknown, issues: ManifestValidationIssue[]): void {
  if (raw === undefined) return
  if (!isRecord(raw)) {
    pushIssue(issues, 'contributes', 'contributes 必须为对象')
    return
  }
  validateCommands(raw['commands'], issues)
  validateViews(raw['views'], issues)
  validatePacks(raw['packs'], issues)
  validateMcdk(raw['mcdk'], issues)
  validateSidecar(raw['sidecar'], issues)
  validateSharedTools(raw['sharedTools'], issues)
  validateMcpTools(raw['mcpTools'], issues)
  validateEditor(raw['editor'], issues)
}
