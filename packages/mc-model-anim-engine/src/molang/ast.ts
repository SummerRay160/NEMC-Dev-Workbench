/** Molang 抽象语法树节点与安全执行上限常量定义。 */

export const MAX_AST_DEPTH = 64
export const MAX_STATEMENTS = 256
export const MAX_LOOP_ITERATIONS = 1024

export class MolangError extends Error {
  public constructor(message: string) {
    super(message)
    this.name = 'MolangError'
  }
}

export interface SourceSpan {
  readonly start: number
  readonly end: number
}

export type MolangExpr =
  | (SourceSpan & { readonly kind: 'number'; readonly value: number })
  | (SourceSpan & { readonly kind: 'string'; readonly value: string })
  | (SourceSpan & { readonly kind: 'boolean'; readonly value: boolean })
  | (SourceSpan & { readonly kind: 'identifier'; readonly name: string })
  | (SourceSpan & {
      readonly kind: 'member'
      readonly object: MolangExpr
      readonly property: string
    })
  | (SourceSpan & {
      readonly kind: 'index'
      readonly object: MolangExpr
      readonly index: MolangExpr
    })
  | (SourceSpan & {
      readonly kind: 'call'
      readonly callee: MolangExpr
      readonly args: readonly MolangExpr[]
    })
  | (SourceSpan & {
      readonly kind: 'unary'
      readonly op: '+' | '-' | '!'
      readonly argument: MolangExpr
    })
  | (SourceSpan & {
      readonly kind: 'binary'
      readonly op: string
      readonly left: MolangExpr
      readonly right: MolangExpr
    })
  | (SourceSpan & {
      readonly kind: 'ternary'
      readonly test: MolangExpr
      readonly consequent: MolangExpr
      readonly alternate: MolangExpr | null
    })
  | (SourceSpan & {
      readonly kind: 'assign'
      readonly target: MolangExpr
      readonly value: MolangExpr
    })
  | (SourceSpan & { readonly kind: 'paren'; readonly inner: MolangExpr })
  | (SourceSpan & { readonly kind: 'block'; readonly statements: readonly MolangStatement[] })

export type MolangStatement =
  | (SourceSpan & { readonly kind: 'return'; readonly argument: MolangExpr })
  | (SourceSpan & { readonly kind: 'break' })
  | (SourceSpan & { readonly kind: 'continue' })
  | (SourceSpan & { readonly kind: 'expr'; readonly expression: MolangExpr })

export interface MolangProgram {
  readonly statements: readonly MolangStatement[]
}
