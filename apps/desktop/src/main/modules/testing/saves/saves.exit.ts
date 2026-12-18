/** 游戏的退出码：Windows 的状态码按十六进制显示；常见的状态码各有自己的失败码，界面据此给出含义。 */
import type { SaveFailure } from '../testing.schema'

/** 状态码 → 失败码与中文原文（界面按失败码显示本地化的说明）。 */
const KNOWN: Readonly<Record<number, { code: string; text: string }>> = {
  0xc0000409: { code: 'exit_fast_fail', text: '程序自行快速终止，通常是崩溃或主动中止' },
  0xc0000005: { code: 'exit_access_violation', text: '访问冲突，程序崩溃' },
  0xc00000fd: { code: 'exit_stack_overflow', text: '栈溢出，程序崩溃' },
  0xc0000135: { code: 'exit_missing_dll', text: '缺少运行所需的 DLL' },
  0xc000013a: { code: 'exit_interrupted', text: '被 Ctrl+C 或关闭控制台结束' }
}

/** 3221226505 → 0xC0000409；小的退出码原样显示。 */
export function formatExitCode(code: number): string {
  const unsigned = code < 0 ? code >>> 0 : code
  return unsigned > 0xffff ? `0x${unsigned.toString(16).toUpperCase()}` : String(unsigned)
}

/**
 * 记到存档上的失败原因：只记录还没进入存档就退出的情况（启动失败）。
 * 由“停止”结束、正常退出，或者进入过存档之后的退出都不记，退出时报非零码的原因看日志。
 */
export function exitReason(input: {
  readonly code: number | null
  readonly stopped: boolean
  readonly readyCount: number
  readonly injectedPlugins?: readonly string[]
}): SaveFailure | null {
  if (input.code === null || input.code === 0 || input.stopped || input.readyCount > 0) return null
  const exitCode = formatExitCode(input.code)
  const known = KNOWN[input.code >>> 0]
  const injected =
    input.injectedPlugins && input.injectedPlugins.length > 0
      ? { injectedPlugins: [...input.injectedPlugins] }
      : {}
  return known
    ? {
        code: known.code,
        message: `进入存档前退出：${exitCode} (${known.text})`,
        params: { exitCode },
        ...injected
      }
    : {
        code: 'exit_code',
        message: `进入存档前退出：退出码 ${exitCode}`,
        params: { exitCode },
        ...injected
      }
}
