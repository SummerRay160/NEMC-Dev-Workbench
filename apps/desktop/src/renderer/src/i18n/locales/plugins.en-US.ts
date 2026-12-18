/** 插件中心与插件宿主的界面文本：机器翻译，未经人工复审，不确定准确性。 */
import type pluginsZh from './plugins.zh-CN'

const plugins: typeof pluginsZh = {
  intro: 'Install and manage workbench plugins, sandboxed panels, and extended tools',
  runtimeBadge: 'Workers {active} / {max}',
  searchPlaceholder: 'Search plugins by name, ID, or description…',
  searchHints: {
    name: 'Search plugin name…',
    id: 'Search plugin ID…',
    desc: 'Search description…'
  },
  tabs: {
    installed: 'Installed ({n})',
    market: 'GitHub Market',
    sources: 'Install Sources'
  },
  actions: {
    refresh: 'Refresh',
    openWindow: 'Open in window',
    reload: 'Reload',
    rollback: 'Rollback version',
    uninstall: 'Uninstall',
    enableNow: 'Enable now'
  },
  empty: {
    title: 'No plugins installed yet',
    desc: 'Browse the GitHub Market or install from a repository, archive, or local dev folder.',
    browseMarket: 'Browse GitHub Market',
    addSource: 'Add install source',
    searchEmpty: 'No matching plugins'
  },
  attribution: {
    prefix: 'Plugin - {name}'
  },
  trust: {
    official: 'Official',
    verified: 'Verified',
    community: 'Community',
    local: 'Local Dev'
  },
  sourceKind: {
    market: 'GitHub Market',
    github: 'GitHub Repo',
    archive: 'Local Archive',
    devDir: 'Local Dev Folder'
  },
  tiers: {
    declarative: 'Declarative',
    worker: 'Isolated Worker',
    sidecar: 'Managed Sidecar'
  },
  risk: {
    low: 'Low risk',
    medium: 'Medium risk',
    high: 'High risk'
  },
  states: {
    discovered: 'Discovered',
    invalid: 'Invalid',
    incompatible: 'Incompatible',
    staged: 'Staged',
    pending_consent: 'Pending consent',
    installed_disabled: 'Disabled',
    enabled_dormant: 'Enabled (idle)',
    activating: 'Activating',
    active: 'Active',
    deactivating: 'Stopping',
    upgrading: 'Upgrading',
    faulted: 'Faulted'
  },
  tasks: {
    runningCount: '{n} task(s) running',
    failedCount: '{n} task(s) failed',
    percent: '{pct}%',
    popoverTitle: 'Plugin tasks',
    noDetail: 'Working',
    openPanel: 'Open plugin panel',
    cancel: 'Cancel task',
    dismiss: 'Dismiss',
    clearFailed: 'Clear failed',
    status: {
      running: 'Running',
      completed: 'Completed',
      failed: 'Failed',
      cancelled: 'Cancelled'
    }
  },
  logTail: {
    title: 'Output logs',
    follow: 'Follow latest logs',
    pauseFollow: 'Pause log follow',
    copy: 'Copy logs',
    copied: 'Copied {n} log lines',
    clear: 'Clear view',
    empty: 'No log output yet'
  },
  mediaPreview: {
    empty: 'No media artifact available',
    failed: 'Failed to load media'
  },
  declarative: {
    submit: 'Submit',
    fieldRequired: 'Please fill in "{label}"',
    loadFailed: 'Failed to load plugin view',
    renderError: 'Plugin view returned an error',
    emptyTitle: 'No view content provided yet',
    emptyDesc: 'Trigger a plugin action or refresh to update the view.'
  },
  sandbox: {
    invalidUrlTitle: 'Invalid sandbox URL',
    invalidUrlDesc: 'Sandbox views must point to a restricted path belonging to this plugin.'
  },
  market: {
    fetchedAt: 'Index updated: {time}',
    stale: 'Cached',
    staleTitle: 'Showing cached index',
    staleDesc: 'Could not reach GitHub for the latest index; showing cached entries instead.',
    refresh: 'Refresh market index',
    emptyTitle: 'No market entries found',
    emptyDesc: 'Refresh later or install directly via Install Sources.',
    install: 'Install',
    upgrade: 'Upgrade',
    reinstall: 'Reinstall',
    installedVer: 'Installed {ver}'
  },
  sources: {
    github: {
      title: 'Direct GitHub Repository',
      desc: 'Enter owner/repo to resolve release assets and verify SHA256.',
      repoPlaceholder: 'e.g. etrnex-studio/NEMC-Cinema',
      tagPlaceholder: 'Optional tag (leave empty for latest release)',
      action: 'Inspect and preview'
    },
    archive: {
      title: 'Local Plugin Archive',
      desc: 'Choose a local .nwplugin or .zip file to verify and install.',
      action: 'Choose archive'
    },
    devDir: {
      title: 'Local Dev Folder Sideload',
      desc: 'Link a local dev directory without copying for fast reload debugging.',
      action: 'Choose dev folder'
    }
  },
  install: {
    title: 'Install plugin',
    upgradeTitle: 'Upgrade plugin',
    incompatibleTitle: 'Plugin is incompatible with this environment',
    incompatibleDesc: 'Check the required plugin API version or platform constraints.',
    highRiskTitle: 'High-risk capabilities requested',
    highRiskDesc: 'This plugin requests elevated permissions; confirm you trust its source.',
    riskMcdkDll: 'Injects a native MCDK DLL into test instances.',
    riskSidecar: 'Spawns declared local sidecar executables.',
    riskExecuteCode: 'Executes debug code inside running test instances.',
    source: 'Source',
    sha256: 'SHA256',
    permissionsTitle: 'Requested permissions',
    noPermissions: 'No extra permissions requested',
    newlyAdded: 'New',
    versionUpgrade: '{from} -> {to}',
    installOnly: 'Install without enabling',
    installAndEnable: 'Confirm install & enable'
  },
  detail: {
    pickPrompt: 'Select a plugin on the left to view details or open its panel',
    author: 'Author',
    unknown: 'Unknown',
    tier: 'Runtime tier',
    id: 'Plugin ID',
    sourceKind: 'Source',
    devPath: 'Dev folder',
    memoryLimit: 'Memory limit',
    memoryMb: '{mb} MB',
    workerPid: 'Worker PID',
    previousVersion: 'Rollback version',
    commands: 'Commands',
    permissions: 'Granted permissions',
    mcpTools: 'MCP tools',
    faultTitle: 'Plugin faulted or tripped circuit breaker',
    faultFallback: 'Activation timed out or crashed repeatedly; try reloading or rolling back.',
    disabledPanelTitle: 'Plugin is disabled',
    disabledPanelDesc: 'Enable this plugin to render its panel and handle interactions.',
    tabs: {
      panel: 'Panel',
      overview: 'Overview & Permissions',
      logs: 'Logs'
    }
  },
  uninstall: {
    title: 'Uninstall plugin',
    confirm: 'Uninstall "{name}"? Active workers and sidecars will be stopped first.',
    removeData: 'Also remove plugin private data directory'
  },
  toast: {
    installedAndEnabled: 'Plugin installed and enabled',
    installed: 'Plugin installed (disabled)',
    enabled: 'Plugin enabled',
    disabled: 'Plugin disabled',
    reloaded: 'Plugin reloaded',
    rolledBack: 'Rolled back to previous version',
    uninstalled: 'Plugin uninstalled',
    commandRan: 'Command executed'
  },
  toolWindow: {
    title: 'Plugin tool window'
  },
  sidebarPage: {
    unavailableTitle: 'Plugin page unavailable',
    unavailableDesc:
      'This plugin is disabled, missing, or does not provide the requested sidebar view.',
    backToHub: 'Open Plugin Hub'
  },
  projectBridge: {
    permissionDeniedTitle: 'Missing project read permission',
    permissionDeniedDesc:
      'This plugin has not been granted fs:project-read permission to access workbench projects or assets.',
    projectMissing: 'Project not found ({projectId})'
  },
  projectPicker: {
    placeholder: 'Select a workbench project…',
    empty: 'No projects available'
  },
  projectCard: {
    version: 'v{version}',
    packBehavior: 'Behavior Pack',
    packResource: 'Resource Pack',
    noPacks: 'No packs',
    action: 'Open'
  },
  assetGrid: {
    allCategories: 'All',
    searchPlaceholder: 'Search file name or relative path…',
    emptyTitle: 'No matching project assets',
    emptyDesc: 'Adjust the category filter or search query and try again.',
    count: '{n} assets',
    packBehavior: 'Behavior',
    packResource: 'Resource',
    packProject: 'Project',
    categories: {
      textures: 'Textures',
      models: 'Models',
      animations: 'Animations',
      ui: 'UI',
      entities: 'Entities',
      items: 'Items',
      blocks: 'Blocks',
      scripts: 'Scripts',
      packs: 'Packs',
      other: 'Other'
    }
  }
}

export default plugins
