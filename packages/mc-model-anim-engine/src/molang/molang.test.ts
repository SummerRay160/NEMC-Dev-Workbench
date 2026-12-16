import { describe, expect, it, vi } from 'vitest'
import {
  evaluateMolang,
  evaluateMolangNumber,
  extractMolangVariables,
  invertMolang,
  MAX_AST_DEPTH,
  MAX_LOOP_ITERATIONS,
  MAX_STATEMENTS,
  MolangError,
  parseMolang
} from './index'

describe('molang 求值器 50+ 表达式与原版语义', () => {
  const ctx = {
    query: {
      'q.anim_time': 1.5,
      'q.life_time': 2.0,
      'q.ground_speed': 4.0,
      'q.modified_distance_moved': 12.0,
      'q.modified_move_speed': 0.8,
      'q.vertical_speed': -0.5,
      'q.body_y_rotation': 45,
      'q.head_y_rotation': 30,
      'q.head_x_rotation': -15,
      'q.is_on_ground': 1,
      'q.is_in_water': 0,
      'q.property': (name: unknown) => (name === 'variant' ? 3 : 0),
      'q.is_item_name_any': (_slot: unknown, item: unknown) => (item === 'minecraft:sword' ? 1 : 0)
    },
    variables: {
      'v.attack_time': 0.5,
      'v.custom_scale': 1.25,
      'v.flags': 2
    },
    context: {
      'c.item_slot': 'slot.weapon.mainhand',
      'c.is_first_person': 0
    },
    rng: () => 0.5
  }

  const cases: readonly (readonly [string, number | string])[] = [
    ['0', 0],
    ['42.5', 42.5],
    ['-12.25', -12.25],
    ['1e-2', 0.01],
    ['1 + 2 * 3', 7],
    ['(1 + 2) * 3', 9],
    ['10 / 4', 2.5],
    ['10 / 0', 0],
    ['10 % 3', 1],
    ['!0', 1],
    ['!5', 0],
    ['-(-5)', 5],
    ['+7', 7],
    ['1 < 2', 1],
    ['2 <= 2', 1],
    ['3 > 5', 0],
    ['3 >= 3', 1],
    ['2 == 2', 1],
    ['2 != 3', 1],
    ["'abc' == 'abc'", 1],
    ["'abc' != 'def'", 1],
    ['1 && 2', 1],
    ['1 && 0', 0],
    ['0 || 3', 1],
    ['0 || 0', 0],
    ['q.anim_time', 1.5],
    ['Query.Life_Time', 2.0],
    ['q.ground_speed * 2', 8.0],
    ['q.modified_distance_moved + q.modified_move_speed', 12.8],
    ['q.vertical_speed', -0.5],
    ['q.head_y_rotation - q.body_y_rotation', -15],
    ['v.attack_time * 360', 180],
    ['Variable.Custom_Scale * 2', 2.5],
    ['c.is_first_person ? 10 : 20', 20],
    ['q.is_on_ground ? q.head_x_rotation : 0', -15],
    ['q.is_in_water ? 90', 0],
    ['q.is_on_ground ? 45', 45],
    ['q.item_slot_to_bone_name(c.item_slot)', 'rightitem'],
    ["q.item_slot_to_bone_name('slot.weapon.offhand')", 'leftitem'],
    ["q.property('variant') == 3 ? 100 : 0", 100],
    ["q.is_item_name_any('slot.weapon.mainhand', 'minecraft:sword')", 1],
    ['math.sin(90)', 1],
    ['math.cos(180)', -1],
    ['math.tan(45)', 1],
    ['math.asin(1)', 90],
    ['math.acos(0)', 90],
    ['math.atan(1)', 45],
    ['math.atan2(1, 1)', 45],
    ['Math.Abs(-9.5)', 9.5],
    ['math.ceil(2.1)', 3],
    ['math.floor(2.9)', 2],
    ['math.round(2.6)', 3],
    ['math.trunc(-2.9)', -2],
    ['math.clamp(15, 0, 10)', 10],
    ['math.lerp(10, 20, 0.25)', 12.5],
    ['math.lerprotate(350, 10, 0.5)', 360],
    ['math.min(3, -2, 5)', -2],
    ['math.max(3, -2, 5)', 5],
    ['math.mod(7.5, 2)', 1.5],
    ['math.pow(2, 5)', 32],
    ['math.sqrt(81)', 9],
    ['math.hermite_blend(0.5)', 0.5],
    ['math.random(10, 20)', 15],
    ['math.die_roll(2, 1, 5)', 6],
    ['math.copy_sign(7, -3)', -7],
    ['math.sign(-9)', -1],
    ['t.a = 3; t.b = t.a * 4; return t.b + 2;', 14],
    ['t.sum = 0; loop(5, { t.sum = t.sum + 2; }); return t.sum;', 10],
    ['t.x = 1; v.written = t.x + 9; return v.written;', 10],
    ['0 ?? 42', 0]
  ]

  it('通过全部 50+ 表达式测试', () => {
    expect(cases.length).toBeGreaterThanOrEqual(50)
    for (const [expr, expected] of cases) {
      const result = evaluateMolang(expr, ctx)
      if (typeof expected === 'number') {
        expect(Number(result)).toBeCloseTo(expected, 5)
      } else {
        expect(result).toBe(expected)
      }
    }
  })

  it('严格执行 && 与 || 短路求值（不触发右侧副作用）', () => {
    const vars: Record<string, number> = { 'v.hit': 0 }
    expect(evaluateMolangNumber('0 && (v.hit = 1)', { variables: vars })).toBe(0)
    expect(vars['v.hit']).toBe(0)
    expect(evaluateMolangNumber('1 || (v.hit = 2)', { variables: vars })).toBe(1)
    expect(vars['v.hit']).toBe(0)
  })

  it('静态与运行时零 eval / Function 调用（strict CSP 安全）', () => {
    const evalSpy = vi.spyOn(globalThis, 'eval')
    expect(
      evaluateMolangNumber('math.sin(q.anim_time * 60) + 1', { query: { 'q.anim_time': 0.5 } })
    ).toBeCloseTo(1.5, 5)
    expect(evalSpy).not.toHaveBeenCalled()
    expect(String(evaluateMolang)).not.toContain('eval(')
    expect(String(parseMolang)).not.toContain('new Function')
    evalSpy.mockRestore()
  })
})

