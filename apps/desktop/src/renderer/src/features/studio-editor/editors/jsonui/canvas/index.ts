/** JSON UI 画布模块出口：导出主画布组件与视口预设解析。 */
export { default as JsonUiCanvas } from './JsonUiCanvas.vue'
export {
  DEVICE_VIEWPORT_PRESETS,
  GUI_SCALE_MODIFIERS,
  resolveUiViewport,
  type ComputedUiViewport,
  type GuiScaleModifier,
  type ViewportPreset
} from './math/viewport-presets'
