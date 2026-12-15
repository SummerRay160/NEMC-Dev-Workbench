/** Declarative UI v1 纯 TypeScript 运行时校验器，阻断非法节点与任意 HTML/脚本字段。 */
import { PLUGIN_PROJECT_ASSET_CATEGORIES } from './dto'
import type { DeclarativeNode } from './ui-schema'
import {
  hasOptionalBoolean,
  hasOptionalString,
  isFiniteNumber,
  isNonEmptyString,
  isRecord,
  type FieldValidationTarget,
  type UnknownRecord
} from './validate-helpers'

export type DeclarativeValidationResult =
  | { readonly ok: true; readonly value: DeclarativeNode }
  | { readonly ok: false; readonly errors: readonly string[] }

const MAX_DEPTH = 24
const GAPS = new Set(['sm', 'md', 'lg'])
const ALIGNS = new Set(['start', 'center', 'end', 'stretch'])
const VARIANTS = new Set(['info', 'success', 'warning', 'error'])
const TONES = new Set(['default', 'info', 'success', 'warning', 'error'])
const STAT_TONES = new Set(['default', 'success', 'warning', 'error'])
const BUTTON_VARIANTS = new Set(['primary', 'default', 'warning', 'danger'])
const FIELD_KINDS = new Set(['text', 'number', 'select', 'switch'])
const MEDIA_TYPES = new Set(['video', 'image'])
const ASSET_CATEGORIES: ReadonlySet<string> = new Set(PLUGIN_PROJECT_ASSET_CATEGORIES)
const FORBIDDEN_KEYS = new Set([
  'html',
  'innerHTML',
  'dangerouslySetInnerHTML',
  'script',
  'srcdoc',
  'eval'
])

const ALLOWED_KEYS: Readonly<Record<string, ReadonlySet<string>>> = {
  column: new Set(['type', 'id', 'gap', 'children']),
  row: new Set(['type', 'id', 'gap', 'align', 'wrap', 'children']),
  card: new Set(['type', 'id', 'title', 'subtitle', 'children']),
  alert: new Set(['type', 'id', 'variant', 'title', 'message']),
  stat: new Set(['type', 'id', 'label', 'value', 'hint', 'tone']),
  infoRows: new Set(['type', 'id', 'items']),
  progress: new Set(['type', 'id', 'label', 'percent', 'status', 'detail']),
  table: new Set(['type', 'id', 'columns', 'rows']),
  form: new Set(['type', 'id', 'action', 'submitLabel', 'fields']),
  button: new Set(['type', 'id', 'label', 'action', 'variant', 'disabled', 'payload']),
  logTail: new Set(['type', 'id', 'title', 'lines', 'maxLines']),
  mediaPreview: new Set(['type', 'id', 'title', 'mediaType', 'artifactUrl', 'aspectRatio']),
  tabs: new Set(['type', 'id', 'defaultTab', 'items']),
  divider: new Set(['type', 'id', 'label']),
  badge: new Set(['type', 'id', 'label', 'tone']),
  empty: new Set(['type', 'id', 'title', 'description']),
  projectPicker: new Set([
    'type',
    'id',
    'label',
    'action',
    'selectedProjectId',
    'placeholder',
    'filterKinds',
    'allowClear'
  ]),
  projectCard: new Set([
    'type',
    'id',
    'projectId',
    'title',
    'subtitle',
    'showPacks',
    'showPath',
    'action',
    'actionLabel'
  ]),
  assetGrid: new Set([
    'type',
    'id',
    'projectId',
    'categories',
    'selectedPath',
    'action',
    'columns',
    'showFilter',
    'showPreview',
    'maxItems'
  ])
}

interface ValidationCtx extends FieldValidationTarget {
  readonly depth: number
}

function isScalar(value: unknown): boolean {
  return (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'boolean' ||
    isFiniteNumber(value)
  )
}

function checkEnum(
  val: unknown,
  allowed: ReadonlySet<string>,
  target: FieldValidationTarget
): void {
  if (val !== undefined && (typeof val !== 'string' || !allowed.has(val))) {
    target.errors.push(`${target.path} 取值非法`)
  }
}

function checkScalarRecord(val: unknown, label: string, errors: string[]): void {
  if (val === undefined) return
  if (!isRecord(val)) {
    errors.push(`${label} 必须为键值对象`)
    return
  }
  for (const [k, v] of Object.entries(val)) {
    if (!isScalar(v)) errors.push(`${label}.${k} 必须为标量值`)
  }
}

