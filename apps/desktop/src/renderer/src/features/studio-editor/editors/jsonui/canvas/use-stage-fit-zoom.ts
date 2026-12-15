/** 舞台自适应缩放监听：随容器尺寸与场景逻辑分辨率自动计算并节流上报 fitZoom。 */
import { onBeforeUnmount, onMounted, watch, type Ref } from 'vue'
import type { JsonUiSceneView } from '../../../../../../../shared/dto/studio-editor'
import { computeFitZoom } from './math/canvas-geometry'

export function useStageFitZoom(
  stageRef: Ref<HTMLElement | null>,
  getScene: () => JsonUiSceneView | null,
  onFitZoom: (zoom: number) => void
): void {
  let lastEmittedFit = -1
  let fitRaf = 0

  function updateFitZoom(): void {
    fitRaf = 0
    const scene = getScene()
    if (!stageRef.value || !scene) return
    const fit = computeFitZoom(
      [stageRef.value.offsetWidth, stageRef.value.offsetHeight],
      [scene.width, scene.height]
    )
    if (Math.abs(fit - lastEmittedFit) < 0.01) return
    lastEmittedFit = fit
    onFitZoom(fit)
  }

  function scheduleFitZoom(): void {
    if (!fitRaf) fitRaf = requestAnimationFrame(updateFitZoom)
  }

  let observer: ResizeObserver | null = null
  onMounted(() => {
    if (stageRef.value) {
      observer = new ResizeObserver(scheduleFitZoom)
      observer.observe(stageRef.value)
    }
    updateFitZoom()
  })
  onBeforeUnmount(() => {
    observer?.disconnect()
    if (fitRaf) cancelAnimationFrame(fitRaf)
  })
  watch(
    [() => getScene()?.width, () => getScene()?.height],
    () => {
      lastEmittedFit = -1
      updateFitZoom()
    },
    { immediate: true, flush: 'post' }
  )
}
