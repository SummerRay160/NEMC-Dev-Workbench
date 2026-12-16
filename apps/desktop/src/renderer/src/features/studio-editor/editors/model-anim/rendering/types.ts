/** 模型与动作编辑器跨层 3D 渲染宿主契约、视口状态与截图录制接口。 */
import type * as THREE from 'three'
import type { InjectionKey } from 'vue'

export type Vec3Tuple = readonly [number, number, number]

export type ViewportMode = 'textured' | 'solid' | 'colored_solid' | 'wireframe' | 'normal' | 'uv'

export type ViewportLayoutMode = 'single' | 'split_horizontal' | 'split_vertical' | 'quad'

export type CameraProjection = 'perspective' | 'orthographic'

export type CameraPresetDirection = 'free' | 'north' | 'south' | 'east' | 'west' | 'top' | 'bottom'

export interface CameraState {
  readonly projection: CameraProjection
  readonly preset: CameraPresetDirection
  readonly position: Vec3Tuple
  readonly target: Vec3Tuple
  readonly fov: number
  readonly orthoZoom: number
}

export type GizmoMode = 'move' | 'resize' | 'scale' | 'rotate' | 'pivot' | 'stretch'

export type GizmoSpace = 'global' | 'local' | 'bone'

export type GizmoSnapStep = 1 | 0.25 | 0.1 | 0.01

export type TimelineLoopMode = 'once' | 'loop' | 'hold_on_last_frame'

interface TimelineLoopRange {
  readonly enabled: boolean
  readonly start: number
  readonly end: number
}

export interface TimelinePlaybackState {
  readonly clipId: string | null
  readonly playing: boolean
  readonly currentTime: number
  readonly duration: number
  readonly fps: number
  readonly playbackRate: number
  readonly loopMode: TimelineLoopMode
  readonly loopRange?: TimelineLoopRange
}

export type DisplaySlotId =
  | 'thirdperson_righthand'
  | 'thirdperson_lefthand'
  | 'firstperson_righthand'
  | 'firstperson_lefthand'
  | 'ground'
  | 'gui'
  | 'head'
  | 'fixed'
  | 'on_shelf'

export interface DisplaySlotTransform {
  readonly translation: Vec3Tuple
  readonly rotation: Vec3Tuple
  readonly scale: Vec3Tuple
  readonly guiLight?: 'front' | 'side'
}

export interface ReferenceImageConfig {
  readonly id: string
  readonly name: string
  readonly src: string
  readonly viewportId: string | 'all'
  readonly opacity: number
  readonly scale: number
  readonly offsetX: number
  readonly offsetY: number
  readonly locked: boolean
  readonly visible: boolean
}

export interface ReferenceVideoConfig {
  readonly id: string
  readonly name: string
  readonly src: string
  readonly opacity: number
  readonly scale: number
  readonly offsetX: number
  readonly offsetY: number
  readonly visible: boolean
  readonly playing: boolean
  readonly syncWithTimeline: boolean
  readonly playbackRate: number
}

export interface ScreenshotOptions {
  readonly width?: number
  readonly height?: number
  readonly scale?: 1 | 2 | 4
  readonly transparentBackground?: boolean
  readonly hideGrid?: boolean
  readonly hideGizmo?: boolean
  readonly viewportIndex?: number
}

export type RecordFormat = 'apng' | 'gif'

export interface RecordOptions {
  readonly format: RecordFormat
  readonly fps: number
  readonly duration: number
  readonly startTime?: number
  readonly width?: number
  readonly height?: number
  readonly transparentBackground?: boolean
  readonly clipId?: string | null
  readonly loopCount?: number
}

export interface PerTab3DState {
  readonly tabId: string
  readonly camera: CameraState
  readonly viewportCameras?: readonly CameraState[]
  readonly layoutMode: ViewportLayoutMode
  readonly viewportMode: ViewportMode
  readonly gizmoMode: GizmoMode
  readonly gizmoSpace: GizmoSpace
  readonly gizmoSnap: number
  readonly displayModeActive: boolean
  readonly activeDisplaySlot: DisplaySlotId
  readonly showGrid: boolean
  readonly showSubGrid: boolean
  readonly showBoundsWarning: boolean
  readonly timeline: TimelinePlaybackState
  readonly selectedNodeIds: readonly string[]
  readonly selectedFaceDir: string | null
  readonly referenceImages: readonly ReferenceImageConfig[]
  readonly referenceVideo: ReferenceVideoConfig | null
}

export interface ViewportRenderPass {
  readonly scene: THREE.Scene
  readonly camera: THREE.Camera
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
  readonly clear?: boolean
}

export interface WebGLHostStats {
  readonly rendererCreated: boolean
  readonly contextLost: boolean
  readonly cachedTabs: number
  readonly gpuTextureCount: number
  readonly gpuTextureBytes: number
}

export type WebGLContextEventKind = 'lost' | 'restored'

export interface WebGLRendererHost {
  getRenderer(): THREE.WebGLRenderer | null
  getCanvas(): HTMLCanvasElement | null
  attachCanvas(container: HTMLElement): void
  detachCanvas(container: HTMLElement): void
  resize(width: number, height: number, pixelRatio?: number): void
  renderPasses(passes: readonly ViewportRenderPass[]): void
  captureOffscreenPng(
    passes: readonly ViewportRenderPass[],
    options?: ScreenshotOptions
  ): Promise<Uint8Array | null>
  getTabState(tabId: string): PerTab3DState
  setTabState(tabId: string, patch: Partial<PerTab3DState>): PerTab3DState
  releaseTabState(tabId: string): void
  clearProjectTextures(projectId?: string): void
  onContextEvent(listener: (event: WebGLContextEventKind) => void): () => void
  getStats(): WebGLHostStats
  dispose(): void
}

export const STUDIO_WEBGL_HOST_KEY: InjectionKey<WebGLRendererHost> = Symbol('studio-webgl-host')
