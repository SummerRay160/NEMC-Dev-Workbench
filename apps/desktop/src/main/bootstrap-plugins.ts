/** 组合根的插件部分：自定义协议、隔离网络、Sidecar、独立工具窗口与插件主模块装配。 */
import type { ProjectSnapshot } from '@workbench/plugin-contract'
import { isOk, type Result } from '@workbench/shared'
import { app } from 'electron'
import type { FileDialogs } from './infra/file-dialogs'
import type { Logger } from './infra/logger'
import { createPluginNet } from './infra/plugin-net'
import { createPluginSidecarHost } from './infra/plugin-sidecar'
import { createPluginWorkerHost } from './infra/plugin-worker-host'
import type { Publish } from './ipc/events'
import { createPluginsModule, type PluginsDeps, type PluginsModule } from './modules/plugins'
import type { ProjectsService } from './modules/projects'
import type { TestingControl } from './modules/testing'
import type { RendererEntry } from './windows/main-window'
import { createPluginProtocols } from './windows/plugin-protocol'
import { createPluginWindows } from './windows/plugin-window'

export interface PluginsBootstrapPorts {
  readonly entry: RendererEntry
  readonly storageRoot: () => Promise<Result<string>>
  readonly userDataDir: string
  readonly dialogs: FileDialogs
  readonly projects: () => ProjectsService
  readonly testing: () => TestingControl
  readonly githubToken: () => Promise<string | null>
  readonly mcdkVersion: () => Promise<string | null>
  readonly devpackVersion: () => Promise<string | null>
  readonly mcpPermissions?: () => Promise<Readonly<Record<string, 'allow' | 'ask' | 'deny'>>>
  readonly publish: Publish
  readonly onPluginsChanged: () => void
  readonly logger: Logger
}

export interface PluginsBootstrapResult {
  readonly plugins: PluginsModule
  readonly registerHandlers: () => void
  readonly isTrustedPluginOrigin: (origin: string) => boolean
  readonly closeWindows: () => void
}

type QuickSnap = Extract<
  Awaited<ReturnType<ProjectsService['quickPacksOf']>>,
  { readonly kind: 'ok' }
>['value']

function toPluginProjectSnapshot(quick: QuickSnap): ProjectSnapshot {
  return {
    id: quick.id,
    name: quick.name,
    kind: quick.kind,
    dir: quick.dir,
    behaviorPackDirs: quick.behaviorPackDirs,
    resourcePackDirs: quick.resourcePackDirs,
    worldDir: quick.worldDir,
    ...(quick.version !== undefined ? { version: quick.version } : {}),
    ...(quick.packKinds !== undefined ? { packKinds: quick.packKinds } : {}),
    ...(quick.coverPreset !== undefined ? { coverPreset: quick.coverPreset } : {}),
    ...(quick.health !== undefined ? { health: quick.health } : {})
  }
}

function createProjectsPort(getProjects: () => ProjectsService): PluginsDeps['projects'] {
  return {
    async getSnapshot(projectId: string) {
      const res = await getProjects().quickPacksOf(projectId)
      return isOk(res) ? toPluginProjectSnapshot(res.value) : null
    },
    async listSnapshots() {
      const res = await getProjects().listQuickSnapshots()
      return isOk(res) ? res.value.map(toPluginProjectSnapshot) : []
    }
  }
}

function createProtocolBridge(logger: Logger) {
  const raw = createPluginProtocols({ logger })
  let trustedPluginIds = new Set<string>()
  const protocols: PluginsDeps['protocols'] = {
    setPluginRoots(roots) {
      const keys = roots instanceof Map ? [...roots.keys()] : Object.keys(roots)
      trustedPluginIds = new Set(keys.map((id) => id.toLowerCase()))
      raw.setPluginRoots(roots)
    },
    setIconRoots: (roots) => raw.setIconRoots(roots),
    setPreviewIconRoot: (previewId, rootDir) => raw.setPreviewIconRoot(previewId, rootDir),
    setIconCacheDir: (dir) => raw.setIconCacheDir(dir),
    registerMediaArtifact: (input) => raw.registerMediaArtifact(input),
    revokeMediaArtifacts: (filter) => raw.revokeMediaArtifacts(filter)
  }
  const isTrustedPluginOrigin = (origin: string): boolean => {
    try {
      const parsed = new URL(origin)
      return (
        parsed.protocol === 'nw-plugin:' &&
        parsed.port === '' &&
        trustedPluginIds.has(parsed.hostname.toLowerCase())
      )
    } catch {
      return false
    }
  }
  return { protocols, registerHandlers: () => raw.registerHandlers(), isTrustedPluginOrigin }
}

export function createPluginsBootstrap(p: PluginsBootstrapPorts): PluginsBootstrapResult {
  const { protocols, registerHandlers, isTrustedPluginOrigin } = createProtocolBridge(p.logger)
  let onPluginWindowClosed: (pluginId: string, viewId: string) => void = () => undefined
  const pluginWindows = createPluginWindows(p.entry, {
    isTrustedPluginOrigin,
    onWindowClosed: (pluginId, viewId) => onPluginWindowClosed(pluginId, viewId)
  })
  const plugins = createPluginsModule({
    createWorkerHost: (callbacks) => createPluginWorkerHost({ logger: p.logger, ...callbacks }),
    net: createPluginNet({ getToken: p.githubToken }),
    sidecar: createPluginSidecarHost({ logger: p.logger }),
    protocols,
    githubToken: p.githubToken,
    testing: {
      listInstances: () => p.testing().listInstances(),
      callMcdkTool: (id, tool, args) => p.testing().callMcdkTool(id, tool, args),
      executeMcdkCode: (id, side, code) => p.testing().executeMcdkCode(id, side, code),
      isDllInUse: (dllPath) => p.testing().isDllInUse(dllPath)
    },
    projects: createProjectsPort(p.projects),
    dialogs: {
      chooseArchive: () =>
        p.dialogs.choosePath({
          title: 'pluginArchive',
          kind: 'file',
          extensions: ['nwplugin', 'zip']
        }),
      chooseDevDir: () => p.dialogs.choosePath({ title: 'pluginDevDir', kind: 'directory' })
    },
    openToolWindow: (pluginId, viewId, projectId) =>
      pluginWindows.open({ pluginId, viewId, projectId }),
    closePluginWindows: (pluginId) => pluginWindows.closeForPlugin(pluginId),
    publish: p.publish,
    onPluginsChanged: p.onPluginsChanged,
    storageRoot: p.storageRoot,
    userDataDir: p.userDataDir,
    logger: p.logger,
    appVersion: app.getVersion(),
    platform: process.platform,
    mcdkVersion: p.mcdkVersion,
    devpackVersion: p.devpackVersion,
    mcpPermissions: p.mcpPermissions
  })
  onPluginWindowClosed = (pluginId, viewId) => {
    void plugins.service.panelClose({ pluginId, viewId })
  }
  return {
    plugins,
    registerHandlers,
    isTrustedPluginOrigin,
    closeWindows: () => pluginWindows.closeAll()
  }
}
