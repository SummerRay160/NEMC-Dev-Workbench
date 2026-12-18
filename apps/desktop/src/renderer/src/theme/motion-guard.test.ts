/** 静态防截断动效守卫：禁止在停靠面板、滚动容器或递归树节点上使用 max-height 折叠与 out-in 滚动重挂载动效。 */
import { describe, expect, it } from 'vitest'

const vueSources = import.meta.glob<string>(['../**/*.vue'], {
  query: '?raw',
  import: 'default',
  eager: true
})

describe('防截断动效静态守卫', () => {
  it('不在停靠面板、编辑器属性栏或递归节点树中使用 nw-collapse / collapseTransition', () => {
    const forbiddenFiles = ['DockPanel.vue', 'JsonUiInspector.vue', 'JsonUiNodeRow.vue']
    const violations: string[] = []
    for (const [path, src] of Object.entries(vueSources)) {
      if (forbiddenFiles.some((name) => path.endsWith(`/${name}`))) {
        if (src.includes('collapseTransition') || src.includes('nw-collapse')) {
          violations.push(path)
        }
      }
    }
    expect(violations).toEqual([])
  })

  it('不在任何组件局部样式中手写 max-height 过渡（易截断动态或滚动内容）', () => {
    const violations: string[] = []
    for (const [path, src] of Object.entries(vueSources)) {
      const styleMatch = src.match(/<style[\s\S]*?<\/style>/g)
      if (!styleMatch) continue
      const styleText = styleMatch.join('\n')
      if (/transition[^;]*\bmax-height\b/i.test(styleText)) {
        violations.push(path)
      }
    }
    expect(violations).toEqual([])
  })

  it('不用 mode="out-in" 的 nw-reveal 包裹可滚动面板容器', () => {
    const violations: string[] = []
    for (const [path, src] of Object.entries(vueSources)) {
      if (
        /<Transition[^>]*name="nw-reveal"[^>]*mode="out-in"[^>]*>\s*<div[^>]*__scroll/m.test(src)
      ) {
        violations.push(path)
      }
    }
    expect(violations).toEqual([])
  })

  it('不对含 1fr 的网格容器做 grid-template-columns 过渡 (窗口缩放会触发整页级联插值)', () => {
    const violations: string[] = []
    for (const [path, src] of Object.entries(vueSources)) {
      const styleMatch = src.match(/<style[\s\S]*?<\/style>/g)
      if (!styleMatch) continue
      const styleText = styleMatch.join('\n')
      if (/transition[^;]*\bgrid-template-columns\b/i.test(styleText)) {
        violations.push(path)
      }
    }
    expect(violations).toEqual([])
  })
})
