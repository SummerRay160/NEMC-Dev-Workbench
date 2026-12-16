/** 重导出 @workbench/shared 的 JSON 读取收窄函数，保持工作区包向后兼容。 */
export { asObject, readNumber, readObjects, readString, readVersion } from '@workbench/shared'
export type { JsonObject } from '@workbench/shared'
