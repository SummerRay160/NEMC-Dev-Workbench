/** 反向挂载动作缓冲向主进程的防抖增量同步与定时器清理。 */
import type { Ref } from 'vue'
import { studioEditorApi } from '../../../studio-editor-api'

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
}

function clearMountedSyncTimer(st: MountedSyncTargetState): void {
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
