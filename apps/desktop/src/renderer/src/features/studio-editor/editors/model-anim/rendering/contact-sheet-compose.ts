/** Contact Sheet 离屏场景搭建、单元格像素合成与时间戳角标标注辅助。 */
import * as THREE from 'three'
import type { ContactSheetViewAngle } from '../../../../../../../shared/dto/studio-editor'
import { buildMcReferenceGrids } from '../viewport/mc-grids'

export const CONTACT_SHEET_VIEW_CFG: Readonly<
  Record<
    ContactSheetViewAngle,
    { readonly label: string; readonly theta: number; readonly phi: number }
  >
> = {
  three_quarter: { label: '3/4', theta: Math.PI * 0.78, phi: Math.PI * 0.36 },
  front: { label: 'Front', theta: Math.PI, phi: Math.PI * 0.5 },
  side: { label: 'Side', theta: Math.PI * 0.5, phi: Math.PI * 0.5 },
  top: { label: 'Top', theta: Math.PI, phi: 0.02 }
}

export function uint8ToBase64(bytes: Uint8Array): string {
  const chunks: string[] = []
  for (let i = 0; i < bytes.byteLength; i += 0x4000) {
    const slice = bytes.subarray(i, Math.min(bytes.byteLength, i + 0x4000))
    chunks.push(String.fromCharCode(...slice))
  }
  return btoa(chunks.join(''))
}

export function createIsolatedContactScene(
  showGuides: boolean,
  centeredGrid: boolean
): {
  readonly scene: THREE.Scene
  readonly comMarker: THREE.Mesh | null
  readonly disposeGuides: () => void
} {
  const scene = new THREE.Scene()
  const dir = new THREE.DirectionalLight(0xffffff, 0.55)
  dir.position.set(18, 36, 24)
  scene.add(new THREE.AmbientLight(0xffffff, 0.72), dir)
  if (!showGuides) return { scene, comMarker: null, disposeGuides: () => {} }
  const grids = buildMcReferenceGrids({
    centeredGrid,
    showGrid: true,
    showSubGrid: false,
    showBoundsWarning: false
  })
  scene.add(grids.group)
  const geo = new THREE.RingGeometry(0.6, 1.1, 16)
  geo.rotateX(-Math.PI / 2)
  const mat = new THREE.MeshBasicMaterial({ color: 0x38bdf8, side: THREE.DoubleSide })
  const comMarker = new THREE.Mesh(geo, mat)
  comMarker.position.set(0, 0.06, 0)
  scene.add(comMarker)
  return {
    scene,
    comMarker,
    disposeGuides: () => (grids.dispose(), geo.dispose(), mat.dispose())
  }
}

const blendCh = (fg: number | undefined, bg: number | undefined, a: number): number =>
  Math.round((fg ?? 0) * a + (bg ?? 29) * (1 - a))

export function compositeCellIntoSheet(ctx: {
  readonly sheet: Uint8Array
  readonly sheetW: number
  readonly cell: Uint8Array
  readonly cellW: number
  readonly cellH: number
  readonly ox: number
  readonly oy: number
}): void {
  for (let y = 0; y < ctx.cellH; y++) {
    const srcStart = y * ctx.cellW * 4
    const dstStart = ((ctx.oy + y) * ctx.sheetW + ctx.ox) * 4
    const borderY = y === 0 || y === ctx.cellH - 1
    for (let x = 0; x < ctx.cellW; x++) {
      const di = dstStart + x * 4
      if (borderY || x === 0 || x === ctx.cellW - 1) {
        ctx.sheet[di] = 58
        ctx.sheet[di + 1] = 63
        ctx.sheet[di + 2] = 71
        ctx.sheet[di + 3] = 255
        continue
      }
      const si = srcStart + x * 4
      const a = (ctx.cell[si + 3] ?? 0) / 255
      ctx.sheet[di] = blendCh(ctx.cell[si], ctx.sheet[di], a)
      ctx.sheet[di + 1] = blendCh(ctx.cell[si + 1], ctx.sheet[di + 1], a)
      ctx.sheet[di + 2] = blendCh(ctx.cell[si + 2], ctx.sheet[di + 2], a)
      ctx.sheet[di + 3] = 255
    }
  }
}

export function annotateSheetLabels(
  sheet: Uint8Array,
  dims: { readonly width: number; readonly height: number },
  cells: readonly { readonly x: number; readonly y: number; readonly label: string }[]
): Uint8Array {
  if (typeof document === 'undefined') return sheet
  const canvas = document.createElement('canvas')
  canvas.width = dims.width
  canvas.height = dims.height
  const ctx2d = canvas.getContext('2d')
  if (!ctx2d) return sheet
  const img = new ImageData(dims.width, dims.height)
  img.data.set(sheet)
  ctx2d.putImageData(img, 0, 0)
  ctx2d.font = '600 11px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace'
  ctx2d.textBaseline = 'top'
  for (const c of cells) {
    const padX = 5
    const tw = Math.ceil(ctx2d.measureText(c.label).width) + padX * 2
    ctx2d.fillStyle = 'rgba(27, 29, 33, 0.82)'
    ctx2d.fillRect(c.x + 6, c.y + 6, tw, 18)
    ctx2d.strokeStyle = 'rgba(91, 155, 255, 0.45)'
    ctx2d.strokeRect(c.x + 6.5, c.y + 6.5, tw - 1, 17)
    ctx2d.fillStyle = '#d7dae0'
    ctx2d.fillText(c.label, c.x + 6 + padX, c.y + 9)
  }
  return new Uint8Array(ctx2d.getImageData(0, 0, dims.width, dims.height).data)
}

export function fillSheetBackdrop(sheet: Uint8Array): void {
  for (let i = 0; i < sheet.byteLength; i += 4) {
    sheet[i] = 27
    sheet[i + 1] = 29
    sheet[i + 2] = 33
    sheet[i + 3] = 255
  }
}
