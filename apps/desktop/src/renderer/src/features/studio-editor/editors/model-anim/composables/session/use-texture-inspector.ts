/** 纹理检视与基础编辑状态机：像素级解码、点画/橡皮/吸管、九宫格、序列帧与撤销保存。 */
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch, type Ref } from 'vue'
import { useI18n } from 'vue-i18n'
import type {
  EditorSceneChangedEvent,
  TextureHistoryResult,
  TextureInspectResult
} from '../../../../../../../../shared/dto/studio-editor'
import { useRequest } from '../../../../../../composables/use-request'
import { studioEditorApi } from '../../../../studio-editor-api'
import { encodeRgbaToPngBytes } from '../../rendering'
import {
  cropCenterSquareRgba,
  decodeImageBytesToRgba,
  flipRgbaBuffer,
  parseFlipbookMeta,
  parseNineSliceJson,
  parsePbrTextureSet,
  serializeNineSliceJson,
  type DecodedRgbaBuffer,
  type NineSliceConfig
} from '../../texture-inspector/texture-sidecar-ops'

export type TexturePixelTool = 'inspect' | 'pencil' | 'eraser' | 'eyedropper'

function hexToRgba(hex: string): readonly [number, number, number, number] {
  const clean = hex.replace('#', '')
  const r = Number.parseInt(clean.slice(0, 2) || 'ff', 16)
  const g = Number.parseInt(clean.slice(2, 4) || 'ff', 16)
  const b = Number.parseInt(clean.slice(4, 6) || 'ff', 16)
  return [
    Number.isFinite(r) ? r : 255,
    Number.isFinite(g) ? g : 255,
    Number.isFinite(b) ? b : 255,
    255
  ]
}