describe('molang 安全限制、变量提取与 invertMolang', () => {
  it('拦截超限嵌套深度、语句数与循环次数', () => {
    const deep = `${'('.repeat(MAX_AST_DEPTH + 5)}1${')'.repeat(MAX_AST_DEPTH + 5)}`
    expect(() => parseMolang(deep)).toThrow(MolangError)

    const manyStmts = Array.from({ length: MAX_STATEMENTS + 2 }, () => '1').join(';')
    expect(() => parseMolang(manyStmts)).toThrow(MolangError)

    const hugeLoop = `loop(${MAX_LOOP_ITERATIONS + 1}, { t.x = 1; })`
    expect(() => evaluateMolang(hugeLoop)).toThrow(MolangError)
  })

  it('提取规范化 q/v/c 变量并忽略 temp 与 math', () => {
    const vars = extractMolangVariables(
      't.a = Query.Anim_Time * 2; return t.a + variable.custom_val - C.Item_Slot + math.sin(q.anim_time);'
    )
    expect(vars).toEqual(['q.anim_time', 'v.custom_val', 'c.item_slot'])
  })

  it('invertMolang 对数字、单句与多语句 return 保持数学取反且幂等还原', () => {
    expect(invertMolang(0)).toBe(0)
    expect(invertMolang(-0)).toBe(0)
    expect(invertMolang(15)).toBe(-15)
    expect(invertMolang(-15)).toBe(15)
    expect(invertMolang('q.head_y_rotation')).toBe('-q.head_y_rotation')
    expect(invertMolang('-q.head_y_rotation')).toBe('q.head_y_rotation')
    expect(invertMolang('math.sin(q.anim_time * 90) + 5')).toBe('-(math.sin(q.anim_time * 90) + 5)')
    expect(invertMolang('-(math.sin(q.anim_time * 90) + 5)')).toBe('math.sin(q.anim_time * 90) + 5')

    const multi = 't.a = q.anim_time * 2; return math.sin(t.a * 90) + 10;'
    const inverted = invertMolang(multi)
    expect(inverted).toBe('t.a = q.anim_time * 2; return -(math.sin(t.a * 90) + 10);')
    expect(invertMolang(inverted)).toBe(multi)

    const ctx = { query: { 'q.anim_time': 0.5 } }
    expect(evaluateMolangNumber(String(inverted), ctx)).toBeCloseTo(
      -evaluateMolangNumber(multi, ctx),
      6
    )
  })

  it('distinguishes unset variables/queries for ??, preserves loop+return, caps die_roll, and guards blocks', () => {
    const vars = { 'v.zero': 0 }
    expect(evaluateMolang('v.unset ?? 42', { variables: vars })).toBe(42)
    expect(evaluateMolang('t.unset ?? 1')).toBe(1)
    expect(evaluateMolang('q.unset ?? 2')).toBe(2)
    expect(evaluateMolang('v.zero ?? 42', { variables: vars })).toBe(0)
    expect(evaluateMolang('0 ?? 42')).toBe(0)
    expect(evaluateMolang('v.unset + 5', { variables: vars })).toBe(5)

    expect(evaluateMolang('loop(5, { return 42; })')).toBe(42)
    expect(
      evaluateMolang('loop(5, { t.i = t.i + 1; t.i == 3 ? { return 99; }; }); return -1;')
    ).toBe(99)

    expect(() => evaluateMolang('math.die_roll(1e9, 0, 1)')).toThrow(MolangError)
    expect(() => evaluateMolang('math.die_roll_integer(1e9, 0, 1)')).toThrow(MolangError)
    expect(() => parseMolang('{ t.a = 1 t.b = 2 }')).toThrow(MolangError)
    expect(extractMolangVariables('q.anim_time +')).toEqual([])
  })
})
