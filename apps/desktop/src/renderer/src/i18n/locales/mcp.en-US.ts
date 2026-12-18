/** MCP 服务的界面文本：机器翻译，未经人工复审，不确定准确性。 */
import toolNames from './mcp-tools.en-US'

export default {
  server: {
    title: 'MCP server',
    help: 'Lets agents use the workbench over MCP: local projects, test saves and debugging of the running game, developer platform data, and online search of the developer docs.\nThe server only listens on this computer; the workbench must stay open while an agent uses it.',
    states: { running: 'Running', stopped: 'Off', error: 'Failed to start' },
    enable: 'Enable the MCP server',
    url: 'Address',
    port: 'Port',
    applyPort: 'Apply',
    portSaved: 'Port updated; agent configurations already written need updating',
    token: 'Access token',
    tokenSaved: 'Stored encrypted',
    tokenHint:
      'The token stays on this computer and is only written into agent configuration files or handed out through “Copy connection config”; it is never shown.',
    copy: 'Copy connection config',
    copyAs: {
      http: 'HTTP (most agents)',
      stdio: 'stdio (agents that only run local commands)'
    },
    copied: 'Connection config (including the token) copied to the clipboard',
    rotate: 'Change token',
    rotateConfirm:
      'The old token stops working immediately, connected agents are disconnected, and agent configurations need to be written again.',
    rotated: 'Token changed',
    exposureMode: 'Tool exposure mode',
    exposureModeHint:
      'Compact routing exposes core entry tools plus discover/invoke meta-tools to avoid CLI tool-count truncation; Full exposes all enabled tools for hosts with native lazy loading. Editor chat always scopes directly to the active domain.',
    exposureModes: {
      compact: 'Compact routing (recommended)',
      full: 'Full list'
    },
    exposureModeSaved: 'Tool exposure mode updated; connected agents will refresh their tool list',
    clients: 'Agents that connected',
    noClients: 'None yet',
    unnamed: 'Unknown client',
    calls: '{n} calls',
    connected: 'Connected',
    idle: 'Last active {time}'
  },
  calls: {
    title: 'Recent calls',
    help: 'Tool calls from agents during this run (up to 50)',
    summary: '{n} calls · latest: {tool} ({time})',
    empty: 'No calls yet.',
    ms: '{ms} ms',
    outcomes: {
      ok: 'Done',
      failed: 'Failed',
      invalid: 'Bad arguments',
      disabled: 'Disabled',
      denied: 'Denied',
      timeout: 'Timed out',
      busy: 'Too many waiting',
      accountChanged: 'Account switched'
    }
  },
  agents: {
    title: 'Agents and CLI integration',
    help: 'Writes this local MCP server address and token into each agent configuration, and lets you mark local CLI tools (Claude Code, Codex, Gemini CLI, Antigravity CLI, etc.) for direct use in editor chat.\nAgents that only support stdio use the built-in bridge; other clients can copy the connection config manually.',
    summary: 'Written {installed} · detected {detected} / {total}',
    markedCliCount: '{n} CLI marked',
    outdatedCount: '{n} need updating',
    status: { installed: 'Written', outdated: 'Outdated', absent: 'Not written' },
    notDetected: 'Not detected',
    bridge: 'Via workbench bridge',
    cliMarkedTag: 'Enabled in editor',
    cliDefaultTag: 'Default CLI',
    cliReadyDefault: 'Default CLI',
    synced: 'Config synced',
    mcpHostSub: 'MCP Host',
    cliNotFoundShort: '{cmd} not found',
    notDetectedHint: 'Neither its config folder nor CLI executable was found on this computer',
    install: 'Write config',
    update: 'Update config',
    installAndMark: 'Write & enable',
    updateAndMark: 'Update & enable',
    markCli: 'Enable CLI',
    unmarkCli: 'Disable CLI',
    setDefaultCli: 'Set default',
    setPathAction: 'Set path',
    moreActions: 'More actions',
    customPathPlaceholder: 'Leave empty to auto-detect {cmd}, or enter binary path',
    savePath: 'Save',
    filters: {
      all: 'All',
      cli: 'Local CLI',
      mcp: 'MCP hosts',
      detectedOnly: 'Detected only'
    },
    sections: {
      cliTitle: 'Local CLI tools',
      cliDesc: 'Enable to chat via ACP directly inside the Studio Editor',
      mcpTitle: 'IDEs & desktop hosts',
      mcpDesc: 'Connect to workbench capabilities via MCP'
    },
    menu: {
      probeCli: 'Detect CLI version',
      customPath: 'Set binary path',
      installOnly: 'Write MCP config only',
      removeMcp: 'Remove MCP config'
    },
    rowLabels: { mcp: 'Config', cli: 'Binary' },
    acpMode: { native: 'Native ACP', bridge: 'ACP Bridge', custom: 'CLI / ACP' },
    emptyFiltered: 'No agents match the current filter.',
    installed: 'Written to the {name} configuration',
    installedAndMarked: 'Written {name} MCP config and marked CLI for editor chat',
    removed: 'Removed from the {name} configuration',
    cliMarkedToast: 'Marked {name} as available editor CLI',
    cliUnmarkedToast: 'Unmarked {name} editor CLI',
    cliDefaultToast: 'Set {name} as default editor CLI',
    cliPathSaved: 'Saved custom CLI path for {name}',
    cliPathCleared: 'Restored auto-detection for {name} CLI',
    probed: 'Finished probing {name} CLI'
  },
  tools: {
    title: 'Tools and permissions',
    help: 'Allow: runs directly. Ask: confirm each call in a workbench dialog. Off: the agent cannot see the tool. Platform writes and restricted high-risk tools can only ask or be off unless "Force unlock permissions" is enabled.\nChanges apply immediately and connected agents are told the tool list changed.',
    reset: 'Restore defaults',
    resetConfirm: 'Restore the default permission of every tool.',
    summary: '{total} tools · allow {allow} · ask {ask} · off {deny}',
    mixed: 'Mixed',
    allowLocked:
      'Restricted high-risk tools cannot run directly unless Force unlock permissions is enabled',
    expand: 'Expand',
    collapse: 'Collapse',
    searchPlaceholder: 'Search tools by name or description (e.g. studio_ui)…',
    searchHints: {
      name: 'Search tool name (e.g. studio_ui)…',
      desc: 'Search tool description…',
      group: 'Search tool group…'
    },
    searchEmpty: 'No matching tools'
  },
  unrestricted: {
    title: 'Force unlock permissions',
    desc: 'Unlocks all restricted tools and disables main-window confirmation popups (all enabled tools run directly).',
    activeTag: 'Unlocked',
    banner:
      'Force unlock permissions is active: Allow is unlocked for all high-risk tools and main-window confirmation popups are bypassed. Only enable this if you fully trust connected agents; you bear all risks.',
    dialogTitle: 'Enable force unlock permissions',
    alertTitle: 'High-risk confirmation',
    alertBody:
      'Enabling this disables secondary MCP confirmation protections in the workbench. You bear all consequences and risks.',
    pointUnlock:
      'Unlocks "Allow" for all restricted tools (platform uploads/reviews/publishing/promotions, MCDK CLI passthrough, project deletion, Git push, etc.).',
    pointNoPopup:
      'Disables all main-window MCP confirmation dialogs; any tool not set to Off runs immediately.',
    pointUserRisk:
      'You bear all risks to your account, published items, promotion submissions, and local files. You can turn this off here at any time.',
    confirm: 'I understand the risks, force unlock',
    confirmLocked: 'Read the warning ({seconds}s)',
    enabledToast: 'Force unlock permissions enabled',
    disabledToast: 'Force unlock permissions disabled; restricted tools are protected again'
  },
  groups: {
    workbench: 'Workbench',
    projects: 'Projects',
    studio_ui: 'Editor - UI Design',
    studio_anim: 'Editor - Model & Anim',
    testing: 'Dev testing',
    platform: 'Developer platform',
    data: 'Data and income',
    docs: 'Developer docs',
    plugins: 'Plugins'
  },
  pluginsGroup: {
    sourceBadge: 'Plugin - {name}',
    genericBadge: 'Plugin',
    defaultDenyNote:
      'Plugin tools default to "Off" and are never auto-enabled by global "Force unlock permissions". Set a tool to "Allow" or "Ask" above (when "Force unlock permissions" is enabled, "Ask" also runs without a confirmation popup).',
    empty: 'No enabled plugins currently provide MCP tools'
  },
  risks: {
    read: 'Read only',
    local: 'Local test',
    write: 'Local change',
    platform: 'Platform write'
  },
  permissions: { allow: 'Allow', ask: 'Ask', deny: 'Off' },
  toolNames,
  args: {
    projectId: 'Project',
    dependencyProjectId: 'Prerequisite',
    saveId: 'Test save',
    snapshotId: 'Snapshot',
    feedbackId: 'Feedback',
    commentId: 'Comment',
    messageIds: 'Messages',
    content: 'Content',
    code: 'Code',
    side: 'Side',
    name: 'Name',
    description: 'Description',
    tags: 'Tags',
    version: 'Version',
    packs: 'Packs',
    url: 'URL',
    source: 'Source',
    preset: 'Preset',
    componentId: 'Item',
    itemId: 'Item',
    itemIds: 'Items',
    from: 'From',
    to: 'To',
    tab: 'Category',
    kind: 'Category',
    metrics: 'Metrics',
    settlementId: 'Settlement',
    tabId: 'Editor tab',
    filePath: 'File path',
    nodePath: 'Node path',
    checkpointId: 'Checkpoint',
    action: 'Action',
    direction: 'Direction',
    label: 'Label',
    mutations: 'Mutations',
    mutation: 'Mutation',
    target: 'Target',
    clipName: 'Animation clip',
    timeSec: 'Time (sec)',
    targetPlatform: 'Target platform',
    confirmSave: 'Confirm save',
    mode: 'Mode',
    boneName: 'Bone name',
    steps: 'Steps'
  },
  approval: {
    title: 'An agent wants to run an action',
    lead: '{client} wants to call "{tool}"',
    unknownClient: 'An agent',
    account: 'Runs as developer account: {name}',
    args: 'Arguments',
    noArgs: 'No arguments',
    countdown: 'Denied automatically in {seconds} s',
    queued: '{n} more calls waiting for confirmation',
    allow: 'Allow once',
    deny: 'Deny'
  }
}
