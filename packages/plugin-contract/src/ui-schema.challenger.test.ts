/** 声明式工程组件（projectPicker / projectCard / assetGrid）边界与注入拦截探针。 */
import { describe, expect, it } from 'vitest'
import { validateDeclarativeNode } from './ui-schema-validate'

describe('ui-schema 工程组件边界与注入防御探针', () => {
  it('assetGrid 拦截非法 columns / maxItems / categories / action 与空 projectId', () => {
    const validMin = validateDeclarativeNode({
      type: 'assetGrid',
      projectId: 'p1',
      selectedPath: null,
      columns: 1,
      maxItems: 1,
      categories: ['textures', 'models']
    })
    expect(validMin.ok).toBe(true)

    const validMax = validateDeclarativeNode({
      type: 'assetGrid',
      projectId: 'p1',
      selectedPath: undefined,
      columns: 8,
      maxItems: 500,
      action: 'selectAsset'
    })
    expect(validMax.ok).toBe(true)

    for (const badColumns of [0, 9, 1.5, -1, Number.NaN, '3']) {
      const res = validateDeclarativeNode({
        type: 'assetGrid',
        projectId: 'p1',
        columns: badColumns
      })
      expect(res.ok, `columns=${String(badColumns)}`).toBe(false)
    }

    for (const badMax of [0, 501, -5, 1.5, Number.NaN, '10']) {
      const res = validateDeclarativeNode({
        type: 'assetGrid',
        projectId: 'p1',
        maxItems: badMax
      })
      expect(res.ok, `maxItems=${String(badMax)}`).toBe(false)
    }

    for (const badCats of [['bogus'], ['textures', 123], 'textures']) {
      const res = validateDeclarativeNode({
        type: 'assetGrid',
        projectId: 'p1',
        categories: badCats
      })
      expect(res.ok, `categories=${JSON.stringify(badCats)}`).toBe(false)
    }

    expect(validateDeclarativeNode({ type: 'assetGrid', projectId: 'p1', action: '' }).ok).toBe(
      false
    )
    expect(validateDeclarativeNode({ type: 'assetGrid', projectId: 'p1', action: '   ' }).ok).toBe(
      false
    )
    expect(validateDeclarativeNode({ type: 'assetGrid', projectId: '' }).ok).toBe(false)
    expect(
      validateDeclarativeNode({ type: 'assetGrid', projectId: 'p1', selectedPath: 42 }).ok
    ).toBe(false)
  })

  it('projectPicker 与 projectCard 校验 null / undefined、必填 action / projectId', () => {
    expect(
      validateDeclarativeNode({
        type: 'projectPicker',
        action: 'chooseProject',
        selectedProjectId: null,
        allowClear: true
      }).ok
    ).toBe(true)
    expect(
      validateDeclarativeNode({
        type: 'projectPicker',
        action: 'chooseProject',
        selectedProjectId: undefined
      }).ok
    ).toBe(true)

    expect(validateDeclarativeNode({ type: 'projectPicker', action: '' }).ok).toBe(false)
    expect(validateDeclarativeNode({ type: 'projectPicker', action: '   ' }).ok).toBe(false)
    expect(
      validateDeclarativeNode({
        type: 'projectPicker',
        action: 'choose',
        selectedProjectId: 100
      }).ok
    ).toBe(false)
    expect(
      validateDeclarativeNode({
        type: 'projectPicker',
        action: 'choose',
        filterKinds: ['']
      }).ok
    ).toBe(false)

    expect(
      validateDeclarativeNode({
        type: 'projectCard',
        projectId: 'p1',
        showPacks: true,
        showPath: false
      }).ok
    ).toBe(true)
    expect(validateDeclarativeNode({ type: 'projectCard', projectId: '' }).ok).toBe(false)
    expect(validateDeclarativeNode({ type: 'projectCard', projectId: 'p1', action: '' }).ok).toBe(
      false
    )
  })

  it('拦截 innerHTML / onclick / onClick 及未知属性注入', () => {
    const baseNodes = [
      { type: 'projectPicker', action: 'pick' },
      { type: 'projectCard', projectId: 'p1' },
      { type: 'assetGrid', projectId: 'p1' }
    ]
    const dangerousKeys = [
      ['innerHTML', '<img src=x onerror=alert(1)>'],
      ['onclick', 'alert(1)'],
      ['onClick', 'alert(1)'],
      ['dangerouslySetInnerHTML', { __html: '<script>' }],
      ['unknownField', 'x']
    ] as const

    for (const node of baseNodes) {
      for (const [k, v] of dangerousKeys) {
        const res = validateDeclarativeNode({ ...node, [k]: v })
        expect(res.ok, `${node.type} with ${k}`).toBe(false)
      }
    }
  })
})
