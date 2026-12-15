/** 资源库与本地项目的 IPC 调用；组件只经由这里访问主进程。 */
import type {
  AppearanceChange,
  CloneProgress,
  CreateProjectInput,
  ExportFormat,
  ImportChoiceInput,
  WorldChange,
  WorldSettingsInput,
  ImportProgress,
  ProjectInfoChange,
  ProjectPacksChange
} from '../../../../shared/dto/projects'
import type { ReviewProgress } from '../../../../shared/dto/review'
import type { ProjectCleanTarget } from '../../../../shared/dto/storage'
import type { TestLaunchInput, TestReloadKind } from '../../../../shared/dto/testing'
import { subscribe } from '../../ipc/client'
import { invoke } from '../../ipc/invoke'

/** 关联平台组件时只读上架列表的第一页。 */

export interface GithubRepoInput {
  readonly name: string
  readonly private: boolean
}

export const projectsApi = {
  overview: () => invoke('projects:overview', null),
  libraryConfirm: () => invoke('library:confirm', null),
  libraryChoose: () => invoke('library:choose', null),
  libraryOpen: () => invoke('library:open-folder', null),
  get: (id: string) => invoke('projects:get', { id }),
  peek: (id: string) => invoke('projects:peek', { id }),
  create: (input: CreateProjectInput) => invoke('projects:create', input),
  planRegister: () => invoke('projects:plan-register', null),
  register: (request: ImportChoiceInput) => invoke('projects:register', request),
  clone: (url: string) => invoke('projects:clone', { url }),
  cancelClone: () => invoke('projects:clone-cancel', null),
  onCloneProgress: (listener: (progress: CloneProgress) => void) =>
    subscribe('projects:clone-progress', listener),
  planArchive: (componentId: string | null) => invoke('projects:plan-archive', { componentId }),
  platformFetch: (componentId: string) => invoke('projects:platform-fetch', { componentId }),
  importArchive: (request: ImportChoiceInput) => invoke('projects:import-archive', request),
  mcstudioScan: (choose: boolean) => invoke('projects:mcstudio-scan', { choose }),
  mcstudioImport: (keys: string[], initGit: boolean) =>
    invoke('projects:mcstudio-import', { keys, initGit }),
  onImportProgress: (listener: (progress: ImportProgress) => void) =>
    subscribe('projects:import-progress', listener),
  onChanged: (listener: (event: { projectId: string | null }) => void) =>
    subscribe('projects:changed', listener),
  onTestingChanged: (listener: (event: { projectId: string }) => void) =>
    subscribe('testing:changed', listener),
  remove: (id: string) => invoke('projects:remove', { id }),
  deleteProject: (id: string, confirmName: string, stopRunning?: boolean) =>
    invoke('projects:delete', { id, confirmName, ...(stopRunning ? { stopRunning } : {}) }),
  relocate: (id: string) => invoke('projects:relocate', { id }),
  repair: (id: string) => invoke('projects:repair', { id }),
  openFolder: (id: string) => invoke('projects:open-folder', { id }),
  openEditor: (id: string) => invoke('projects:open-editor', { id }),
  openStudioEditor: (projectId: string) => invoke('studio-editor:open-project', { projectId }),
  gitInit: (id: string) => invoke('projects:git-init', { id }),
  gitCommit: (id: string, message: string) => invoke('projects:git-commit', { id, message }),
  gitPush: (id: string) => invoke('projects:git-push', { id }),
  githubPublish: (id: string, repo: GithubRepoInput) =>
    invoke('projects:github-publish', { id, name: repo.name, private: repo.private }),
  bind: (id: string, componentId: string, planId: string | null = null) =>
    invoke('projects:bind', { id, componentId, planId }),
  unbind: (id: string, componentId: string) => invoke('projects:unbind', { id, componentId }),
  gitDetect: () => invoke('git:detect', null),
  githubRepos: () => invoke('github:repos', null),
  devpacks: () => invoke('devpacks:overview', null),
  testingOverview: (projectId: string | null) => invoke('testing:overview', { projectId }),
  testingSave: (input: TestLaunchInput) => invoke('testing:save', input),
  testingLaunch: (input: TestLaunchInput) => invoke('testing:launch', input),
  testingStop: (saveId: string) => invoke('testing:stop', { saveId }),
  testingReload: (saveId: string, kind: TestReloadKind) =>
    invoke('testing:reload', { saveId, kind }),
  testingRemove: (saveId: string) => invoke('testing:remove', { saveId }),
  testingOpenWorld: (saveId: string) => invoke('testing:open-world', { saveId }),
  testingSnapshot: (saveId: string) => invoke('testing:snapshot', { saveId }),
  testingWriteBack: (saveId: string, confirmMutating?: boolean) =>
    invoke('testing:write-back', confirmMutating ? { saveId, confirmMutating } : { saveId }),
  testingRestore: (saveId: string, snapshotId: string) =>
    invoke('testing:restore', { saveId, snapshotId }),
  testingCopy: (saveId: string, suffix: string) => invoke('testing:copy', { saveId, suffix }),
  testingDebugConfig: (projectId: string) => invoke('testing:debug-config', { projectId }),
  logsHistory: (projectId: string) => invoke('logs:history', { projectId }),
  logsOpenHistory: (projectId: string, file: string) =>
    invoke('logs:open-history', { projectId, file }),
  logsOpenWindow: (sourceId: string | null) => invoke('logs:open-window', { sourceId }),
  storage: (projectId: string) => invoke('testing:storage', { projectId }),
  storageChoose: (projectId: string) => invoke('testing:storage-choose', { projectId }),
  storageReset: (projectId: string) => invoke('testing:storage-reset', { projectId }),
  storageClean: (projectId: string, target: ProjectCleanTarget) =>
    invoke('testing:storage-clean', { projectId, target }),
  storageOpen: (projectId: string) => invoke('testing:storage-open-folder', { projectId }),
  openExternal: (url: string) => invoke('app:open-external', { url }),
  appearance: (id: string, change: AppearanceChange) =>
    invoke('projects:appearance', { id, change }),
  updateInfo: (id: string, change: ProjectInfoChange) =>
    invoke('projects:update-info', { id, ...change }),
  rescanPacks: (id: string) => invoke('projects:rescan-packs', { id }),
  addPack: (id: string, input: { kind: 'behavior' | 'resource'; name: string; folder: string }) =>
    invoke('projects:pack-add', { id, ...input }),
  removePack: (id: string, path: string) => invoke('projects:pack-remove', { id, path }),
  syncPackLists: (id: string) => invoke('projects:pack-lists-sync', { id }),
  uuidPlan: (id: string, path: string) => invoke('projects:uuid-plan', { id, path }),
  regenerateUuids: (id: string, path: string, others: string[]) =>
    invoke('projects:uuid-regenerate', { id, path, others }),
  updateWorld: (id: string, change: WorldChange) =>
    invoke('projects:world-update', { id, ...change }),
  createWorld: (id: string, settings: WorldSettingsInput) =>
    invoke('projects:world-create', { id, settings }),
  setWorldIcon: (id: string, source: 'file' | 'cover') =>
    invoke('projects:world-icon', { id, source }),
  removeListEntry: (id: string, kind: 'behavior' | 'resource', uuid: string) =>
    invoke('projects:world-list-remove', { id, kind, uuid }),
  updatePacks: (id: string, change: ProjectPacksChange) =>
    invoke('projects:update-packs', { id, ...change }),
  setRemote: (id: string, url: string | null) => invoke('projects:set-remote', { id, url }),
  addPrerequisite: (id: string, target: string) => invoke('projects:relation-add', { id, target }),
  removePrerequisite: (id: string, target: string) =>
    invoke('projects:relation-remove', { id, target }),
  exportProject: (id: string, format: ExportFormat) => invoke('projects:export', { id, format }),
  setUuidPerComponent: (id: string, enabled: boolean) =>
    invoke('projects:uuid-per-component', { id, enabled }),
  setBindingUuids: (id: string, componentId: string, mode: 'source' | 'mapped') =>
    invoke('projects:binding-uuids', { id, componentId, mode }),
  reviewState: (projectId: string) => invoke('review:state', { projectId }),
  reviewStart: (projectId: string) => invoke('review:start', { projectId }),
  reviewCancel: (projectId: string) => invoke('review:cancel', { projectId }),
  reviewOpenFile: (projectId: string, projectFile: string, line: number | null) =>
    invoke('review:open-file', { projectId, projectFile, line }),
  onReviewProgress: (listener: (progress: ReviewProgress) => void) =>
    subscribe('review:progress', listener),
  pythonStatus: () => invoke('python-env:status', null)
}
