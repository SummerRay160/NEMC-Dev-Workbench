/** mcp.exposure 单元测试：会话模式解析、scope 去重截断、直出工具判定与 URL 拼接。 */
import { describe, expect, it } from 'vitest'
import { buildScopedMcpUrl, isToolExposedDirectly, parseSessionExposure } from './mcp.exposure'

describe('mcp.exposure', () => {
  it('解析 query 中的 mode 与 scope，非法值静默兜底并限制 scope 上限为 8', () => {
    expect(parseSessionExposure(undefined, 'compact')).toEqual({ mode: 'compact', scopes: [] })
    expect(
      parseSessionExposure({ mode: 'invalid', scope: 'studio_ui,unknown,studio_ui' }, 'full')
    ).toEqual({
      mode: 'full',
      scopes: ['studio_ui']
    })
    const many =
      'workbench,projects,studio_ui,testing,docs,platform,data,platform,projects,workbench'
    const parsed = parseSessionExposure({ mode: 'compact', scope: many }, 'full')
    expect(parsed.mode).toBe('compact')
    expect(parsed.scopes.length).toBeLessThanOrEqual(8)
    expect(new Set(parsed.scopes).size).toBe(parsed.scopes.length)
  })

  it('按 full / compact / compact+scope 准确判定工具是否直出', () => {
    expect(
      isToolExposedDirectly(
        { name: 'platform_reply_comment', group: 'platform' },
        { mode: 'full', scopes: [] }
      )
    ).toBe(true)
    expect(
      isToolExposedDirectly(
        { name: 'workbench_status', group: 'workbench' },
        { mode: 'compact', scopes: [] }
      )
    ).toBe(true)
    expect(
      isToolExposedDirectly(
        { name: 'studio_ui_inspect', group: 'studio_ui' },
        { mode: 'compact', scopes: [] }
      )
    ).toBe(false)
    expect(
      isToolExposedDirectly(
        { name: 'studio_ui_inspect', group: 'studio_ui' },
        { mode: 'compact', scopes: ['studio_ui'] }
      )
    ).toBe(true)
    expect(
      isToolExposedDirectly(
        { name: 'studio_anim_inspect', group: 'studio_anim' },
        { mode: 'compact', scopes: ['studio_anim'] }
      )
    ).toBe(true)
    expect(
      isToolExposedDirectly(
        { name: 'studio_ui_inspect', group: 'studio_ui' },
        { mode: 'compact', scopes: ['studio_anim'] }
      )
    ).toBe(false)
    expect(
      isToolExposedDirectly(
        { name: 'studio_anim_inspect', group: 'studio_anim' },
        { mode: 'compact', scopes: ['studio_ui'] }
      )
    ).toBe(false)
  })

  it('生成带 mode 与合法 scope 的作用域连接 URL', () => {
    const base = 'http://127.0.0.1:42619/mcp'
    expect(buildScopedMcpUrl(base)).toBe(base)
    expect(buildScopedMcpUrl(base, { mode: 'compact' })).toBe(`${base}?mode=compact`)
    expect(buildScopedMcpUrl(base, { mode: 'compact', scopes: ['studio_ui', 'projects'] })).toBe(
      `${base}?mode=compact&scope=studio_ui%2Cprojects`
    )
    expect(buildScopedMcpUrl(base, { mode: 'compact', scopes: ['studio_anim'] })).toBe(
      `${base}?mode=compact&scope=studio_anim`
    )
  })
})
