/** 反向挂载动作缓冲向主进程的防抖增量同步、快照水合与独立撤销重做辅助。 */
import {
  decodeBedrockAnimation,
  encodeBedrockAnimation,
  type AnimationClip,
  type AnimationController
} from '@workbench/mc-model-anim-engine'
import type { ComputedRef, Ref } from 'vue'
import type { MountedAnimBufferSnapshot } from '../../../../../../../../shared/dto/studio-editor'
import { studioEditorApi } from '../../../../studio-editor-api'
import type { TimelinePlaybackState } from '../../rendering/types'

export interface MountedSyncTargetState {
  readonly opts: { readonly tabId: Ref<string> }
  readonly hasTarget: { readonly value: boolean }
  readonly targetFilePath: Ref<string | null>
  readonly targetRelativePath: Ref<string | null>
  readonly savedText: Ref<string>
  readonly currentText: Ref<string>
  lastSyncedText: string | null
  lastSyncedSavedText: string | null
  lastSyncedPath: string | null
  syncTimer: ReturnType<typeof setTimeout> | null
  pendingSyncTabId: string | null
  mountSeq?: number
}

export interface MountedFullTargetState extends MountedSyncTargetState {
  readonly opts: {
    readonly tabId: Ref<string>
    readonly getTimeline: () => TimelinePlaybackState
    readonly updateTimeline: (patch: Partial<TimelinePlaybackState>) => void
  }
  readonly mountedKind: Ref<'none' | 'animation' | 'controller'>
  readonly hasTarget: ComputedRef<boolean>
  readonly formatVersion: Ref<string>
  readonly clips: Ref<readonly AnimationClip[]>
  readonly controllers: Ref<readonly AnimationController[]>
  readonly shortNameBindings: Ref<Readonly<Record<string, string>>>
  readonly hasPendingUnsavedEdits: Ref<boolean>
  readonly undoStack: Ref<readonly string[]>
  readonly redoStack: Ref<readonly string[]>
  readonly localClipUndo: Ref<readonly (readonly AnimationClip[])[]>
  readonly localClipRedo: Ref<readonly (readonly AnimationClip[])[]>
}

const MAX_UNDO_HISTORY = 100

export function clearMountedSyncTimer(st: MountedSyncTargetState): void {
  if (st.syncTimer) {
    clearTimeout(st.syncTimer)
    st.syncTimer = null
  }
  st.pendingSyncTabId = null
}

function readSyncValues(st: MountedSyncTargetState) {
  return {
    path: st.hasTarget.value ? st.targetFilePath.value : null,
    text: st.hasTarget.value ? st.currentText.value : null,
    saved: st.hasTarget.value ? st.savedText.value : null
  }
}

export function syncTimelineForClips(
  clips: readonly AnimationClip[],
  getTimeline: () => TimelinePlaybackState,
  updateTimeline: (patch: Partial<TimelinePlaybackState>) => void
): void {
  const first = clips[0]
  if (!first) return
  const tl = getTimeline()
  const missingCurrent = !tl.clipId || !clips.some((c) => c.id === tl.clipId)
  if (missingCurrent) {
    updateTimeline({ clipId: first.id, duration: Math.max(0.1, first.length || 2) })
  }
}

export async function syncMainBufferIfChanged(
  st: MountedSyncTargetState,
  forceSavedSync = false,
  explicitTabId?: string
): Promise<void> {
  clearMountedSyncTimer(st)
  const cur = readSyncValues(st)
  const unchanged =
    cur.text === st.lastSyncedText &&
    cur.saved === st.lastSyncedSavedText &&
    cur.path === st.lastSyncedPath
  if (!forceSavedSync && unchanged) return
  st.lastSyncedText = cur.text
  st.lastSyncedSavedText = cur.saved
  st.lastSyncedPath = cur.path
  const rel = st.targetRelativePath.value
  const snapshot =
    st.hasTarget.value && cur.path && rel
      ? {
          filePath: cur.path,
          relativePath: rel,
          savedText: st.savedText.value,
          currentText: st.currentText.value
        }
      : null
  await studioEditorApi.syncMountedAnim({
    tabId: explicitTabId ?? st.opts.tabId.value,
    mountedAnim: snapshot
  })
}

export function scheduleSyncMainBuffer(st: MountedSyncTargetState): void {
  clearMountedSyncTimer(st)
  const scheduledTabId = st.opts.tabId.value
  st.pendingSyncTabId = scheduledTabId
  st.syncTimer = setTimeout(() => {
    st.syncTimer = null
    st.pendingSyncTabId = null
    void syncMainBufferIfChanged(st, false, scheduledTabId)
  }, 120)
}

