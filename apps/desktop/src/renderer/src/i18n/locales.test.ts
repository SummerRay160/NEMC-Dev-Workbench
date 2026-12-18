import { describe, expect, it } from 'vitest'
import enUS from './locales/en-US'
import zhCN from './locales/zh-CN'

// 由 Vite 在测试时读入全部英文文件（原文）
const enSources = import.meta.glob<string>('./locales/**/*en-US.ts', {
  query: '?raw',
  import: 'default',
  eager: true
})

/** 机器翻译文件的首行：说明内容，再标注未经人工复审（engineering.md §10「本地化」）。 */
const MACHINE_HEADER = /^\/\*\* .+：机器翻译，未经人工复审，不确定准确性。 \*\/$/

/** 展开为 “路径 → 文本” 列表；数组按下标展开。 */
function leaves(value: unknown, prefix = ''): [string, string][] {
  if (typeof value === 'string') return [[prefix, value]]
  return Object.entries(value as Record<string, unknown>).flatMap(([key, child]) =>
    leaves(child, prefix ? `${prefix}.${key}` : key)
  )
}

describe('界面文本', () => {
  it('各语言的键完全一致（含数组条目数）', () => {
    expect(leaves(enUS).map(([key]) => key)).toEqual(leaves(zhCN).map(([key]) => key))
  })

  it('没有空文本', () => {
    for (const locale of [zhCN, enUS]) {
      for (const [key, text] of leaves(locale)) expect(text.trim(), key).not.toBe('')
    }
  })

  it('文本中不含 vue-i18n 的保留字符 @ 与 |', () => {
    for (const [key, text] of [...leaves(zhCN), ...leaves(enUS)])
      expect(text, key).not.toMatch(/[@|]/)
  })

  it('中文文本不使用全角中文括号', () => {
    const bad = leaves(zhCN)
      .filter(([, text]) => /[（）]/.test(text))
      .map(([key, text]) => `${key}: ${text}`)
    expect(bad).toEqual([])
  })

  it('每个英文文件的首行都标注机器翻译、未经人工复审', () => {
    const files = Object.entries(enSources)
    expect(files.length).toBeGreaterThan(20)
    const unmarked = files
      .filter(([, text]) => !MACHINE_HEADER.test(text.split(/\r?\n/, 1)[0] ?? ''))
      .map(([file]) => file)
    expect(unmarked).toEqual([])
  })
})