function validateChildren(raw: unknown, ctx: ValidationCtx): void {
  if (!Array.isArray(raw)) {
    ctx.errors.push(`${ctx.path}.children 必须为数组`)
    return
  }
  raw.forEach((child, idx) => {
    validateNodeAt(child, {
      path: `${ctx.path}.children[${idx}]`,
      depth: ctx.depth + 1,
      errors: ctx.errors
    })
  })
}

function validateColumnOrRow(node: UnknownRecord, kind: string, ctx: ValidationCtx): void {
  checkEnum(node['gap'], GAPS, { path: `${ctx.path}.gap`, errors: ctx.errors })
  if (kind === 'row') {
    checkEnum(node['align'], ALIGNS, { path: `${ctx.path}.align`, errors: ctx.errors })
    hasOptionalBoolean(node, 'wrap', ctx)
  }
  validateChildren(node['children'], ctx)
}

function validateCard(node: UnknownRecord, ctx: ValidationCtx): void {
  hasOptionalString(node, 'title', ctx)
  hasOptionalString(node, 'subtitle', ctx)
  validateChildren(node['children'], ctx)
}

function validateAlert(node: UnknownRecord, ctx: ValidationCtx): void {
  if (typeof node['variant'] !== 'string' || !VARIANTS.has(node['variant'])) {
    ctx.errors.push(`${ctx.path}.variant 取值非法`)
  }
  hasOptionalString(node, 'title', ctx)
  if (typeof node['message'] !== 'string') ctx.errors.push(`${ctx.path}.message 必须为字符串`)
}

function validateStat(node: UnknownRecord, ctx: ValidationCtx): void {
  if (!isNonEmptyString(node['label'])) ctx.errors.push(`${ctx.path}.label 不能为空`)
  const val = node['value']
  if (typeof val !== 'string' && !isFiniteNumber(val)) {
    ctx.errors.push(`${ctx.path}.value 必须为字符串或数字`)
  }
  hasOptionalString(node, 'hint', ctx)
  checkEnum(node['tone'], STAT_TONES, { path: `${ctx.path}.tone`, errors: ctx.errors })
}

function validateBadgeOrEmpty(node: UnknownRecord, kind: string, ctx: ValidationCtx): void {
  if (kind === 'badge') {
    if (!isNonEmptyString(node['label'])) ctx.errors.push(`${ctx.path}.label 不能为空`)
    checkEnum(node['tone'], TONES, { path: `${ctx.path}.tone`, errors: ctx.errors })
    return
  }
  if (!isNonEmptyString(node['title'])) ctx.errors.push(`${ctx.path}.title 不能为空`)
  hasOptionalString(node, 'description', ctx)
}

function validateInfoRows(node: UnknownRecord, ctx: ValidationCtx): void {
  const items = node['items']
  if (!Array.isArray(items)) {
    ctx.errors.push(`${ctx.path}.items 必须为数组`)
    return
  }
  items.forEach((item, idx) => {
    const itemPath = `${ctx.path}.items[${idx}]`
    if (!isRecord(item) || !isNonEmptyString(item['label']) || typeof item['value'] !== 'string') {
      ctx.errors.push(`${itemPath} 必须包含 label 与 value`)
      return
    }
    hasOptionalBoolean(item, 'mono', { path: itemPath, errors: ctx.errors })
  })
}

function validateTable(node: UnknownRecord, ctx: ValidationCtx): void {
  const cols = node['columns']
  const rows = node['rows']
  if (!Array.isArray(cols) || !Array.isArray(rows)) {
    ctx.errors.push(`${ctx.path} 的 columns 与 rows 必须为数组`)
    return
  }
  cols.forEach((col, idx) => {
    if (!isRecord(col) || !isNonEmptyString(col['key']) || !isNonEmptyString(col['title'])) {
      ctx.errors.push(`${ctx.path}.columns[${idx}] 必须包含 key 与 title`)
    }
  })
  rows.forEach((row, idx) => {
    checkScalarRecord(row, `${ctx.path}.rows[${idx}]`, ctx.errors)
  })
}

function validateFormField(field: unknown, path: string, errors: string[]): void {
  if (!isRecord(field) || !isNonEmptyString(field['name']) || !isNonEmptyString(field['label'])) {
    errors.push(`${path} 必须包含 name 与 label`)
    return
  }
  if (typeof field['kind'] !== 'string' || !FIELD_KINDS.has(field['kind'])) {
    errors.push(`${path}.kind 取值非法`)
  }
  const target: FieldValidationTarget = { path, errors }
  hasOptionalBoolean(field, 'required', target)
  hasOptionalString(field, 'placeholder', target)
  if (field['options'] !== undefined && !Array.isArray(field['options'])) {
    errors.push(`${path}.options 必须为数组`)
  }
}

