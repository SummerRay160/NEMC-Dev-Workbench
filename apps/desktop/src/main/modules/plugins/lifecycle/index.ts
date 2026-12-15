/** 生命周期子域出口：12 态状态机、兼容性校验、安装预览确认、启停回滚与卸载。 */
export { canTransitionPluginState, transitionPluginState } from './machine'
export { satisfiesVersionRange } from './compat'
export { createInstallManager } from './install'
export { createLifecycleOps } from './ops'
