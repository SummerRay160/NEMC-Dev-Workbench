/** 组合根的编辑器部分：连接多窗口池、UtilityProcess 离线引擎、文件监听、项目与只读开发包路径。 */
import { resolve } from 'node:path'
import { isOk, ok, type Result } from '@workbench/shared'
import { createBlockbenchLauncher } from './infra/blockbench-launcher'
import { createEditorWorkerHost } from './infra/editor-worker-host'
import { createFileDialogs, createWindowFilePicker } from './infra/file-dialogs'
import { createFileWatcher } from './infra/file-watcher'
import { createHtmlPreviewCapturer } from './infra/html-preview-capture'
import type { Logger } from './infra/logger'
import { openPath, revealPath } from './infra/shell-paths'
import type { ProjectsService } from './modules/projects'
import {
  createStudioEditorModule,
  type ProjectEditorTarget,
  type StudioEditorDeps
} from './modules/studio-editor'
import { createEditorWindows } from './windows/editor-windows'
import type { RendererEntry } from './windows/main-window'

const MAX_EXTERNAL_MODEL_BYTES = 16 * 1024 * 1024
const MAX_PROJECT_AUDIO_BYTES = 16 * 1024 * 1024

export interface StudioEditorBootstrapPorts {
  readonly entry: RendererEntry
  readonly projects: ProjectsService
  readonly currentDevPackPath: () => Promise<string | null>
  readonly locale: () => Promise<string>
  readonly pluginSlots?: StudioEditorDeps['pluginSlots']
  readonly onWindowClosed?: (windowId: string) => void
  readonly logger: Logger
}

export function createStudioEditor(p: StudioEditorBootstrapPorts) {
  async function projectOf(projectId: string): Promise<Result<ProjectEditorTarget>> {
    const res = await p.projects.packsOf(projectId)
    if (!isOk(res)) return res
    const packs = res.value.packs.map((pack) => ({
      kind: pack.kind,
      path: resolve(res.value.dir, pack.path),
      name: pack.name
    }))
    return ok({ id: projectId, name: res.value.name, dir: res.value.dir, packs })
  }

  const windows = createEditorWindows(p.entry)
  const pickWindowFile = createWindowFilePicker(p.locale)
  const blockbench = createBlockbenchLauncher()

  return createStudioEditorModule({
    windows,
    worker: createEditorWorkerHost(p.logger),
    watcher: createFileWatcher(),
    projectOf,
    currentDevPackPath: p.currentDevPackPath,
    openPath,
    revealPath,
    openInBlockbench: blockbench.openFile,
    pickExternalPreviewModel: (windowId) =>
      pickWindowFile({
        parent: windows.getWindow?.(windowId),
        title: 'externalPreviewModel',
        filterName: 'Minecraft Model (*.geo.json, *.bbmodel)',
        extensions: ['json', 'bbmodel'],
        allowedSuffixes: ['.geo.json', '.bbmodel'],
        maxBytes: MAX_EXTERNAL_MODEL_BYTES,
        unsupportedCode: 'editor_external_model_unsupported',
        invalidCode: 'editor_external_model_invalid'
      }),
    pickAudioFile: (windowId) =>
      createFileDialogs(
        () => (windowId ? windows.getWindow?.(windowId) : undefined),
        p.locale
      ).pick({
        title: 'importProjectAudio',
        extensions: ['ogg', 'wav', 'mp3'],
        maxBytes: MAX_PROJECT_AUDIO_BYTES
      }),
    captureHtmlPreview: createHtmlPreviewCapturer(),
    pluginSlots: p.pluginSlots,
    onWindowClosed: p.onWindowClosed,
    logger: p.logger
  })
}
