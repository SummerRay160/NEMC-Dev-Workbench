/** Bedrock .geo.json 的 JSONC 保留式 Span 局部写回器。 */
import { compareVersions } from '@workbench/shared/version'
import {
  applyEdits,
  arrayItems,
  asObject,
  format,
  lastBefore,
  lineIndent,
  memberValue,
  parseJsonc,
  readString,
  removeObjectMember,
  rootStart,
  skip,
  type TextEdit,
  type ValueSpan
} from '@workbench/shared/jsonc'

function deepArrayEqual(a: readonly unknown[], b: readonly unknown[]): boolean {
  return a.length === b.length && a.every((v, i) => deepJsonEqual(v, b[i]))
}

function deepObjectEqual(
  a: Readonly<Record<string, unknown>>,
  b: Readonly<Record<string, unknown>>
): boolean {
  const keysA = Object.keys(a)
  const keysB = Object.keys(b)
  if (keysA.length !== keysB.length) return false
  return keysA.every((k) => Object.prototype.hasOwnProperty.call(b, k) && deepJsonEqual(a[k], b[k]))
}

export function deepJsonEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (typeof a !== typeof b || a === null || b === null) return false
  if (Array.isArray(a) && Array.isArray(b)) return deepArrayEqual(a, b)
  if (Array.isArray(a) || Array.isArray(b)) return false
  if (typeof a === 'object' && typeof b === 'object') {
    return deepObjectEqual(a as Record<string, unknown>, b as Record<string, unknown>)
  }
  return false
}

function sameObjectWithoutKey(
  a: Readonly<Record<string, unknown>>,
  b: Readonly<Record<string, unknown>>,
  skipKey: string
): boolean {
  const keysA = Object.keys(a).filter((k) => k !== skipKey)
  const keysB = Object.keys(b).filter((k) => k !== skipKey)
  if (keysA.length !== keysB.length) return false
  return keysA.every((k) => deepJsonEqual(a[k], b[k]))
}

function patchBoneCubes(
  text: string,
  boneSpan: ValueSpan,
  newBone: Readonly<Record<string, unknown>>
): TextEdit[] | null {
  const cubesSpan = memberValue(text, boneSpan.start, 'cubes')
  const newCubes = newBone['cubes']
  if (!cubesSpan || !Array.isArray(newCubes) || text[cubesSpan.start] !== '[') return null
  const oldItems = arrayItems(text, cubesSpan.start)
  if (oldItems.length !== newCubes.length) {
    return [
      { start: cubesSpan.start, end: cubesSpan.end, text: format(newCubes, cubesSpan.indent) }
    ]
  }
  const edits: TextEdit[] = []
  for (let i = 0; i < oldItems.length; i++) {
    const item = oldItems[i]
    if (!item) continue
    const oldVal = parseJsonc(text.slice(item.start, item.end))
    if (!deepJsonEqual(oldVal, newCubes[i])) {
      edits.push({ start: item.start, end: item.end, text: format(newCubes[i], item.indent) })
    }
  }
  return edits
}

function patchSingleBone(
  text: string,
  span: ValueSpan,
  newBone: Readonly<Record<string, unknown>>
): TextEdit[] {
  const oldParsed = asObject(parseJsonc(text.slice(span.start, span.end)))
  if (!oldParsed) return [{ start: span.start, end: span.end, text: format(newBone, span.indent) }]
  if (deepJsonEqual(oldParsed, newBone)) return []
  if (sameObjectWithoutKey(oldParsed, newBone, 'cubes')) {
    const cubeEdits = patchBoneCubes(text, span, newBone)
    if (cubeEdits) return cubeEdits
  }
  return [{ start: span.start, end: span.end, text: format(newBone, span.indent) }]
}

