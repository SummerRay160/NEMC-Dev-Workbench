/** 编辑器文件会话记录类型、虚拟内置路径判定、脏态判定与摘要投影。 */
import { randomBytes } from 'node:crypto'
import { basename, resolve } from 'node:path'
import type {
  EditorDesignMockup,
  EditorSubmode,
  EditorTabSummary,
  ModelAnimSessionRuntimeState,
  MountedAnimBufferSnapshot,
  StudioEditorKind
} from '../../../../shared/dto/studio-editor'
import {
  bytesEqual,
  type EditorCheckpoint,
  type EditorDraftState,
  type HistoryEntry
} from './sessions.extras'

const BUILTIN_STEVE = 'builtin://steve'
const BUILTIN_ALEX = 'builtin://alex'

export function isVirtualBuiltinPath(filePath: string): boolean {
  const lower = filePath.trim().toLowerCase()
  return lower === BUILTIN_STEVE || lower === BUILTIN_ALEX
}

export function parseVirtualBuiltinVariant(filePath: string): 'steve' | 'alex' | null {
  const lower = filePath.trim().toLowerCase()
  if (lower === BUILTIN_STEVE) return 'steve'
  if (lower === BUILTIN_ALEX) return 'alex'
  return null
}

export function virtualBuiltinPath(variant: 'steve' | 'alex'): string {
  return variant === 'alex' ? BUILTIN_ALEX : BUILTIN_STEVE
}

export interface CachedControlRender {
  readonly dataUrl: string
  readonly labelsHtml: string
  readonly naturalWidth: number
  readonly naturalHeight: number
}

type MountedAnimState = {
  -readonly [K in keyof MountedAnimBufferSnapshot]: MountedAnimBufferSnapshot[K]
}

export interface EditorSession {
  readonly tabId: string
  readonly pathKey: string
  readonly kind: StudioEditorKind
  readonly editorSubmode?: EditorSubmode
  readonly payloadKind: 'text' | 'binary'
  readonly projectId: string
  readonly projectName: string
  readonly packRoot: string
  readonly filePath: string
  readonly relativePath: string
  readonly title: string
  savedText: string
  currentText: string
  savedBytes?: Uint8Array
  currentBytes?: Uint8Array
  sidecarFilePath?: string | null
  sidecarSavedText?: string | null
  sidecarCurrentText?: string | null
  boundTextureRefs?: string[]
  mountedAnim?: MountedAnimState | null
  modelAnimRuntime?: ModelAnimSessionRuntimeState
  selectedPath: string | null
  lastViewport?: { readonly width: number; readonly height: number }
  externalChanged: boolean
  draft: EditorDraftState | null
  readonly undoStack: HistoryEntry[]
  readonly redoStack: HistoryEntry[]
  readonly checkpoints: EditorCheckpoint[]
  readonly mockups: EditorDesignMockup[]
}

export interface OpenSessionInput {
  readonly kind: StudioEditorKind
  readonly editorSubmode?: EditorSubmode
  readonly payloadKind?: 'text' | 'binary'
  readonly projectId: string
  readonly projectName: string
  readonly packRoot: string
  readonly filePath: string
  readonly relativePath: string
  readonly text: string
  readonly bytes?: Uint8Array
  readonly sidecarFilePath?: string | null
  readonly sidecarText?: string | null
}

/** 统一判定会话是否存在未保存变更（兼容文本、二进制+Sidecar 与挂载动作缓冲）。 */
export function isSessionDirty(s: EditorSession): boolean {
  const mountedDirty = Boolean(
    s.mountedAnim && s.mountedAnim.currentText !== s.mountedAnim.savedText
  )
  const sidecarDirty = s.sidecarCurrentText !== s.sidecarSavedText
  if (s.payloadKind === 'binary') {
    return mountedDirty || sidecarDirty || !bytesEqual(s.currentBytes, s.savedBytes)
  }
  return mountedDirty || sidecarDirty || s.currentText !== s.savedText
}

export function createSessionRecord(input: OpenSessionInput, pathKey: string): EditorSession {
  const payloadKind = input.payloadKind ?? 'text'
  const bytesCopy = input.bytes ? new Uint8Array(input.bytes) : undefined
  const isVirtual = input.filePath.trim().toLowerCase().startsWith('builtin://')
  return {
    tabId: `et_${randomBytes(5).toString('hex')}`,
    pathKey,
    kind: input.kind,
    ...(input.editorSubmode ? { editorSubmode: input.editorSubmode } : {}),
    payloadKind,
    projectId: input.projectId,
    projectName: input.projectName,
    packRoot: input.packRoot,
    filePath: isVirtual ? input.filePath : resolve(input.filePath),
    relativePath: input.relativePath,
    title: isVirtual ? input.filePath.slice('builtin://'.length) : basename(input.filePath),
    savedText: input.text,
    currentText: input.text,
    ...(bytesCopy ? { savedBytes: bytesCopy, currentBytes: new Uint8Array(bytesCopy) } : {}),
    ...(input.sidecarFilePath !== undefined ? { sidecarFilePath: input.sidecarFilePath } : {}),
    ...(input.sidecarText !== undefined
      ? { sidecarSavedText: input.sidecarText, sidecarCurrentText: input.sidecarText }
      : {}),
    selectedPath: null,
    externalChanged: false,
    draft: null,
    undoStack: [],
    redoStack: [],
    checkpoints: [],
    mockups: []
  }
}

export function summaryOfSession(s: EditorSession): EditorTabSummary {
  const animDraft = s.modelAnimRuntime?.draft
  return {
    tabId: s.tabId,
    kind: s.kind,
    ...(s.editorSubmode ? { editorSubmode: s.editorSubmode } : {}),
    projectId: s.projectId,
    projectName: s.projectName,
    filePath: s.filePath,
    relativePath: s.relativePath,
    title: s.title,
    dirty: isSessionDirty(s),
    externalChanged: s.externalChanged,
    canUndo: s.undoStack.length > 0,
    canRedo: s.redoStack.length > 0,
    undoCount: s.undoStack.length,
    hasDraft: s.draft !== null || Boolean(animDraft),
    draftLabel: s.draft?.label ?? animDraft?.label ?? null
  }
}