function rgbaToHex(r: number, g: number, b: number): string {
  const toHex = (n: number) => Math.max(0, Math.min(255, n)).toString(16).padStart(2, '0')
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`
}

interface TexInspectorState {
  readonly tabId: Ref<string>
  readonly active: Ref<boolean>
  readonly inspect: Ref<TextureInspectResult | null>
  readonly buffer: Ref<DecodedRgbaBuffer | null>
  readonly sidecarText: Ref<string>
  readonly loading: Ref<boolean>
  readonly dirty: Ref<boolean>
  readonly canUndo: Ref<boolean>
  readonly canRedo: Ref<boolean>
  readonly undoCount: Ref<number>
  readonly tool: Ref<TexturePixelTool>
  readonly brushColor: Ref<string>
}

function createTexLoader(s: TexInspectorState, run: ReturnType<typeof useRequest>['run']) {
  let seq = 0
  const syncBuffer = async (bytes: Uint8Array | null, filePath: string): Promise<void> => {
    s.buffer.value = bytes ? await decodeImageBytesToRgba(bytes, filePath) : null
  }
  const load = async (): Promise<void> => {
    if (!s.active.value || !s.tabId.value) return
    const cur = ++seq
    s.loading.value = true
    try {
      const res = await run(() => studioEditorApi.textureInspect(s.tabId.value))
      if (!res || cur !== seq) return
      s.inspect.value = res
      s.sidecarText.value = res.sidecarText ?? ''
      s.dirty.value = res.dirty
      s.canUndo.value = res.canUndo
      s.canRedo.value = res.canRedo
      s.undoCount.value = res.canUndo ? Math.max(1, s.undoCount.value) : 0
      await syncBuffer(res.bytes, res.filePath)
    } finally {
      if (cur === seq) s.loading.value = false
    }
  }
  return { load, syncBuffer }
}

function createTexCommits(
  s: TexInspectorState,
  run: ReturnType<typeof useRequest>['run'],
  syncBuffer: (b: Uint8Array | null, fp: string) => Promise<void>
) {
  async function commitBuffer(nextBuf: DecodedRgbaBuffer): Promise<void> {
    s.buffer.value = nextBuf
    const pngBytes = await encodeRgbaToPngBytes(new Uint8Array(nextBuf.rgba), {
      width: nextBuf.width,
      height: nextBuf.height
    })
    const res = await run(() =>
      studioEditorApi.textureCommit({ tabId: s.tabId.value, bytes: pngBytes })
    )
    if (res) {
      s.dirty.value = res.dirty
      s.canUndo.value = res.canUndo
      s.canRedo.value = res.canRedo
      s.undoCount.value += 1
    }
  }
  function applyHistory(res: TextureHistoryResult, dir: 'undo' | 'redo'): void {
    s.dirty.value = res.dirty
    s.canUndo.value = res.canUndo
    s.canRedo.value = res.canRedo
    s.undoCount.value = res.canUndo ? Math.max(1, s.undoCount.value + (dir === 'undo' ? -1 : 1)) : 0
    if (res.sidecarText !== null) s.sidecarText.value = res.sidecarText
    if (res.bytes && s.inspect.value) void syncBuffer(res.bytes, s.inspect.value.filePath)
  }
  return {
    commitBuffer,
    commitCurrentPixels: () => (s.buffer.value ? commitBuffer(s.buffer.value) : Promise.resolve()),
    async commitSidecar(nextText: string): Promise<void> {
      s.sidecarText.value = nextText
      const res = await run(() =>
        studioEditorApi.textureCommit({ tabId: s.tabId.value, sidecarText: nextText })
      )
      if (res) {
        s.dirty.value = res.dirty
        s.canUndo.value = res.canUndo
        s.canRedo.value = res.canRedo
        s.undoCount.value += 1
      }
    },
    undo: async () => {
      const res = await run(() => studioEditorApi.textureHistory(s.tabId.value, 'undo'))
      if (res) applyHistory(res, 'undo')
    },
    redo: async () => {
      const res = await run(() => studioEditorApi.textureHistory(s.tabId.value, 'redo'))
      if (res) applyHistory(res, 'redo')
    }
  }
}

function createTexSaveAndBind(
  s: TexInspectorState,
  run: ReturnType<typeof useRequest>['run'],
  t: ReturnType<typeof useI18n>['t']
) {
  return {
    async save(): Promise<void> {
      const isBin = s.inspect.value?.assetKind === 'texture'
      const pngBytes =
        isBin && s.buffer.value
          ? await encodeRgbaToPngBytes(new Uint8Array(s.buffer.value.rgba), {
              width: s.buffer.value.width,
              height: s.buffer.value.height
            })
          : undefined
      const res = await run(
        () =>
          studioEditorApi.textureSavePng({
            tabId: s.tabId.value,
            ...(pngBytes ? { pngBytes } : {}),
            ...(s.sidecarText.value ? { sidecarText: s.sidecarText.value } : {})
          }),
        t('studioEditor.modelAnim.texInspector.savedTex')
      )
      if (res) s.dirty.value = res.dirty
    },
    async quickBindToTab(targetTabId: string, title: string): Promise<boolean> {
      const refStr = s.inspect.value?.textureRef
      if (!refStr) return false
      const res = await run(
        () =>
          studioEditorApi.textureBindToTab({
            sourceTabId: s.tabId.value,
            targetTabId,
            textureRef: refStr
          }),
        t('studioEditor.modelAnim.texInspector.quickBindDone', { title })
      )
      return Boolean(res?.applied)
    }
  }
}

function paintAt(s: TexInspectorState, x: number, y: number): boolean {
  const buf = s.buffer.value
  if (!buf || x < 0 || y < 0 || x >= buf.width || y >= buf.height) return false
  const idx = (y * buf.width + x) * 4
  if (s.tool.value === 'eyedropper') {
    s.brushColor.value = rgbaToHex(
      buf.rgba[idx] ?? 0,
      buf.rgba[idx + 1] ?? 0,
      buf.rgba[idx + 2] ?? 0
    )
    return false
  }
  const nextRgba = new Uint8ClampedArray(buf.rgba)
  if (s.tool.value === 'eraser') nextRgba[idx + 3] = 0
  else {
    const [r, g, b, a] = hexToRgba(s.brushColor.value)
    nextRgba[idx] = r
    nextRgba[idx + 1] = g
    nextRgba[idx + 2] = b
    nextRgba[idx + 3] = a
  }
  s.buffer.value = { ...buf, rgba: nextRgba }
  return true
}

function bindTexSubscriptions(
  tabId: Ref<string>,
  reload: () => Promise<void>,
  onCleanup: () => void
): void {
  let unsub: (() => void) | null = null
  onMounted(() => {
    unsub = studioEditorApi.onSceneChanged((e: EditorSceneChangedEvent) => {
      if (e.tabId === tabId.value) void reload()
    })
  })
  onBeforeUnmount(() => {
    unsub?.()
    onCleanup()
  })
}

function createInitialTexState(opts: {
  readonly tabId: Ref<string>
  readonly active: Ref<boolean>
}): TexInspectorState {
  return {
    tabId: opts.tabId,
    active: opts.active,
    inspect: shallowRef<TextureInspectResult | null>(null),
    buffer: shallowRef<DecodedRgbaBuffer | null>(null),
    sidecarText: ref(''),
    loading: ref(false),
    dirty: ref(false),
    canUndo: ref(false),
    canRedo: ref(false),
    undoCount: ref(0),
    tool: ref<TexturePixelTool>('inspect'),
    brushColor: ref('#52a535')
  }
}

function createFlipbookControls(s: TexInspectorState) {
  const frameIndex = ref(0)
  const playingFrames = ref(false)
  let frameTimer: ReturnType<typeof setInterval> | null = null
  const totalFrames = computed(() => {
    const b = s.buffer.value
    return b && b.width > 0 && b.height > b.width ? Math.max(1, Math.floor(b.height / b.width)) : 1
  })
  const flipbookInfo = computed(() =>
    parseFlipbookMeta(s.sidecarText.value || null, totalFrames.value)
  )
  const nineSlice = computed(() =>
    parseNineSliceJson(
      s.sidecarText.value || null,
      s.buffer.value?.width ?? 16,
      s.buffer.value?.height ?? 16
    )
  )
  const pbrChannels = computed(() => parsePbrTextureSet(s.sidecarText.value || null))
  const stopTimer = (): void => {
    if (frameTimer) clearInterval(frameTimer)
    frameTimer = null
  }
  const toggleFramePlay = (): void => {
    playingFrames.value = !playingFrames.value
    stopTimer()
    if (playingFrames.value && totalFrames.value > 1) {
      frameTimer = setInterval(
        () => {
          frameIndex.value = (frameIndex.value + 1) % flipbookInfo.value.frames.length
        },
        Math.max(50, flipbookInfo.value.frametime * 50)
      )
    }
  }
  return {
    frameIndex,
    playingFrames,
    totalFrames,
    flipbookInfo,
    nineSlice,
    pbrChannels,
    toggleFramePlay,
    stopTimer
  }
}

export function useTextureInspector(opts: {
  readonly tabId: Ref<string>
  readonly active: Ref<boolean>
}) {
  const { t } = useI18n()
  const { run } = useRequest()
  const s = createInitialTexState(opts)
  const zoom = ref(8)
  const loader = createTexLoader(s, run)
  const commits = createTexCommits(s, run, loader.syncBuffer)
  const saveAndBind = createTexSaveAndBind(s, run, t)
  const flipbook = createFlipbookControls(s)

  watch([() => opts.tabId.value, () => opts.active.value], () => void loader.load(), {
    immediate: true
  })
  bindTexSubscriptions(opts.tabId, loader.load, flipbook.stopTimer)

  return {
    ...s,
    zoom,
    ...flipbook,
    paintPixelLocal: (x: number, y: number) => paintAt(s, x, y),
    flipHorizontal: () =>
      s.buffer.value
        ? commits.commitBuffer(flipRgbaBuffer(s.buffer.value, 'horizontal'))
        : Promise.resolve(),
    flipVertical: () =>
      s.buffer.value
        ? commits.commitBuffer(flipRgbaBuffer(s.buffer.value, 'vertical'))
        : Promise.resolve(),
    cropSquare: () =>
      s.buffer.value
        ? commits.commitBuffer(cropCenterSquareRgba(s.buffer.value))
        : Promise.resolve(),
    applyNineSlice: (cfg: NineSliceConfig) => commits.commitSidecar(serializeNineSliceJson(cfg)),
    load: loader.load,
    commitCurrentPixels: commits.commitCurrentPixels,
    commitSidecar: commits.commitSidecar,
    undo: commits.undo,
    redo: commits.redo,
    ...saveAndBind
  }
}