export function hydrateMountedSnapshot(
  st: MountedFullTargetState,
  snap: MountedAnimBufferSnapshot,
  formatVersion: string
): void {
  clearMountedSyncTimer(st)
  st.mountSeq = (st.mountSeq ?? 0) + 1
  const decoded = decodeBedrockAnimation(snap.currentText)
  st.mountedKind.value = 'animation'
  st.targetFilePath.value = snap.filePath
  st.targetRelativePath.value = snap.relativePath
  st.savedText.value = snap.savedText
  st.currentText.value = snap.currentText
  st.formatVersion.value = formatVersion
  st.clips.value = decoded.animations
  st.controllers.value = []
  st.shortNameBindings.value = {}
  st.undoStack.value = []
  st.redoStack.value = []
  st.localClipUndo.value = []
  st.localClipRedo.value = []
  st.hasPendingUnsavedEdits.value = false
  st.lastSyncedText = snap.currentText
  st.lastSyncedSavedText = snap.savedText
  st.lastSyncedPath = snap.filePath
  syncTimelineForClips(decoded.animations, st.opts.getTimeline, st.opts.updateTimeline)
}

const encodeMounted = (st: MountedFullTargetState, nextClips: readonly AnimationClip[]): string =>
  encodeBedrockAnimation(nextClips, {
    preserveJsonc: true,
    rawText: st.currentText.value,
    formatVersion: st.formatVersion.value
  }).text

export function commitMountedClips(
  st: MountedFullTargetState,
  nextClips: readonly AnimationClip[]
): void {
  if (!st.hasTarget.value || !st.targetFilePath.value) {
    if (st.mountedKind.value === 'none') {
      st.localClipUndo.value = [
        ...st.localClipUndo.value.slice(-(MAX_UNDO_HISTORY - 1)),
        st.clips.value
      ]
      st.localClipRedo.value = []
    }
    st.clips.value = nextClips
    st.hasPendingUnsavedEdits.value = true
    return
  }
  st.clips.value = nextClips
  const nextText = encodeMounted(st, nextClips)
  if (nextText === st.currentText.value) return
  st.undoStack.value = [...st.undoStack.value.slice(-(MAX_UNDO_HISTORY - 1)), st.currentText.value]
  st.redoStack.value = []
  st.currentText.value = nextText
  scheduleSyncMainBuffer(st)
}

function stepLocalClipHistory(st: MountedFullTargetState, dir: 'undo' | 'redo'): void {
  const source = dir === 'undo' ? st.localClipUndo.value : st.localClipRedo.value
  const targetClips = source.at(-1)
  if (!targetClips) return
  if (dir === 'undo') {
    st.localClipUndo.value = source.slice(0, -1)
    st.localClipRedo.value = [...st.localClipRedo.value, st.clips.value]
  } else {
    st.localClipRedo.value = source.slice(0, -1)
    st.localClipUndo.value = [...st.localClipUndo.value, st.clips.value]
  }
  st.clips.value = targetClips
  st.hasPendingUnsavedEdits.value = st.localClipUndo.value.length > 0
  syncTimelineForClips(targetClips, st.opts.getTimeline, st.opts.updateTimeline)
}

export function stepMountedHistory(st: MountedFullTargetState, dir: 'undo' | 'redo'): void {
  if (!st.hasTarget.value) {
    if (st.mountedKind.value === 'none') stepLocalClipHistory(st, dir)
    return
  }
  const source = dir === 'undo' ? st.undoStack.value : st.redoStack.value
  const targetText = source.at(-1)
  if (targetText === undefined) return
  if (dir === 'undo') {
    st.undoStack.value = source.slice(0, -1)
    st.redoStack.value = [...st.redoStack.value, st.currentText.value]
  } else {
    st.redoStack.value = source.slice(0, -1)
    st.undoStack.value = [...st.undoStack.value, st.currentText.value]
  }
  st.currentText.value = targetText
  st.clips.value = decodeBedrockAnimation(targetText).animations
  scheduleSyncMainBuffer(st)
}

export function applyExternalClipsToMounted(
  st: MountedFullTargetState,
  nextClips: readonly AnimationClip[],
  opts?: { readonly pushUndo?: boolean }
): void {
  if (!st.hasTarget.value) return
  const nextText = encodeMounted(st, nextClips)
  if (nextText === st.currentText.value) return
  if (opts?.pushUndo !== false) {
    st.undoStack.value = [
      ...st.undoStack.value.slice(-(MAX_UNDO_HISTORY - 1)),
      st.currentText.value
    ]
    st.redoStack.value = []
  }
  st.clips.value = nextClips
  st.currentText.value = nextText
  syncTimelineForClips(nextClips, st.opts.getTimeline, st.opts.updateTimeline)
  st.lastSyncedText = nextText
  st.lastSyncedSavedText = st.savedText.value
  st.lastSyncedPath = st.targetFilePath.value
}
