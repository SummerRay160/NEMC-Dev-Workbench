/** Bedrock .geo.json 的 JSONC 保留式 Span 局部写回器。 */
import {
  applyEdits,
  arrayItems,
  asObject,
  format,
  lastBefore,
  memberValue,
  parseJsonc,
  readString,
  rootStart,
  type TextEdit,
  type ValueSpan
} from '@workbench/shared/jsonc'
import { compareDottedVersion } from './helpers'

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
  // 同时删除末尾多项或增删混合时整组替换，保证区间永不重叠
  if (removedIndices.length > 1 || (removedIndices.length > 0 && addedBones.length > 0)) {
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

function patchObjectMember(
  text: string,
  objStart: number,
  entry: { readonly key: string; readonly value: unknown }
): TextEdit[] {
  const existing = memberValue(text, objStart, entry.key)
  if (!existing) return []
  const oldVal = parseJsonc(text.slice(existing.start, existing.end))
  if (deepJsonEqual(oldVal, entry.value)) return []
  return [{ start: existing.start, end: existing.end, text: format(entry.value, existing.indent) }]
}

function patchDescription(
  text: string,
  geoSpan: ValueSpan,
  desc: Readonly<Record<string, unknown>> | undefined
): TextEdit[] {
  if (!desc) return []
  const descSpan = memberValue(text, geoSpan.start, 'description')
  if (!descSpan || text[descSpan.start] !== '{') return []
  return Object.entries(desc).flatMap(([key, value]) =>
    patchObjectMember(text, descSpan.start, { key, value })
  )
}

function patchDisplayTransforms(
  text: string,
  geoSpan: ValueSpan,
  dt: Readonly<Record<string, unknown>> | undefined
): TextEdit[] {
  if (!dt || Object.keys(dt).length === 0) return []
  const dtSpan = memberValue(text, geoSpan.start, 'item_display_transforms')
  if (!dtSpan) return []
  const oldDt = parseJsonc(text.slice(dtSpan.start, dtSpan.end))
  return deepJsonEqual(oldDt, dt)
    ? []
    : [{ start: dtSpan.start, end: dtSpan.end, text: format(dt, dtSpan.indent) }]
}

/** 尝试将新几何数据原位修补到原始 JSONC 文本中；结构无法定位时返回 null 触发全量格式化回退。 */
export function patchBedrockGeoJsonc(
  rawText: string,
  payload: {
    readonly identifier: string
    readonly isLegacy: boolean
    readonly formatVersion: string
    readonly description?: Readonly<Record<string, unknown>>
    readonly bones: readonly Readonly<Record<string, unknown>>[]
    readonly displayTransforms?: Readonly<Record<string, unknown>>
  }
): string | null {
  const root = rootStart(rawText)
  if (root < 0) return null
  const fvSpan = memberValue(rawText, root, 'format_version')
  const rawFv = fvSpan ? readString(parseJsonc(rawText.slice(fvSpan.start, fvSpan.end))) : ''
  const rawIsLegacy = !rawFv || compareDottedVersion(rawFv, '1.12.0') < 0
  if (rawIsLegacy !== payload.isLegacy) return null
  const geoSpan = locateGeometrySpan(rawText, payload.identifier, payload.isLegacy)
  if (!geoSpan || rawText[geoSpan.start] !== '{') return null
  const bonesSpan = memberValue(rawText, geoSpan.start, 'bones')
  if (!bonesSpan) return null
  const boneResult = patchBonesArray(rawText, bonesSpan, payload.bones)
  if (boneResult === null) return null
  const edits: TextEdit[] = [
    ...boneResult,
    ...patchDescription(rawText, geoSpan, payload.description),
    ...patchDisplayTransforms(rawText, geoSpan, payload.displayTransforms)
  ]
  if (fvSpan && rawFv !== payload.formatVersion) {
    edits.push({
      start: fvSpan.start,
      end: fvSpan.end,
      text: JSON.stringify(payload.formatVersion)
    })
  }
  return edits.length > 0 ? applyEdits(rawText, edits) : rawText
}