function removeItemEdit(text: string, items: readonly ValueSpan[], index: number): TextEdit | null {
  const item = items[index]
  if (!item) return null
  if (items.length === 1) return { start: item.start, end: item.end, text: '' }
  if (index < items.length - 1) {
    const next = items[index + 1]
    return next ? { start: item.start, end: next.start, text: '' } : null
  }
  const prev = items[index - 1]
  return prev ? { start: prev.end, end: item.end, text: '' } : null
}

function indexBonesByName(
  text: string,
  items: readonly ValueSpan[]
): Map<string, { readonly span: ValueSpan; readonly index: number }> {
  const map = new Map<string, { readonly span: ValueSpan; readonly index: number }>()
  items.forEach((item, index) => {
    const obj = asObject(parseJsonc(text.slice(item.start, item.end)))
    const name = obj ? readString(obj['name']) : ''
    if (name) map.set(name, { span: item, index })
  })
  return map
}

function appendBonesEdit(
  text: string,
  spanInfo: { readonly bonesSpan: ValueSpan; readonly items: readonly ValueSpan[] },
  addedBones: readonly Readonly<Record<string, unknown>>[]
): TextEdit {
  const { bonesSpan, items } = spanInfo
  const close = bonesSpan.end - 1
  const last = lastBefore(text, close)
  const itemIndent = items[0]?.indent ?? `${bonesSpan.indent}  `
  const comma = text[last] === ',' || text[last] === '[' ? '' : ','
  const addedText = addedBones.map((b) => `${itemIndent}${format(b, itemIndent)}`).join(',\n')
  return { start: last + 1, end: last + 1, text: `${comma}\n${addedText}\n${bonesSpan.indent}` }
}

function isOrderChanged(
  oldNames: readonly string[],
  newBones: readonly Readonly<Record<string, unknown>>[]
): boolean {
  if (oldNames.length !== newBones.length) return false
  return newBones.some((b, i) => readString(b['name']) !== oldNames[i])
}

function shouldFallbackFullBones(opts: {
  readonly removedCount: number
  readonly addedCount: number
  readonly oldNames: readonly string[]
  readonly newBones: readonly Readonly<Record<string, unknown>>[]
}): boolean {
  if (opts.removedCount > 1) return true
  if (opts.removedCount > 0 && opts.addedCount > 0) return true
  return (
    opts.removedCount === 0 && opts.addedCount === 0 && isOrderChanged(opts.oldNames, opts.newBones)
  )
}

function patchBonesArray(
  text: string,
  bonesSpan: ValueSpan,
  newBones: readonly Readonly<Record<string, unknown>>[]
): TextEdit[] | null {
  if (text[bonesSpan.start] !== '[') return null
  const items = arrayItems(text, bonesSpan.start)
  const byName = indexBonesByName(text, items)
  const newNames = new Set(newBones.map((b) => readString(b['name'])))
  const removedIndices = [...byName.entries()]
    .filter(([name]) => !newNames.has(name))
    .map(([, info]) => info.index)
  const addedBones = newBones.filter((b) => !byName.has(readString(b['name'])))
  if (
    shouldFallbackFullBones({
      removedCount: removedIndices.length,
      addedCount: addedBones.length,
      oldNames: [...byName.keys()],
      newBones
    })
  ) {
    return [
      { start: bonesSpan.start, end: bonesSpan.end, text: format(newBones, bonesSpan.indent) }
    ]
  }
  const edits: TextEdit[] = []
  for (const idx of removedIndices) {
    const del = removeItemEdit(text, items, idx)
    if (del) edits.push(del)
  }
  for (const bone of newBones) {
    const found = byName.get(readString(bone['name']))
    if (found) edits.push(...patchSingleBone(text, found.span, bone))
  }
  if (addedBones.length > 0) edits.push(appendBonesEdit(text, { bonesSpan, items }, addedBones))
  return edits
}

