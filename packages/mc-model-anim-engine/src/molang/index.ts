/** Molang 词法、AST 解析、纯 TS 无 eval 求值器与表达式变换出口。 */
export { MAX_AST_DEPTH, MAX_LOOP_ITERATIONS, MAX_STATEMENTS, MolangError } from './ast'
export type { MolangExpr, MolangProgram, MolangStatement, SourceSpan } from './ast'
export { tokenizeMolang } from './lexer'
export type { MolangToken, TokenKind } from './lexer'
export { parseMolang } from './parser'
export {
  evaluateMolang,
  evaluateMolangAst,
  evaluateMolangNumber,
  normalizeMolangPath
} from './evaluator'
export type { MolangContext, MolangQueryProvider, MolangRuntimeValue } from './evaluator'
export { extractMolangVariables, invertMolang } from './transform'
