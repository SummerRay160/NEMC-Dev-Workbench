/** 宽松 JSONC 解析、对象收窄与保留注释的原位编辑工具。 */
export { commentEnd, parseJsonc, stringEnd } from './jsonc'
export { asObject, readNumber, readObjects, readString, readVersion } from './json-read'
export type { JsonObject } from './json-read'
export {
  applyEdits,
  arrayItems,
  format,
  lastBefore,
  lineIndent,
  memberValue,
  removeObjectMember,
  rootStart,
  skip
} from './json-span'
export type { TextEdit, ValueSpan } from './json-span'
