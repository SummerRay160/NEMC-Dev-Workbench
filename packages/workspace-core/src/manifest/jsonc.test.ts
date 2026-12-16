import { describe, expect, it } from 'vitest'
import { asObject, readNumber, readVersion } from './json-read'
import { applyEdits, lastBefore, memberValue, rootStart } from './json-span'
import { parseJsonc } from './jsonc'

describe('workspace-core manifest jsonc 重导出桥', () => {
  it('解析普通 JSON 与注释', () => {
    expect(parseJsonc('{"a": [1, 2], "b": null}')).toEqual({ a: [1, 2], b: null })
    const text = '{\n  // 行注释\n  "a": 1, /* 块注释 */ "b": 2\n}'
    expect(parseJsonc(text)).toEqual({ a: 1, b: 2 })
  })

  it('保留原位区间定位与收窄辅助函数', () => {
    const text = '{\n  "version": "1.2.0" // comment\n}'
    const root = rootStart(text)
    const span = memberValue(text, root, 'version')
    expect(span).not.toBeNull()
    expect(asObject(parseJsonc(text))).toEqual({ version: '1.2.0' })
    expect(readNumber('42')).toBe(42)
    expect(readVersion('1.2.0')).toEqual([1, 2, 0])
    expect(text[lastBefore(text, text.lastIndexOf('}'))]).toBe('"')
    expect(
      applyEdits(text, [{ start: span?.start ?? 0, end: span?.end ?? 0, text: '"1.3.0"' }])
    ).toContain('"1.3.0"')
  })
})
