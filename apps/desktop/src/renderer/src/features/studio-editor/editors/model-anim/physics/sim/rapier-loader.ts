/** Rapier3D WASM 延迟单例加载器：仅在首次启用物理模拟时初始化，失败时自动复位以便重试。 */
import RAPIER from '@dimforge/rapier3d-compat'

export type RapierModule = typeof RAPIER

let readyPromise: Promise<RapierModule> | null = null

/** 异步初始化并缓存 `@dimforge/rapier3d-compat` WASM 运行时实例。 */
export function ensureRapierReady(): Promise<RapierModule> {
  if (!readyPromise) {
    readyPromise = Promise.resolve()
      .then(() => RAPIER.init())
      .then(() => RAPIER)
      .catch((err: unknown) => {
        readyPromise = null
        throw err
      })
  }
  return readyPromise
}