function validateForm(node: UnknownRecord, ctx: ValidationCtx): void {
  if (!isNonEmptyString(node['action'])) ctx.errors.push(`${ctx.path}.action 不能为空`)
  hasOptionalString(node, 'submitLabel', ctx)
  if (!Array.isArray(node['fields'])) {
    ctx.errors.push(`${ctx.path}.fields 必须为数组`)
    return
  }
  node['fields'].forEach((f, idx) => validateFormField(f, `${ctx.path}.fields[${idx}]`, ctx.errors))
}

function validateProgress(node: UnknownRecord, ctx: ValidationCtx): void {
  hasOptionalString(node, 'label', ctx)
  hasOptionalString(node, 'detail', ctx)
  checkEnum(node['status'], STAT_TONES, { path: `${ctx.path}.status`, errors: ctx.errors })
  const pct = node['percent']
  if (!isFiniteNumber(pct) || pct < 0 || pct > 100) {
    ctx.errors.push(`${ctx.path}.percent 必须在 0..100 之间`)
  }
}

function validateButton(node: UnknownRecord, ctx: ValidationCtx): void {
  if (!isNonEmptyString(node['label']) || !isNonEmptyString(node['action'])) {
    ctx.errors.push(`${ctx.path} 的 label 与 action 不能为空`)
  }
  checkEnum(node['variant'], BUTTON_VARIANTS, { path: `${ctx.path}.variant`, errors: ctx.errors })
  hasOptionalBoolean(node, 'disabled', ctx)
  checkScalarRecord(node['payload'], `${ctx.path}.payload`, ctx.errors)
}

function validateLogTail(node: UnknownRecord, ctx: ValidationCtx): void {
  hasOptionalString(node, 'title', ctx)
  if (!Array.isArray(node['lines']) || node['lines'].some((l) => typeof l !== 'string')) {
    ctx.errors.push(`${ctx.path}.lines 必须为字符串数组`)
  }
}

function validateMediaPreview(node: UnknownRecord, ctx: ValidationCtx): void {
  hasOptionalString(node, 'title', ctx)
  hasOptionalString(node, 'aspectRatio', ctx)
  if (typeof node['mediaType'] !== 'string' || !MEDIA_TYPES.has(node['mediaType'])) {
    ctx.errors.push(`${ctx.path}.mediaType 取值非法`)
  }
  const url = node['artifactUrl']
  if (typeof url !== 'string' || !/^(nw-media|nw-plugin-icon):\/\//.test(url)) {
    ctx.errors.push(`${ctx.path}.artifactUrl 必须使用受限媒体协议`)
  }
}

function validateTabs(node: UnknownRecord, ctx: ValidationCtx): void {
  hasOptionalString(node, 'defaultTab', ctx)
  const items = node['items']
  if (!Array.isArray(items)) {
    ctx.errors.push(`${ctx.path}.items 必须为数组`)
    return
  }
  items.forEach((tab, idx) => {
    const tabPath = `${ctx.path}.items[${idx}]`
    if (!isRecord(tab) || !isNonEmptyString(tab['key']) || !isNonEmptyString(tab['label'])) {
      ctx.errors.push(`${tabPath} 必须包含 key 与 label`)
      return
    }
    validateChildren(tab['children'], { path: tabPath, depth: ctx.depth, errors: ctx.errors })
  })
}

function hasOptionalNullableString(node: UnknownRecord, key: string, ctx: ValidationCtx): void {
  const val = node[key]
  if (val !== undefined && val !== null && typeof val !== 'string') {
    ctx.errors.push(`${ctx.path}.${key} 必须为字符串或 null`)
  }
}

function checkOptionalAction(node: UnknownRecord, ctx: ValidationCtx): void {
  if (node['action'] !== undefined && !isNonEmptyString(node['action'])) {
    ctx.errors.push(`${ctx.path}.action 不能为空字符串`)
  }
}

function checkIntRange(
  val: unknown,
  bounds: readonly [number, number],
  target: FieldValidationTarget
): void {
  if (val === undefined) return
  if (!isFiniteNumber(val) || !Number.isInteger(val) || val < bounds[0] || val > bounds[1]) {
    target.errors.push(`${target.path} 必须为 ${bounds[0]}..${bounds[1]} 的整数`)
  }
}

const checkOptStrings = (node: UnknownRecord, keys: readonly string[], ctx: ValidationCtx) =>
  keys.forEach((k) => hasOptionalString(node, k, ctx))

const checkOptBooleans = (node: UnknownRecord, keys: readonly string[], ctx: ValidationCtx) =>
  keys.forEach((k) => hasOptionalBoolean(node, k, ctx))

