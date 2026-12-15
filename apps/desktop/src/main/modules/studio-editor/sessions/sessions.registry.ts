/** 编辑器文件会话表与双模撤销栈：支持文本/二进制+Sidecar/挂载动作原子快照、独立预算与每会话串行锁。 */
import { resolve } from 'node:path'
import type {
  EditorDesignMockup,
  MountedAnimBufferSnapshot
} from '../../../../shared/dto/studio-editor'
import {
  addCheckpoint,
  deleteSessionMockup,
  ensureSessionDraft,
  listCheckpointsOf,
  summarizeMockup,
  upsertSessionMockup,
  type HistoryEntry
} from './sessions.extras'
import {
  createSessionRecord,
  isSessionDirty,
  summaryOfSession,
  type CachedControlRender,
  type EditorSession,
  type OpenSessionInput
} from './sessions.records'

export { isSessionDirty }
export type { CachedControlRender, EditorSession }

const MAX_HISTORY = 50
const MAX_HISTORY_CHARS = 4_000_000
const MAX_HISTORY_BYTES = 32 * 1024 * 1024
const MIN_HISTORY_KEEP = 5

interface BinarySnapshotInput {
  readonly bytes?: Uint8Array
  readonly sidecarText?: string | null
  readonly selectedPath?: string | null
}

interface TextSnapshotExtras {
  readonly sidecarText?: string | null
  readonly mountedAnimText?: string | null
}

export type SessionRegistry = ReturnType<typeof buildSessionRegistry>

export function normalizePathKey(filePath: string): string {
  if (filePath.trim().toLowerCase().startsWith('builtin://')) return filePath.trim().toLowerCase()
  const abs = resolve(filePath)
  return process.platform === 'win32' ? abs.toLowerCase() : abs
}

function entryCharCount(entry: HistoryEntry | undefined): number {
  if (!entry) return 0
  return (
    entry.text.length +
    (entry.sidecarText?.length ?? 0) +
    (entry.mountedAnim?.currentText.length ?? 0)
  )
}

function buildSnapshotEntry(s: EditorSession): HistoryEntry {
  return {
    text: s.currentText,
    ...(s.currentBytes ? { bytes: new Uint8Array(s.currentBytes) } : {}),
    sidecarText: s.sidecarCurrentText,
    mountedAnim: s.mountedAnim ? { ...s.mountedAnim } : null,
    selectedPath: s.selectedPath
  }
}

function restoreMountedAnimSnapshot(
  s: EditorSession,
  snap: MountedAnimBufferSnapshot | null | undefined
): void {
  if (!snap) {
    s.mountedAnim = null
    return
  }
  const sameFile =
    s.mountedAnim && normalizePathKey(s.mountedAnim.filePath) === normalizePathKey(snap.filePath)
  const savedText = sameFile && s.mountedAnim ? s.mountedAnim.savedText : snap.savedText
  s.mountedAnim = { ...snap, savedText }
}

function restoreHistoryTarget(s: EditorSession, target: HistoryEntry): void {
  s.currentText = target.text
  if (s.payloadKind === 'binary') {
    s.currentBytes = target.bytes ? new Uint8Array(target.bytes) : undefined
  }
  if ('sidecarText' in target) s.sidecarCurrentText = target.sidecarText
  if ('mountedAnim' in target) restoreMountedAnimSnapshot(s, target.mountedAnim)
  s.selectedPath = target.selectedPath
}

function stepHistory(s: EditorSession | undefined, dir: 'undo' | 'redo'): EditorSession | null {
  if (!s) return null
  const from = dir === 'undo' ? s.undoStack : s.redoStack
  const to = dir === 'undo' ? s.redoStack : s.undoStack
  const target = from.pop()
  if (!target) return null
  to.push(buildSnapshotEntry(s))
  restoreHistoryTarget(s, target)
  return s
}

function trimUndoStack(s: EditorSession): void {
  while (s.undoStack.length > MAX_HISTORY) s.undoStack.shift()
  if (s.payloadKind === 'binary') {
    let totalBytes = s.undoStack.reduce((sum, entry) => sum + (entry.bytes?.byteLength ?? 0), 0)
    while (s.undoStack.length > MIN_HISTORY_KEEP && totalBytes > MAX_HISTORY_BYTES) {
      totalBytes -= s.undoStack.shift()?.bytes?.byteLength ?? 0
    }
    return
  }
  let totalChars = s.undoStack.reduce((sum, entry) => sum + entryCharCount(entry), 0)
  while (s.undoStack.length > MIN_HISTORY_KEEP && totalChars > MAX_HISTORY_CHARS) {
    totalChars -= entryCharCount(s.undoStack.shift())
  }
}

