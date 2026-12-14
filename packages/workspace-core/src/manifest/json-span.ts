/** 重导出 @workbench/shared 的 JSONC 区间定位与原位编辑工具，保持向后兼容。 */
export {
  applyEdits,
  arrayItems,
  format,
  lastBefore,
  lineIndent,
  memberValue,
  rootStart,
  skip
} from '@workbench/shared'
export type { TextEdit, ValueSpan } from '@workbench/shared'
