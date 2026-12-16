/** 模型与动作编辑器键盘快捷键分发器：隔离输入框与弹窗表面，统一管理保存、撤销、工具与播放快捷键。 */
import type { EditorSubmode } from '../../../../../../shared/dto/studio-editor'
import type { GizmoMode, GizmoSpace } from './rendering/types'

const INPUT_TAGS = new Set(['INPUT', 'TEXTAREA', 'SELECT'])
const ISOLATED_SELECTOR = '.agent-panel, .n-modal, .n-popover, .n-dropdown'
const GIZMO_SPACE_ORDER: readonly GizmoSpace[] = ['global', 'local', 'bone']

export interface ModelAnimShortcutHandlers {
  readonly submode: () => EditorSubmode
  readonly gizmoSpace: () => GizmoSpace
  readonly hasSelection: () => boolean
  readonly save: () => Promise<void> | void
  readonly undo: () => Promise<void> | void
  readonly redo: () => Promise<void> | void
  readonly duplicateSelected: () => void
  readonly deleteSelected: () => void
  readonly focusSelection: () => void
  readonly setGizmoMode: (mode: GizmoMode) => void
  readonly setGizmoSpace: (space: GizmoSpace) => void
  readonly togglePlay: () => void
  readonly cancelDrag: () => boolean
  readonly clearSelection: () => void
  readonly resetCentralPose?: () => void
}

function isInputFocused(): boolean {
  if (typeof document === 'undefined') return false
  const el = document.activeElement as HTMLElement | null
  if (!el) return false
  return INPUT_TAGS.has(el.tagName) || el.isContentEditable
}

function isInsideSurface(e: KeyboardEvent, selector: string): boolean {
  if (typeof Element === 'undefined') {
    const maybeTarget = e.target as { closest?: (s: string) => unknown } | null
    return Boolean(maybeTarget?.closest?.(selector))
  }
  const target = e.target instanceof Element ? e.target : null
  const active =
    typeof document !== 'undefined' && document.activeElement instanceof Element
      ? document.activeElement
      : null
  return Boolean(target?.closest(selector) || active?.closest(selector))
}

function handleEscapeKey(e: KeyboardEvent, h: ModelAnimShortcutHandlers): boolean {
  if (isInsideSurface(e, '.n-modal, .n-popover, .n-dropdown')) return false
  if (h.cancelDrag()) {
    e.preventDefault()
    return true
  }
  if (h.hasSelection() && !isInputFocused() && !isInsideSurface(e, '.agent-panel')) {
    e.preventDefault()
    h.clearSelection()
    return true
  }
  return false
}

function dispatchModKey(e: KeyboardEvent, key: string, h: ModelAnimShortcutHandlers): boolean {
  if (key === 'z') {
    e.preventDefault()
    if (e.shiftKey) void h.redo()
    else void h.undo()
    return true
  }
  if (key === 'y') {
    e.preventDefault()
    void h.redo()
    return true
  }
  if (key === 'd' && h.submode() === 'model' && h.hasSelection() && !isInsideSurface(e, '.tl')) {
    e.preventDefault()
    h.duplicateSelected()
    return true
  }
  return false
}

const TOOL_KEY_MAP: Readonly<Record<string, GizmoMode>> = {
  v: 'move',
  r: 'rotate',
  p: 'pivot'
}

function tryHandleDeleteKey(e: KeyboardEvent, h: ModelAnimShortcutHandlers): boolean {
  if (e.key !== 'Delete' && e.key !== 'Backspace') return false
  if (h.submode() !== 'model' || !h.hasSelection() || isInsideSurface(e, '.tl')) return false
  e.preventDefault()
  h.deleteSelected()
  return true
}

function dispatchSingleKey(e: KeyboardEvent, key: string, h: ModelAnimShortcutHandlers): boolean {
  if (tryHandleDeleteKey(e, h)) return true
  if (key === 'f') {
    e.preventDefault()
    h.focusSelection()
    return true
  }
  if (key === 's') {
    e.preventDefault()
    h.setGizmoMode(h.submode() === 'animation' ? 'scale' : 'resize')
    return true
  }
  if (key === 'g') {
    e.preventDefault()
    const idx = GIZMO_SPACE_ORDER.indexOf(h.gizmoSpace())
    h.setGizmoSpace(GIZMO_SPACE_ORDER[(idx + 1) % GIZMO_SPACE_ORDER.length] ?? 'global')
    return true
  }
  if (e.code === 'Space' && h.submode() === 'animation') {
    e.preventDefault()
    h.togglePlay()
    return true
  }
  const mappedMode = TOOL_KEY_MAP[key]
  if (mappedMode) {
    e.preventDefault()
    h.setGizmoMode(mappedMode)
    return true
  }
  return false
}

function dispatchAltKey(e: KeyboardEvent, key: string, h: ModelAnimShortcutHandlers): boolean {
  if (e.shiftKey || h.submode() !== 'animation') return false
  if (key !== 'r' && e.code !== 'KeyR') return false
  e.preventDefault()
  h.resetCentralPose?.()
  return true
}

/** 分发模型与动作编辑器全局快捷键；返回 true 表示已拦截处理。 */
export function dispatchModelAnimShortcut(e: KeyboardEvent, h: ModelAnimShortcutHandlers): boolean {
  const mod = e.ctrlKey || e.metaKey
  const key = e.key.toLowerCase()
  if (mod && key === 's') {
    if (isInsideSurface(e, '.n-modal')) return false
    e.preventDefault()
    void h.save()
    return true
  }
  if (e.key === 'Escape') return handleEscapeKey(e, h)
  if (isInputFocused() || isInsideSurface(e, ISOLATED_SELECTOR)) return false
  if (mod) return dispatchModKey(e, key, h)
  return e.altKey ? dispatchAltKey(e, key, h) : dispatchSingleKey(e, key, h)
}