function pushToSession(
  s: EditorSession | undefined,
  nextText: string,
  update: { readonly selectedPath: string | null; readonly extras?: TextSnapshotExtras }
): EditorSession | null {
  if (!s) return null
  s.undoStack.push(buildSnapshotEntry(s))
  trimUndoStack(s)
  s.redoStack.length = 0
  s.currentText = nextText
  s.selectedPath = update.selectedPath
  const { extras } = update
  if (extras?.sidecarText !== undefined) s.sidecarCurrentText = extras.sidecarText
  if (extras?.mountedAnimText !== undefined && extras.mountedAnimText !== null && s.mountedAnim) {
    s.mountedAnim.currentText = extras.mountedAnimText
  }
  return s
}

function pushBinaryToSession(
  s: EditorSession | undefined,
  input: BinarySnapshotInput
): EditorSession | null {
  if (!s) return null
  s.undoStack.push(buildSnapshotEntry(s))
  trimUndoStack(s)
  s.redoStack.length = 0
  if (input.bytes !== undefined) s.currentBytes = new Uint8Array(input.bytes)
  if (input.sidecarText !== undefined) s.sidecarCurrentText = input.sidecarText
  if (input.selectedPath !== undefined) s.selectedPath = input.selectedPath
  return s
}

function resetSessionText(s: EditorSession | undefined, text: string, clearHistory: boolean): void {
  if (!s) return
  s.savedText = text
  s.currentText = text
  s.externalChanged = false
  if (clearHistory) {
    s.undoStack.length = 0
    s.redoStack.length = 0
    s.draft = null
  }
}

function resetSessionBinary(
  s: EditorSession | undefined,
  opts: {
    readonly bytes?: Uint8Array
    readonly sidecarText?: string | null
    readonly clearHistory: boolean
  }
): void {
  if (!s) return
  if (opts.bytes !== undefined) {
    s.savedBytes = new Uint8Array(opts.bytes)
    s.currentBytes = new Uint8Array(opts.bytes)
  }
  if (opts.sidecarText !== undefined) {
    s.sidecarSavedText = opts.sidecarText
    s.sidecarCurrentText = opts.sidecarText
  }
  s.externalChanged = false
  if (opts.clearHistory) {
    s.undoStack.length = 0
    s.redoStack.length = 0
    s.draft = null
  }
}

function rollbackToCheckpoint(
  s: EditorSession | undefined,
  checkpointId: string
): EditorSession | null {
  if (!s) return null
  const target = s.checkpoints.find((c) => c.id === checkpointId)
  if (!target) return null
  if (s.payloadKind === 'binary') {
    const pushed = pushBinaryToSession(s, {
      ...(target.bytes ? { bytes: target.bytes } : {}),
      selectedPath: target.selectedPath
    })
    if (pushed && 'sidecarText' in target) pushed.sidecarCurrentText = target.sidecarText
    return pushed
  }
  const pushed = pushToSession(s, target.text, { selectedPath: target.selectedPath })
  if (pushed) {
    if ('sidecarText' in target) pushed.sidecarCurrentText = target.sidecarText
    if ('mountedAnim' in target) restoreMountedAnimSnapshot(pushed, target.mountedAnim)
  }
  return pushed
}

function enqueueSerial<T>(
  queues: Map<string, Promise<unknown>>,
  tabId: string,
  task: () => Promise<T>
): Promise<T> {
  const prev = queues.get(tabId) ?? Promise.resolve()
  const next = prev.then(task, task)
  queues.set(
    tabId,
    next.then(
      () => undefined,
      () => undefined
    )
  )
  return next
}

function setMountedAnimState(
  s: EditorSession | undefined,
  snapshot: MountedAnimBufferSnapshot | null
): EditorSession | null {
  if (!s) return null
  s.mountedAnim = snapshot ? { ...snapshot, filePath: resolve(snapshot.filePath) } : null
  return s
}

function setMountedAnimSaved(s: EditorSession | undefined, text: string): EditorSession | null {
  if (!s?.mountedAnim) return null
  s.mountedAnim.savedText = text
  s.mountedAnim.currentText = text
  return s
}

function buildSessionExtrasOps(byId: Map<string, EditorSession>) {
  return {
    createCheckpoint: (tabId: string, label?: string) => addCheckpoint(byId.get(tabId), label),
    listCheckpoints: (tabId: string) => listCheckpointsOf(byId.get(tabId)),
    restoreCheckpoint: (tabId: string, checkpointId: string) =>
      rollbackToCheckpoint(byId.get(tabId), checkpointId),
    ensureDraft: (tabId: string, label?: string) => ensureSessionDraft(byId.get(tabId), label),
    updateDraft(tabId: string, nextText: string, nextSelected: string | null) {
      const draft = ensureSessionDraft(byId.get(tabId))
      if (!draft) return null
      draft.text = nextText
      draft.selectedPath = nextSelected
      return draft
    },
    applyDraft(tabId: string) {
      const s = byId.get(tabId)
      if (!s?.draft) return null
      const { text, selectedPath } = s.draft
      s.draft = null
      return pushToSession(s, text, { selectedPath })
    },
    discardDraft(tabId: string) {
      const s = byId.get(tabId)
      if (!s?.draft) return false
      s.draft = null
      return true
    },
    upsertMockup: (tabId: string, mockup: EditorDesignMockup) =>
      upsertSessionMockup(byId.get(tabId), mockup),
    listMockups: (tabId: string) => (byId.get(tabId)?.mockups ?? []).map(summarizeMockup),
    getMockup: (tabId: string, mockupId: string) =>
      byId.get(tabId)?.mockups.find((m) => m.id === mockupId) ?? null,
    deleteMockup: (tabId: string, mockupId: string) =>
      deleteSessionMockup(byId.get(tabId), mockupId)
  }
}

