/** @workbench/shared：跨包共享的结果模型、脱敏工具、Cookie 文本解析与项目类型档案，零运行时依赖。 */
export { fail, isOk, mapOk, ok } from './result'
export { mapConcurrent, runPool } from './concurrency'
export type { PoolOptions } from './concurrency'
export { compareVersions } from './version'
export type { Failure, FailureKind, FailureParams, Ok, Result } from './result'
export { REDACTED, redactHeaders, redactSecrets, redactText, redactUrl } from './redact'
export { parseCookieHeader } from './cookie-header'
export type { CookiePair, ParsedCookieHeader } from './cookie-header'
export { missingSessionCookies, REQUIRED_SESSION_COOKIES, SESSION_COOKIES } from './session-cookies'
export {
  isWorldType,
  PROJECT_KINDS,
  PROJECT_TYPES,
  sameFamily,
  typeOfCategory,
  typesOfFamily
} from './project-kinds'
export { REVIEW_DOCS, REVIEW_STAGES } from './review'
export type { ReviewFinding, ReviewSeverity, ReviewStage } from './review'
export type {
  ExportFormat,
  PackKind,
  ProjectKind,
  ProjectType,
  UploadLayout,
  WorldType
} from './project-kinds'
export { crc32, CRC_TABLE } from './crc32'
export { sha256Hex } from './sha256'
export {
  applyEdits,
  arrayItems,
  asObject,
  commentEnd,
  format,
  lastBefore,
  lineIndent,
  memberValue,
  parseJsonc,
  readNumber,
  readObjects,
  readString,
  readVersion,
  rootStart,
  skip,
  stringEnd
} from './jsonc'
export type { JsonObject, TextEdit, ValueSpan } from './jsonc'