function validateProjectPicker(node: UnknownRecord, ctx: ValidationCtx): void {
  if (!isNonEmptyString(node['action'])) ctx.errors.push(`${ctx.path}.action 不能为空`)
  checkOptStrings(node, ['label', 'placeholder'], ctx)
  hasOptionalNullableString(node, 'selectedProjectId', ctx)
  hasOptionalBoolean(node, 'allowClear', ctx)
  const kinds = node['filterKinds']
  if (kinds !== undefined && (!Array.isArray(kinds) || kinds.some((k) => !isNonEmptyString(k)))) {
    ctx.errors.push(`${ctx.path}.filterKinds 必须为非空字符串数组`)
  }
}

function validateProjectCard(node: UnknownRecord, ctx: ValidationCtx): void {
  if (!isNonEmptyString(node['projectId'])) ctx.errors.push(`${ctx.path}.projectId 不能为空`)
  checkOptStrings(node, ['title', 'subtitle', 'actionLabel'], ctx)
  checkOptBooleans(node, ['showPacks', 'showPath'], ctx)
  checkOptionalAction(node, ctx)
}

function validateAssetGrid(node: UnknownRecord, ctx: ValidationCtx): void {
  if (!isNonEmptyString(node['projectId'])) ctx.errors.push(`${ctx.path}.projectId 不能为空`)
  hasOptionalNullableString(node, 'selectedPath', ctx)
  checkOptionalAction(node, ctx)
  checkOptBooleans(node, ['showFilter', 'showPreview'], ctx)
  checkIntRange(node['columns'], [1, 8], { path: `${ctx.path}.columns`, errors: ctx.errors })
  checkIntRange(node['maxItems'], [1, 500], { path: `${ctx.path}.maxItems`, errors: ctx.errors })
  const cats = node['categories']
  if (
    cats !== undefined &&
    (!Array.isArray(cats) || cats.some((c) => typeof c !== 'string' || !ASSET_CATEGORIES.has(c)))
  ) {
    ctx.errors.push(`${ctx.path}.categories 包含不支持的资产分类`)
  }
}

const NODE_VALIDATORS: Readonly<Record<string, (node: UnknownRecord, ctx: ValidationCtx) => void>> =
  {
    column: (n, c) => validateColumnOrRow(n, 'column', c),
    row: (n, c) => validateColumnOrRow(n, 'row', c),
    card: validateCard,
    alert: validateAlert,
    stat: validateStat,
    divider: (n, c) => {
      hasOptionalString(n, 'label', c)
    },
    badge: (n, c) => validateBadgeOrEmpty(n, 'badge', c),
    empty: (n, c) => validateBadgeOrEmpty(n, 'empty', c),
    infoRows: validateInfoRows,
    table: validateTable,
    form: validateForm,
    progress: validateProgress,
    button: validateButton,
    logTail: validateLogTail,
    mediaPreview: validateMediaPreview,
    tabs: validateTabs,
    projectPicker: validateProjectPicker,
    projectCard: validateProjectCard,
    assetGrid: validateAssetGrid
  }

function validateKeys(node: UnknownRecord, allowed: ReadonlySet<string>, ctx: ValidationCtx): void {
  for (const key of Object.keys(node)) {
    if (FORBIDDEN_KEYS.has(key) || /^on[A-Z]/.test(key)) {
      ctx.errors.push(`${ctx.path} 禁止包含危险字段 ${key}`)
    } else if (!allowed.has(key)) {
      ctx.errors.push(`${ctx.path} 包含未定义字段 ${key}`)
    }
  }
}

function validateNodeAt(raw: unknown, ctx: ValidationCtx): void {
  if (ctx.depth > MAX_DEPTH) {
    ctx.errors.push(`${ctx.path} 嵌套深度超过上限 ${MAX_DEPTH}`)
    return
  }
  if (!isRecord(raw)) {
    ctx.errors.push(`${ctx.path} 必须为对象`)
    return
  }
  const kind = raw['type']
  if (typeof kind !== 'string') {
    ctx.errors.push(`${ctx.path}.type 必须为字符串`)
    return
  }
  const allowed = ALLOWED_KEYS[kind]
  const validator = NODE_VALIDATORS[kind]
  if (!allowed || !validator) {
    ctx.errors.push(`${ctx.path}.type 不受支持: ${kind}`)
    return
  }
  validateKeys(raw, allowed, ctx)
  hasOptionalString(raw, 'id', ctx)
  validator(raw, ctx)
}

export function validateDeclarativeNode(raw: unknown): DeclarativeValidationResult {
  const errors: string[] = []
  validateNodeAt(raw, { path: '$', depth: 0, errors })
  if (errors.length > 0) return { ok: false, errors }
  return { ok: true, value: raw as DeclarativeNode }
}