const scopedPathKey = (projectId: string, pathKey: string): string => `${projectId}::${pathKey}`

function findSessionByFile(opts: {
  readonly byId: Map<string, EditorSession>
  readonly byPath: Map<string, string>
  readonly filePath: string
  readonly projectId?: string
}): EditorSession | undefined {
  const pathKey = normalizePathKey(opts.filePath)
  if (opts.projectId) {
    const id = opts.byPath.get(scopedPathKey(opts.projectId, pathKey))
    return id ? opts.byId.get(id) : undefined
  }
  for (const s of opts.byId.values()) {
    if (s.pathKey === pathKey) return s
  }
  return undefined
}

function buildSnapshotWriters(byId: Map<string, EditorSession>) {
  return {
    pushSnapshot: (tabId: string, nextText: string, nextSelected: string | null) =>
      pushToSession(byId.get(tabId), nextText, { selectedPath: nextSelected }),
    pushModelAnimSnapshot: (
      tabId: string,
      update: {
        readonly text: string
        readonly selectedPath: string | null
        readonly extras?: TextSnapshotExtras
      }
    ) =>
      pushToSession(byId.get(tabId), update.text, {
        selectedPath: update.selectedPath,
        extras: update.extras
      }),
    pushBinarySnapshot: (tabId: string, input: BinarySnapshotInput) =>
      pushBinaryToSession(byId.get(tabId), input)
  }
}

function buildSessionRegistry() {
  const byId = new Map<string, EditorSession>()
  const byPath = new Map<string, string>()
  const queues = new Map<string, Promise<unknown>>()
  const findByFile = (filePath: string, projectId?: string) =>
    findSessionByFile({ byId, byPath, filePath, projectId })
  return {
    ...buildSessionExtrasOps(byId),
    ...buildSnapshotWriters(byId),
    openOrGet(input: OpenSessionInput) {
      const existing = findByFile(input.filePath, input.projectId)
      if (existing) return existing
      const pathKey = normalizePathKey(input.filePath)
      const session = createSessionRecord(input, pathKey)
      byId.set(session.tabId, session)
      byPath.set(scopedPathKey(input.projectId, pathKey), session.tabId)
      return session
    },
    get: (tabId: string) => byId.get(tabId),
    findByFile,
    all: () => [...byId.values()],
    remove(tabId: string) {
      const s = byId.get(tabId)
      if (!s) return false
      byId.delete(tabId)
      byPath.delete(scopedPathKey(s.projectId, s.pathKey))
      return queues.delete(tabId) || true
    },
    undo: (tabId: string) => stepHistory(byId.get(tabId), 'undo'),
    redo: (tabId: string) => stepHistory(byId.get(tabId), 'redo'),
    markSaved: (tabId: string, text: string) => resetSessionText(byId.get(tabId), text, false),
    markBinarySaved: (tabId: string, bytes?: Uint8Array, sidecarText?: string | null) =>
      resetSessionBinary(byId.get(tabId), { bytes, sidecarText, clearHistory: false }),
    syncMountedAnim: (tabId: string, snapshot: MountedAnimBufferSnapshot | null) =>
      setMountedAnimState(byId.get(tabId), snapshot),
    markMountedAnimSaved: (tabId: string, text: string) =>
      setMountedAnimSaved(byId.get(tabId), text),
    reloadText: (tabId: string, text: string) => resetSessionText(byId.get(tabId), text, true),
    reloadBinary: (tabId: string, bytes?: Uint8Array, sidecarText?: string | null) =>
      resetSessionBinary(byId.get(tabId), { bytes, sidecarText, clearHistory: true }),
    markExternalChange(filePath: string) {
      const s = findByFile(filePath)
      if (!s) return null
      s.externalChanged = true
      return s
    },
    summaryOf: summaryOfSession,
    serial: <T>(tabId: string, task: () => Promise<T>) => enqueueSerial(queues, tabId, task)
  }
}

export function createSessionRegistry(): SessionRegistry {
  return buildSessionRegistry()
}
