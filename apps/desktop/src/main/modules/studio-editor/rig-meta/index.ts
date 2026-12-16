/** studio-editor 骨架元数据子模块出口：Sidecar 持久化、来源键解析、弯折模型与战斗帧导出。 */
export { exportBendGeoOp } from './rig-meta.bend-export'
export { combatFramesExportOp } from './rig-meta.combat'
export {
  formatRigModelKey,
  loadRigMetaOp,
  matchesSidecarSession,
  resolveRigSidecarPath,
  resolveSessionSourceKey,
  saveRigMetaOp
} from './rig-meta.store'
