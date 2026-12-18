/** 设置页的界面文本：机器翻译，未经人工复审，不确定准确性。 */
export default {
  tabs: {
    general: 'General',
    tools: 'Dev kit',
    vcs: 'Version control',
    about: 'About'
  },
  library: {
    title: 'Resource library',
    help: 'Projects, build outputs, test data and caches live in the resource library. It can sit on a large disk and is kept outside the install folder, so uninstalling or updating never touches it.\nSwitching to another location does not move existing projects.',
    ready: 'Set',
    unset: 'Not set',
    path: 'Path',
    suggested: 'Suggested path',
    useSuggested: 'Use this location',
    choose: 'Choose another location…',
    open: 'Open folder'
  },
  mcdk: {
    title: 'MCDK',
    help: 'Dev testing is driven by MCDK (launching dev packs, multiple instances, logs and reloading), so it is required. The workbench finds it automatically.\nDownloaded from the upstream releases and verified against the SHA256 they publish.',
    states: {
      found: 'Ready',
      unknown: 'Ready (version unknown)',
      outdated: 'Outdated',
      invalid: 'Path not usable',
      missing: 'Not found'
    },
    missingHint: 'MCDK was not found. Download the latest or choose an existing mcdk.exe.',
    outdatedHint:
      'Version {minimum} or later is required for dev testing (with mcdev-lane-shim.dll next to it).',
    searching:
      'Looking for MCDK (the first search scans common places and may take a few seconds)…',
    unknownHint:
      'This build cannot print its version; its command line shows it meets the minimum, so it can be used.',
    invalidHint: 'The chosen file is not usable. Choose again or go back to automatic detection.',
    noLane:
      'mcdev-lane-shim.dll is missing next to mcdk.exe (an antivirus may have quarantined it), so tests cannot start.',
    newer: 'MCDK {latest} is available (you have {current}). Click “Download latest” to update.',
    path: 'Path',
    version: 'Version',
    versionValue: '{version} (requires {minimum} or later)',
    versionUnknown: 'Unknown',
    sourceHint: 'Source: {source}',
    sources: {
      custom: 'Chosen manually',
      env: 'MCDK_PATH variable',
      path: 'System PATH',
      downloaded: 'Downloaded by the workbench',
      scanned: 'Found in a common place'
    },
    parts: 'Components',
    lane: 'Multiple instances',
    profiler: 'Native profiling',
    download: 'Download latest',
    downloaded: 'Downloaded and installed',
    preparing: 'Reading the release page…',
    progress: '{received} of {total}',
    detect: 'Detect again',
    choose: 'Choose…',
    reset: 'Use automatic detection',
    openFolder: 'Open folder'
  },
  tracy: {
    title: 'Tracy Profiler',
    help: 'Shows the full timeline of a native profile: per-frame function calls, threads side by side and statistics for any time range. Optional; the performance window can open a capture in it directly.\nPinned version, downloaded from the upstream releases and verified against a built-in SHA256.',
    states: { found: 'Available', invalid: 'Path not usable', missing: 'Not installed' },
    missingHint:
      'Tracy Profiler is not installed. Download {version} (matching the protocol MCDK captures with) or pick an existing tracy-profiler.exe.',
    invalidHint: 'The chosen file does not exist or is not tracy-profiler.exe.',
    path: 'Path',
    version: 'Version',
    customVersion: 'Picked manually ({version} is required; other versions may not open captures)',
    launch: 'Launch',
    download: 'Download {version}',
    downloaded: 'Downloaded and installed',
    preparing: 'Connecting to the release page…',
    choose: 'Pick manually',
    reset: 'Use the downloaded version',
    openFolder: 'Open folder'
  },
  python: {
    title: 'Python environment',
    help: 'The review simulation uses this Python 2.7 environment.',
    states: {
      ready: 'Available',
      incomplete: 'Modules missing',
      invalid: 'Not usable',
      missing: 'Not found'
    },
    missingHint:
      'Python 2.7 was not found. Install any 2.7.x version and detect again, or choose its python.exe.',
    wrongVersion:
      'The Python found is {version}; Python 2.7 is required. Install 2.7.x or choose its python.exe.',
    invalidHint:
      'The chosen file cannot run as Python. Choose another one or use automatic detection.',
    path: 'Interpreter',
    sourceHint: 'Source: {source}',
    sources: { custom: 'Chosen manually', auto: 'Detected automatically' },
    version: 'Version',
    moduleStates: {
      installed: 'Installed',
      outdated: '{version} recommended',
      missing: 'Not installed',
      unknown: 'Unknown',
      running: 'Installing'
    },
    install: 'Install',
    update: 'Update',
    confirmPinned: 'Install {name} {version} with the pip of {path}.',
    confirmLatest: 'Install the latest {name} with the pip of {path}.',
    confirmPip: 'Run ensurepip with {path} to install pip.',
    installed: '{name} installed',
    download: 'Python 2.7 download page',
    detect: 'Detect again',
    choose: 'Choose python.exe',
    reset: 'Use automatic detection'
  },
  devpacks: {
    title: 'Dev packs',
    help: 'Applies only to dev packs downloaded by the workbench; MC Studio folders always remain read-only.',
    goToPage: 'Go to Dev packs',
    autoCheck: 'Check for updates automatically',
    autoCheckHint:
      'Silently checks official dev pack channels after startup, prompts when a new version is found, and shows a badge in the sidebar and Dev packs page.',
    autoCleanup: 'Clean old versions after download',
    autoCleanupHint:
      'Only cleans old versions in the workbench download folder; the default and running versions are always kept.',
    keepCount: 'Versions to keep',
    keepCountHint:
      'Minimum number of newest complete versions to keep during automatic or manual cleanup (1–20); default and running versions are also kept.',
    downloadDir: 'Dev pack download folder',
    downloadDirCustom: 'Custom',
    downloadDirDefault: 'Default',
    changeDir: 'Change location…',
    resetDir: 'Use default',
    openDir: 'Open folder',
    unsupported: 'Dev pack management is only available on Windows.'
  },
  storage: {
    title: 'Storage',
    help: 'Test saves (each with its own worlds and packs), run logs and the downloaded dev kit (toolkits) are stored here, in the resource library by default, and move together. A project can choose its own location for test data from its overview.',
    path: 'Path',
    library: 'Resource library',
    custom: 'Custom location',
    needsLibrary:
      'Set up the resource library first; the storage location and usage then appear here.',
    open: 'Open',
    move: 'Move to…',
    reset: 'Move back to the library',
    moved: 'Moved',
    categories: {
      saves: 'Test saves',
      logs: 'Run logs',
      cache: 'Cache',
      appLogs: 'App logs',
      toolkits: 'Dev kit'
    },
    clean: { logs: 'Clear', cache: 'Clear', appLogs: 'Clear' },
    confirm: {
      logs: 'Delete the run logs of all test saves.',
      cache:
        'Clear cached documentation and the browser cache; they are downloaded again when needed.',
      appLogs: 'Delete old app logs (today’s log is kept).'
    },
    savesNote: 'Delete them per project',
    toolkitsNote: 'Managed on the Dev kit tab',
    cleaned: 'Cleared',
    busy: 'A test is running. Stop it before moving data or clearing run logs.'
  },
  git: {
    title: 'Git',
    help: 'Projects are Git repositories by default. The workbench uses the Git installed on this computer; it never installs Git or changes your global config.',
    states: {
      found: 'Ready',
      outdated: 'Outdated',
      invalid: 'Path not usable',
      missing: 'Git not found'
    },
    path: 'Path',
    version: 'Version',
    versionValue: '{version} (minimum {minimum})',
    sourceHint: 'Source: {source}',
    sources: {
      custom: 'Chosen manually',
      path: 'System PATH',
      common: 'Common install location'
    },
    identity: 'Commit identity',
    identityMissing: 'No global identity (git config --global user.name / user.email)',
    missingHint:
      'Git was not found. Install it and click Detect again, or choose the git executable manually.',
    outdatedHint:
      'This version is older than {minimum}; some features (such as choosing the branch when creating a repository) are unavailable. Please upgrade.',
    insecureHint:
      'Git {version} has publicly known security vulnerabilities (for example, cloning a repository with submodules may run code). Upgrade to {recommended} or later.',
    invalidHint:
      'The chosen file cannot run. Choose another one or go back to automatic detection.',
    download: 'Download Git',
    detect: 'Detect again',
    choose: 'Choose…',
    reset: 'Use automatic detection'
  },
  github: {
    title: 'GitHub',
    help: 'Sign in to clone private repositories, create remote repositories and push projects. The token stays on this computer, encrypted.',
    notConfigured:
      'This build has no GitHub app configured, so sign-in is unavailable. See docs/dev/github-oauth.md.',
    signedOut: 'Not signed in',
    login: 'Sign in with GitHub',
    codeTitle: 'Enter this code in your browser',
    codeHint:
      '{url} has been opened. Enter the code and approve; sign-in completes here automatically.',
    copy: 'Copy code',
    copied: 'Copied',
    reopen: 'Open the page again',
    cancel: 'Cancel',
    expiresAt: 'Valid until {time}',
    scopes: 'Granted scopes',
    logout: 'Sign out',
    revoke: 'Revoke on GitHub',
    loggedIn: 'Signed in to GitHub',
    notPersistent:
      'No system encryption is available, so the token only lasts for this run; sign in again after restarting.',
    expired:
      'The GitHub authorization is no longer valid (it may have been revoked). Please sign in again.',
    unreachable: 'GitHub cannot be reached right now. Try again later.'
  },
  language: {
    label: 'Interface language',
    zh: '简体中文',
    en: 'English',
    machineTag: 'Machine-translated'
  },
  theme: {
    label: 'Theme',
    dark: 'Dark',
    slate: 'Slate',
    light: 'Light',
    moss: 'Moss',
    system: 'Match system'
  },
  about: {
    tagline: '[Unofficial] A local workbench for NetEase Minecraft (Bedrock) mod developers',
    runtime: 'Runtime',
    license: 'License of this project',
    copyright: 'Copyright',
    thirdParty: 'Third-party open source licenses',
    thirdPartyHelp:
      'Dependencies shipped with the app and their licenses. Click a row to read the license text.',
    incomplete:
      'In development mode the renderer is not bundled, so the list is incomplete. Run pnpm build to see the full list.',
    loadFailed: 'Failed to load the license list',
    noText: 'This dependency does not include a license text.',
    repository: 'Homepage',
    columns: { name: 'Name', version: 'Version', license: 'License' }
  },
  updates: {
    title: 'Software update',
    help: 'Checks the GitHub release page of this project for new versions. You decide whether to download a new version; once it is downloaded, click “Restart and update”, or it installs automatically when you quit the app.',
    states: {
      unsupported: 'Unavailable',
      idle: 'Not checked',
      checking: 'Checking',
      available: 'Update available',
      notAvailable: 'Up to date',
      downloading: 'Downloading',
      downloaded: 'Downloaded',
      checkFailed: 'Cannot check for updates',
      downloadFailed: 'Download incomplete'
    },
    unsupported: {
      dev: 'Updates are not checked in development mode; they work in the installed app.',
      platform: 'In-app updates are only available in the Windows installer version.'
    },
    current: 'Current version',
    latest: 'New version',
    autoCheck: 'Check automatically',
    autoCheckHint: 'Checks once about 10 seconds after startup. When off, check manually here.',
    prerelease: 'Receive pre-releases',
    prereleaseHint:
      'Include Alpha, Beta, RC and other pre-release builds. When off, only stable releases are checked.',
    channels: {
      stable: 'Stable',
      rc: 'Release Candidate',
      beta: 'Beta',
      alpha: 'Alpha',
      prerelease: 'Pre-release'
    },
    changelog: {
      title: 'Update available',
      notesHeading: 'Changelog',
      emptyNotes: 'No release notes were provided for this version.',
      view: 'View changelog',
      skip: 'Skip this version',
      later: 'Remind me later',
      background: 'Download in background',
      updateNow: 'Update now'
    },
    progress: 'Downloaded {percent}%',
    check: 'Check for updates',
    download: 'Download update',
    restart: 'Restart and update',
    notice: {
      availableTitle: 'New version {version} available',
      availableBody: 'Download it now; restart once the download finishes to update.',
      details: 'View',
      downloadedTitle: 'New version {version} downloaded',
      downloadedBody:
        'Restart to finish updating, or do it later: it installs automatically when you quit the app.',
      later: 'Later'
    },
    devpacks: 'Dev pack updates',
    devpacksDesc: 'ModPC auto-check, download folder, and old-version cleanup',
    goToTools: 'Go to Dev kit settings'
  }
}