function locateGeometrySpan(text: string, identifier: string, isLegacy: boolean): ValueSpan | null {
  const root = rootStart(text)
  if (root < 0) return null
  if (isLegacy) {
    const key = identifier.startsWith('geometry.') ? identifier : `geometry.${identifier}`
    return memberValue(text, root, key)
  }
  const listSpan = memberValue(text, root, 'minecraft:geometry')
  if (!listSpan || text[listSpan.start] !== '[') return null
  const items = arrayItems(text, listSpan.start)
  for (const item of items) {
    const descSpan = memberValue(text, item.start, 'description')
    const idSpan = descSpan ? memberValue(text, descSpan.start, 'identifier') : null
    const idVal = idSpan ? readString(parseJsonc(text.slice(idSpan.start, idSpan.end))) : ''
    if (idVal === identifier) return item
  }
  return items.length === 1 ? (items[0] ?? null) : null
}

function shouldInsertMissingDescKey(key: string, value: unknown): boolean {
  if (key === 'identifier') return true
  if (key === 'texture_width' || key === 'texture_height') return value !== 64
  if (key === 'visible_bounds_width' || key === 'visible_bounds_height') return value !== 1
  if (key === 'visible_bounds_offset' && Array.isArray(value)) {
    return value[0] !== 0 || value[1] !== 0 || value[2] !== 0
  }
  return true
}

function appendObjectMembersEdit(
  text: string,
  objSpan: ValueSpan,
  entries: readonly (readonly [string, unknown])[]
): TextEdit {
  const first = skip(text, objSpan.start + 1)
  const entryIndent = text[first] === '"' ? lineIndent(text, first) : `${objSpan.indent}  `
  const last = lastBefore(text, objSpan.end - 1)
  const comma = text[last] === ',' || text[last] === '{' ? '' : ','
  const lines = entries.map(([k, v]) => `${JSON.stringify(k)}: ${format(v, entryIndent)}`)
  return {
    start: last + 1,
    end: last + 1,
    text: `${comma}\n${entryIndent}${lines.join(`,\n${entryIndent}`)}\n${objSpan.indent}`
  }
}

interface GeoTargetContext {
  readonly geoSpan: ValueSpan
  readonly appends: (readonly [string, unknown])[]
}

function patchDescription(
  text: string,
  target: GeoTargetContext,
  desc: Readonly<Record<string, unknown>> | undefined
): TextEdit[] | null {
  if (!desc) return []
  const descSpan = memberValue(text, target.geoSpan.start, 'description')
  if (!descSpan) {
    const filtered = Object.entries(desc).filter(([k, v]) => shouldInsertMissingDescKey(k, v))
    const entries = filtered.length > 0 ? filtered : Object.entries(desc)
    if (entries.length > 0) target.appends.push(['description', Object.fromEntries(entries)])
    return []
  }
  if (text[descSpan.start] !== '{') return null
  const edits: TextEdit[] = []
  const missing: (readonly [string, unknown])[] = []
  for (const [key, value] of Object.entries(desc)) {
    const existing = memberValue(text, descSpan.start, key)
    if (!existing) {
      if (shouldInsertMissingDescKey(key, value)) missing.push([key, value])
      continue
    }
    const oldVal = parseJsonc(text.slice(existing.start, existing.end))
    if (!deepJsonEqual(oldVal, value)) {
      edits.push({ start: existing.start, end: existing.end, text: format(value, existing.indent) })
    }
  }
  if (missing.length > 0) edits.push(appendObjectMembersEdit(text, descSpan, missing))
  return edits
}

function patchDisplayTransforms(
  text: string,
  target: GeoTargetContext,
  dt: Readonly<Record<string, unknown>> | undefined
): TextEdit[] | null {
  const dtSpan = memberValue(text, target.geoSpan.start, 'item_display_transforms')
  const hasDt = Boolean(dt && Object.keys(dt).length > 0)
  if (!hasDt) {
    return dtSpan ? removeObjectMember(text, target.geoSpan.start, 'item_display_transforms') : []
  }
  if (!dtSpan) {
    target.appends.push(['item_display_transforms', dt])
    return []
  }
  const oldDt = parseJsonc(text.slice(dtSpan.start, dtSpan.end))
  return deepJsonEqual(oldDt, dt)
    ? []
    : [{ start: dtSpan.start, end: dtSpan.end, text: format(dt, dtSpan.indent) }]
}

