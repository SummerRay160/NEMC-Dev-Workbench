/** 关键帧深拷贝辅助函数，避免与其它编解码器循环引用。 */
import type { KeyframeDataPoint } from '../ir'

export function cleanZero(n: number): number {
  return Object.is(n, -0) || Math.abs(n) === 0 ? 0 : n
}

export function deepClonePoint(dp: KeyframeDataPoint): KeyframeDataPoint {
  return dp.post ? { pre: [...dp.pre], post: [...dp.post] } : { pre: [...dp.pre] }
}
