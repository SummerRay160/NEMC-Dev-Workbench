import { describe, expect, it } from 'vitest'
import { crc32 } from '../crc32'
import { applyEdits, lastBefore, memberValue, removeObjectMember, rootStart } from './json-span'
import { parseJsonc } from './jsonc'

describe('parseJsonc', () => {
  it('解析普通 JSON', () => {
    expect(parseJsonc('{"a": [1, 2], "b": null}')).toEqual({ a: [1, 2], b: null })
  })

  it('忽略行注释与块注释', () => {
    const text = `{
      // 行注释
      "a": 1, /* 块注释 */ "b": /* 内联 */ 2
    }`
    expect(parseJsonc(text)).toEqual({ a: 1, b: 2 })
  })

  it('字符串中的注释符号与转义引号保持原样', () => {
    const text = '{"url": "https://x.test/a//b", "c": "/* x */", "q": "say \\"hi\\" // no"}'
    expect(parseJsonc(text)).toEqual({
      url: 'https://x.test/a//b',
      c: '/* x */',
      q: 'say "hi" // no'
    })
  })

  it('允许对象与数组的尾随逗号，包括逗号后跟注释', () => {
    expect(parseJsonc('{"a": [1, 2,], "b": {"c": 1,},}')).toEqual({ a: [1, 2], b: { c: 1 } })
    expect(parseJsonc('[1, // 末项\n]')).toEqual([1])
  })

  it('字符串中的 ",}" 不当作尾随逗号', () => {
    expect(parseJsonc('{"a": ",}"}')).toEqual({ a: ',}' })
  })

  it('去掉开头的 BOM', () => {
    expect(parseJsonc('\ufeff{"a": 1}')).toEqual({ a: 1 })
  })

  it('语法错误或块注释未闭合时返回 null', () => {
    expect(parseJsonc('{"a": }')).toBeNull()
    expect(parseJsonc('{"a": 1} /* 未闭合')).toBeNull()
    expect(parseJsonc('')).toBeNull()
  })
})

describe('json-span 边界安全修复', () => {
  it('lastBefore 跳过尾随 // 与 /* */ 注释且不误判字符串内注释符号', () => {
    const text = '{\n  "url": "https://x.test/a//b" // 尾部注释\n  /* 块注释 */\n}'
    const close = text.lastIndexOf('}')
    const last = lastBefore(text, close)
    expect(text[last]).toBe('"')
    expect(text.slice(0, last + 1)).toBe('{\n  "url": "https://x.test/a//b"')
  })

  it('lastBefore 仅含注释的空对象返回 {', () => {
    const text = '{\n  // 仅注释\n}'
    const close = text.lastIndexOf('}')
    expect(text[lastBefore(text, close)]).toBe('{')
  })

  it('memberValue 对非法转义键名返回 null 而非抛异常', () => {
    const text = '{"\\uZZZZ": 1, "ok": 2}'
    const root = rootStart(text)
    expect(memberValue(text, root, 'ok')).toBeNull()
  })

  it('applyEdits 校验重叠区间并抛出确定性错误', () => {
    expect(() =>
      applyEdits('abcdef', [
        { start: 1, end: 4, text: 'X' },
        { start: 3, end: 5, text: 'Y' }
      ])
    ).toThrow(/Overlapping TextEdit/)

    expect(() => applyEdits('abcdef', [{ start: -1, end: 2, text: 'X' }])).toThrow(/out of bounds/)

    expect(
      applyEdits('abcdef', [
        { start: 0, end: 2, text: 'AB' },
        { start: 2, end: 4, text: 'CD' }
      ])
    ).toBe('ABCDef')
  })

  it('removeObjectMember 删除任意位置的键并保留周围注释与合法 JSONC', () => {
    const multi = `{
  "a": 1,
  "b": {
    "x": 2
  },
  // 保留 c 的注释
  "c": 3
}`
    const delMiddle = applyEdits(multi, removeObjectMember(multi, rootStart(multi), 'b') ?? [])
    expect(delMiddle).toContain('// 保留 c 的注释')
    expect(parseJsonc(delMiddle)).toEqual({ a: 1, c: 3 })

    const withCommentBeforeLast = '{\n  "a": 1, // a 注释\n  "b": 2\n}'
    const delLast = applyEdits(
      withCommentBeforeLast,
      removeObjectMember(withCommentBeforeLast, rootStart(withCommentBeforeLast), 'b') ?? []
    )
    expect(delLast).toContain('// a 注释')
    expect(parseJsonc(delLast)).toEqual({ a: 1 })

    const inline = '{"a": 1, "b": 2, "c": 3}'
    expect(parseJsonc(applyEdits(inline, removeObjectMember(inline, 0, 'c') ?? []))).toEqual({
      a: 1,
      b: 2
    })
    expect(removeObjectMember(inline, 0, 'missing')).toBeNull()
  })
})

describe('crc32', () => {
  it('计算标准 IEEE 802.3 CRC-32 测试向量', () => {
    const encoder = new TextEncoder()
    expect(crc32(new Uint8Array(0))).toBe(0)
    expect(crc32(encoder.encode('123456789'))).toBe(0xcbf43926)
  })
})