interface GeoPatchPayload {
  readonly identifier: string
  readonly isLegacy: boolean
  readonly formatVersion: string
  readonly description?: Readonly<Record<string, unknown>>
  readonly bones: readonly Readonly<Record<string, unknown>>[]
  readonly displayTransforms?: Readonly<Record<string, unknown>>
}

function collectGeoPatchEdits(
  rawText: string,
  spans: { readonly geoSpan: ValueSpan; readonly bonesSpan: ValueSpan },
  payload: GeoPatchPayload
): {
  readonly edits: TextEdit[]
  readonly geoAppends: (readonly [string, unknown])[]
} | null {
  const geoAppends: (readonly [string, unknown])[] = []
  const target: GeoTargetContext = { geoSpan: spans.geoSpan, appends: geoAppends }
  const boneResult = patchBonesArray(rawText, spans.bonesSpan, payload.bones)
  const descResult = patchDescription(rawText, target, payload.description)
  const dtResult = patchDisplayTransforms(rawText, target, payload.displayTransforms)
  if (boneResult === null || descResult === null || dtResult === null) return null
  return { edits: [...boneResult, ...descResult, ...dtResult], geoAppends }
}

function readVersionEdit(
  rawText: string,
  root: number,
  payload: GeoPatchPayload
): { readonly compatible: boolean; readonly edit: TextEdit | null } {
  const fvSpan = memberValue(rawText, root, 'format_version')
  const rawFv = fvSpan ? readString(parseJsonc(rawText.slice(fvSpan.start, fvSpan.end))) : ''
  const rawIsLegacy = !rawFv || compareVersions(rawFv, '1.12.0') < 0
  if (rawIsLegacy !== payload.isLegacy) return { compatible: false, edit: null }
  const edit =
    fvSpan && rawFv !== payload.formatVersion
      ? { start: fvSpan.start, end: fvSpan.end, text: JSON.stringify(payload.formatVersion) }
      : null
  return { compatible: true, edit }
}

function appendMissingGeoMembers(
  mid: string,
  payload: GeoPatchPayload,
  appends: readonly (readonly [string, unknown])[]
): string | null {
  if (appends.length === 0) return mid
  const nextGeo = locateGeometrySpan(mid, payload.identifier, payload.isLegacy)
  if (!nextGeo || mid[nextGeo.start] !== '{') return null
  return applyEdits(mid, [appendObjectMembersEdit(mid, nextGeo, appends)])
}

/** 尝试将新几何数据原位修补到原始 JSONC 文本中；结构无法定位时返回 null 触发全量格式化回退。 */
export function patchBedrockGeoJsonc(rawText: string, payload: GeoPatchPayload): string | null {
  const root = rootStart(rawText)
  if (root < 0) return null
  const fv = readVersionEdit(rawText, root, payload)
  if (!fv.compatible) return null
  const geoSpan = locateGeometrySpan(rawText, payload.identifier, payload.isLegacy)
  const bonesSpan =
    geoSpan && rawText[geoSpan.start] === '{' ? memberValue(rawText, geoSpan.start, 'bones') : null
  if (!geoSpan || !bonesSpan) return null
  const patch = collectGeoPatchEdits(rawText, { geoSpan, bonesSpan }, payload)
  if (!patch) return null
  if (fv.edit) patch.edits.push(fv.edit)
  const mid = patch.edits.length > 0 ? applyEdits(rawText, patch.edits) : rawText
  return appendMissingGeoMembers(mid, payload, patch.geoAppends)
}
