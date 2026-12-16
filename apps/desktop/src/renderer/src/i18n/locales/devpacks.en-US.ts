/** 开发包页与侧栏提示的界面文本：机器翻译，未经人工复审，不确定准确性。 */
export default {
  intro:
    'Dev packs are development game clients for testing; download and repair them directly from official channels, with read-only compatibility for existing MC Studio versions.',
  hint: { none: 'Not installed', update: 'Update!', attention: 'Check' },
  tabs: {
    local: 'Installed ({n})',
    channels: 'Official channels',
    settings: 'Storage & launch'
  },
  hero: {
    defaultLabel: 'Default dev pack',
    runningLabel: 'Default · Running',
    attentionLabel: 'Default needs attention',
    emptyLabel: 'No dev packs installed',
    noDefaultLabel: 'No complete version available',
    readyHeading: 'Ready to download the official dev pack',
    emptyHeading: 'No local dev packs found',
    launchAction: 'Launch dev pack',
    kpi: {
      localTitle: 'Installed',
      localComplete: '{n} ready',
      localNone: 'Not installed',
      officialTitle: 'Official latest',
      officialUpdate: 'Update available',
      officialLatest: 'Up to date',
      officialCheck: 'Click to check',
      storageTitle: 'Workbench usage',
      policyTitle: 'Retention',
      keepN: '{n}',
      cleanupReady: '{n} to clean',
      keepLatest: 'Keep latest {n}'
    }
  },
  actions: {
    rescan: 'Rescan',
    checkUpdates: 'Check for updates',
    checkOfficial: 'Check official versions',
    openFolder: 'Open folder',
    verify: 'Verify integrity',
    cancel: 'Cancel',
    launch: 'Launch',
    more: 'More actions',
    oneClickDownload: 'Download latest ({version})',
    download: 'Download',
    downloadVersion: 'Download {version}',
    repair: 'Repair',
    retry: 'Retry',
    dismiss: 'Close',
    changeDir: 'Change location…',
    resetDownloadDir: 'Use default',
    cleanup: 'Clean old versions',
    confirmCleanup: 'Confirm cleanup',
    cleanupSettings: 'Cleanup settings',
    deleteVersion: 'Delete version',
    confirmDelete: 'Confirm delete'
  },
  overview: {
    title: 'Overview',
    storageCardTitle: 'Download folder & cleanup',
    defaultCardTitle: 'Default version & launch arguments',
    sourcesCardTitle: 'Compatible folder source',
    defaultVersion: 'Default version',
    auto: 'Automatic',
    autoDesc: 'Always selects the newest complete version (preferring workbench downloads)',
    noDefault: 'No complete version available',
    downloadDir: 'Download folder',
    downloadDirHint:
      'Defaults to the devpacks folder inside the storage root; changing Settings › Storage does not move existing dev packs automatically.',
    downloadDirCustom: 'Custom',
    downloadDirDefault: 'Default',
    cleanup: 'Old version cleanup',
    cleanupAutoSummary: 'Clean automatically after download (keep latest {keepCount} complete)',
    cleanupManualSummary: 'Manual cleanup (keeps latest {keepCount} complete)',
    cleanupEmptyTooltip:
      'No old versions can be cleaned right now (only cleans the workbench download folder and always keeps the default, running, and latest {keepCount} complete versions)',
    mcstudio: 'MC Studio folder',
    mcstudioReadonly: 'Read-only',
    mcstudioMissing: 'MC Studio download folder not found',
    notDownloaded: 'Nothing downloaded yet',
    detectedBy: {
      registry: 'Read from the registry',
      drive: 'Found at a drive root',
      workbench: 'Workbench download folder'
    }
  },
  source: { workbench: 'Workbench', mcstudio: 'MC Studio' },
  problems: {
    missing: 'Missing',
    verifyFailed: 'Verification failed',
    noManifest: 'No manifest'
  },
  live: { running: 'Running', downloading: 'Downloading' },
  defaultTag: 'Default',
  latestTag: 'Latest',
  size: { pending: 'Calculating…' },
  channels: {
    title: 'Official channels',
    help: 'Channel metadata comes from the public GitHub mirror (channels.json with latest.json fallback); game files are downloaded directly from the official NetEase CDN with MD5 verification.',
    stale: 'Cached offline',
    justNow: 'Checked just now',
    minutesAgo: 'Checked {n} min ago',
    hoursAgo: 'Checked {n} hr ago',
    unavailable:
      'Official channel metadata has not been fetched yet or is temporarily unreachable.',
    tracks: { stable: 'Stable', beta: 'Beta' },
    trackCount: '{n} versions',
    trackRecommended: 'Recommended {version}',
    emptyTrack: 'No versions available in this track',
    summaryStable: 'Latest stable {version}',
    summaryBeta: 'Latest beta {version}',
    summaryNone: 'No channel data',
    latestStable: 'Latest stable',
    previousStable: 'Previous stable',
    latestBeta: 'Recommended',
    recommendedHint:
      'Official channel pointer currently targets this version; higher version numbers in the list are build entities not set as recommended',
    unavailableTag: 'Unavailable',
    installed: 'Installed',
    downloadingPercent: 'Downloading {percent}%',
    readonlyIncompleteTip:
      'This version currently lives in a read-only MC Studio folder. Clicking downloads a complete copy into the workbench download folder without modifying the source.',
    featuredMeta: '{count} versions available, ~{size} unpacked'
  },
  downloadPanel: {
    stages: {
      manifest: 'Fetching manifest…',
      preflight: 'Checking local files…',
      copying: 'Reusing local files…',
      downloading: 'Downloading missing files…',
      verifying: 'Verifying integrity…'
    },
    filesProgress: 'Files {done} / {total}',
    reusedFiles: 'Reused {count}',
    doneTitle: 'Dev pack {version} downloaded',
    doneSummary: '{filesTotal} files total, {reusedFiles} reused, {downloadedFiles} downloaded',
    cancelledTitle: 'Cancelled download of {version}',
    cancelledDesc:
      'Download was cancelled. Completed files remain in the target folder; downloading the same version again will resume from them.',
    errorTitle: 'Dev pack {version} download failed'
  },
  updateDialog: {
    title: 'New dev pack available',
    installTitle: 'Install official dev pack',
    estimatedSize: '~{size} unpacked',
    upgradeDesc:
      'A newer recommended stable dev pack is available. Once downloaded, it becomes the default automatically.',
    installDesc:
      'No local dev packs found yet. Download the recommended stable version directly into the workbench folder.',
    readyDesc: 'Download this recommended stable version to the workbench folder.',
    reuseHint:
      'Matching files from your existing local dev packs will be reused automatically so only changed files are downloaded.',
    skip: 'Skip this version',
    later: 'Remind me later',
    background: 'Download in background',
    downloadNow: 'Download now',
    goToDevpacks: 'Go to Dev packs',
    launchNow: 'Launch now'
  },
  updateNotice: {
    downloadedTitle: 'Dev pack {version} downloaded',
    downloadedBody:
      '{filesTotal} files total ({reusedFiles} reused, {downloadedFiles} downloaded). Ready to launch.',
    goToDevpacks: 'Go to Dev packs',
    launchNow: 'Launch now'
  },
  cleanupDialog: {
    title: 'Clean old versions',
    summary:
      'Permanently delete the following {count} old version(s) from the workbench download folder to free about {size} (the default, running, and latest {keepCount} complete versions are kept):',
    unknownSize: 'Unknown size',
    empty: 'No old versions to clean.'
  },
  deleteConfirm: {
    title: 'Delete dev pack',
    content:
      'Permanently delete dev pack {version} from the workbench download folder? This cannot be undone.',
    contentDefault:
      'Permanently delete workbench dev pack {version}? It is currently the default version; deleting it automatically switches to the newest remaining complete version.',
    blockedReadonly: 'MC Studio folders are read-only and cannot be deleted',
    blockedInUse: 'A test instance is currently running this version; stop the test first',
    blockedVerifying: 'Integrity verification is running; please wait',
    blockedDownloading: 'This version is currently downloading; cancel or wait for completion first'
  },
  list: {
    title: 'Installed versions ({n})',
    note: 'Launch the dev client directly from here; to load components, use Projects › Dev test.'
  },
  launchArgs: {
    label: 'Launch arguments',
    placeholder: 'Extra arguments, e.g. screenSizeWidth=1280 screenSizeHeight=720',
    save: 'Save',
    hint: 'These extra arguments are used on every launch, including dev tests.'
  },
  card: {
    noManifest: 'No file manifest; integrity cannot be determined',
    missing: '{count} files missing',
    noExe: 'Executable missing'
  },
  notices: {
    official: {
      title: 'New version {version} available',
      desc: 'This recommended stable version is not installed yet. Download it directly to the workbench download folder.'
    }
  },
  verify: {
    running: 'Verifying {version}',
    progress: '{done} / {total}',
    passed: '{version} passed: all {total} files match',
    cancelled: 'Verification of {version} was cancelled',
    failed: '{version} failed verification',
    mismatched: 'Content differs: {count}',
    missing: 'Missing: {count}',
    truncated: 'Up to 50 files are listed per category'
  },
  empty: {
    title: 'No dev packs found',
    desc: 'Download the latest official stable release with one click, or pick a version from the official channels.',
    targetDirLabel: 'Download folder',
    changeLocation: 'Change location…'
  },
  unsupported: {
    title: 'Not supported on this system',
    desc: 'Dev packs are Windows programs and can only be detected and used on Windows.'
  },
  messages: {
    argsSaved: 'Launch arguments saved',
    launched: 'Dev pack {version} started',
    updatesChecked: 'Official dev pack channels refreshed',
    downloadDirChanged: 'Dev pack download folder updated',
    downloadDirReset: 'Restored default dev pack download folder',
    versionDeleted: 'Deleted dev pack {version}',
    cleanupDone: 'Cleaned {count} old version(s), freed {size}',
    cleanupEmpty: 'No old versions to clean'
  }
}
