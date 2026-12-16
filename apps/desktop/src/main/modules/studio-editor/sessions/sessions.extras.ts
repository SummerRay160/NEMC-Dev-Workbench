/** 会话扩展状态操作：检查点、独立草稿提案、视觉设计稿与字节/文本原子写盘辅助。 */
import { randomBytes } from 'node:crypto'
import { mkdir, rename, rm, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import type {
  EditorCheckpointSummary,
  EditorDesignMockup,
  EditorDesignMockupSummary,
  MountedAnimBufferSnapshot
} from '../../../../shared/dto/studio-editor'

const MAX_CHECKPOINTS = 20
const MAX_CHECKPOINT_CHARS = 4_000_000
const MAX_CHECKPOINT_BYTES = 32 * 1024 * 1024
const MAX_MOCKUPS = 12
const BUSY_CODES = new Set(['EPERM', 'EACCES', 'EBUSY'])
const RETRY_MS = [10, 20, 40, 80, 160]

let binTempSerial = 0

export interface HistoryEntry {
  readonly text: string
  readonly bytes?: Uint8Array
  readonly sidecarText?: string | null
  readonly mountedAnim?: MountedAnimBufferSnapshot | null
  readonly selectedPath: string | null
}

export interface EditorCheckpoint {
  readonly id: string
  readonly label: string
  readonly createdAt: number
  readonly text: string
  readonly bytes?: Uint8Array
  readonly sidecarText?: string | null
  readonly mountedAnim?: MountedAnimBufferSnapshot | null
  readonly selectedPath: string | null
}

export interface EditorDraftState {
  readonly id: string
  readonly label: string
  readonly createdAt: number
  readonly baseText: string
  text: string
  selectedPath: string | null
}

export interface SessionStateLike {
  readonly payloadKind: 'text' | 'binary'
  currentText: string
  currentBytes?: Uint8Array
  sidecarCurrentText?: string | null
  mountedAnim?: MountedAnimBufferSnapshot | null
  selectedPath: string | null
  draft: EditorDraftState | null
  readonly checkpoints: EditorCheckpoint[]
  readonly mockups: EditorDesignMockup[]
}

export function bytesEqual(a?: Uint8Array, b?: Uint8Array): boolean {
  if (a === b) return true
  if (!a || !b || a.byteLength !== b.byteLength) return false
  for (let i = 0; i < a.byteLength; i++) {
    if (a[i] !== b[i]) return false
  }
  return true
}

async function renameRetrying(from: string, to: string): Promise<void> {
  for (const wait of [...RETRY_MS, -1]) {
    try {
      await rename(from, to)
      return
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code ?? ''
      if (wait < 0 || !BUSY_CODES.has(code)) throw error
      await new Promise((resolve) => setTimeout(resolve, wait))
    }
  }
}

/** 原子写入二进制字节流：先落临时文件再改名，遇到 Windows 短暂句柄占用时自动退避重试。 */
export async function writeBytesAtomically(file: string, bytes: Uint8Array): Promise<void> {
  await mkdir(dirname(file), { recursive: true })
  const temp = `${file}.${process.pid}-b${++binTempSerial}.tmp`
  await writeFile(temp, bytes)
  try {
    await renameRetrying(temp, file)
  } catch (error) {
    await rm(temp, { force: true }).catch(() => undefined)
    throw error
  }
}

export function ensureSessionDraft(
  s: SessionStateLike | undefined,
  label?: string
): EditorDraftState | null {
  if (!s) return null
  if (!s.draft) {
    s.draft = {
      id: `dr_${randomBytes(4).toString('hex')}`,
      label: label?.trim() || 'Agent Draft',
      createdAt: Date.now(),
      baseText: s.currentText,
      text: s.currentText,
      selectedPath: s.selectedPath
    }
  }
  return s.draft
}

export function summarizeMockup(m: EditorDesignMockup): EditorDesignMockupSummary {
  return {
    id: m.id,
    tabId: m.tabId,
    variantId: m.variantId,
    title: m.title,
    width: m.width,
    height: m.height,
    notes: m.notes,
    controlCount: m.controlCount,
    packAssetCount: m.packAssetCount,
    warningCount: m.warningCount,
    createdAt: m.createdAt,
    updatedAt: m.updatedAt
  }
}

export function upsertSessionMockup(
  s: SessionStateLike | undefined,
  mockup: EditorDesignMockup
): EditorDesignMockup | null {
  if (!s) return null
  const idx = s.mockups.findIndex((m) => m.variantId === mockup.variantId)
  const prev = idx >= 0 ? s.mockups[idx] : undefined
  if (prev) {
    const merged: EditorDesignMockup = { ...mockup, id: prev.id, createdAt: prev.createdAt }
    s.mockups[idx] = merged
    return merged
  }
  s.mockups.push(mockup)
  while (s.mockups.length > MAX_MOCKUPS) s.mockups.shift()
  return mockup
}

export function deleteSessionMockup(s: SessionStateLike | undefined, mockupId: string): boolean {
  if (!s) return false
  const idx = s.mockups.findIndex((m) => m.id === mockupId)
  if (idx < 0) return false
  s.mockups.splice(idx, 1)
  return true
}

function checkpointChars(entry: EditorCheckpoint | undefined): number {
  if (!entry) return 0
  return (
    entry.text.length +
    (entry.sidecarText?.length ?? 0) +
    (entry.mountedAnim?.currentText.length ?? 0)
  )
}

function trimCheckpoints(checkpoints: EditorCheckpoint[]): void {
  while (checkpoints.length > MAX_CHECKPOINTS) checkpoints.shift()
  let totalChars = checkpoints.reduce((sum, entry) => sum + checkpointChars(entry), 0)
  let totalBytes = checkpoints.reduce((sum, entry) => sum + (entry.bytes?.byteLength ?? 0), 0)
  while (
    checkpoints.length > 1 &&
    (totalChars > MAX_CHECKPOINT_CHARS || totalBytes > MAX_CHECKPOINT_BYTES)
  ) {
    const dropped = checkpoints.shift()
    totalChars -= checkpointChars(dropped)
    totalBytes -= dropped?.bytes?.byteLength ?? 0
  }
}

export function addCheckpoint(
  s: SessionStateLike | undefined,
  label?: string
): EditorCheckpointSummary | null {
  if (!s) return null
  const cp: EditorCheckpoint = {
    id: `cp_${randomBytes(4).toString('hex')}`,
    label: label?.trim() || `checkpoint-${s.checkpoints.length + 1}`,
    createdAt: Date.now(),
    text: s.currentText,
    ...(s.currentBytes ? { bytes: new Uint8Array(s.currentBytes) } : {}),
    sidecarText: s.sidecarCurrentText,
    mountedAnim: s.mountedAnim ? { ...s.mountedAnim } : null,
    selectedPath: s.selectedPath
  }
  s.checkpoints.push(cp)
  trimCheckpoints(s.checkpoints)
  return { id: cp.id, label: cp.label, createdAt: cp.createdAt }
}

export function listCheckpointsOf(
  s: SessionStateLike | undefined
): readonly EditorCheckpointSummary[] {
  return (s?.checkpoints ?? []).map(({ id, label, createdAt }) => ({ id, label, createdAt }))
}
