/** 英文界面文本的入口：机器翻译，未经人工复审，不确定准确性。 */
import marketing from './marketing.en-US'
import devdocs from './devdocs.en-US'
import devpacks from './devpacks.en-US'
import projects from './projects.en-US'
import projectsBrowse from './projects-browse.en-US'
import projectsPlatform from './projects-platform.en-US'
import projectsTesting from './projects-testing.en-US'
import projectsStorage from './projects-storage.en-US'
import projectsInfo from './projects-info.en-US'
import logs from './logs.en-US'
import settings from './settings.en-US'
import settingsMcdkOptions from './settings-mcdk-options.en-US'
import mcp from './mcp.en-US'
import review from './review.en-US'
import reviewRules from './review-rules.en-US'
import home from './webapp/home.en-US'
import listing from './webapp/listing.en-US'
import editor from './webapp/editor.en-US'
import listingShell from './webapp/listing-shell.en-US'
import resources from './webapp/resources.en-US'
import analytics from './webapp/analytics.en-US'
import income from './webapp/income.en-US'
import community from './webapp/community.en-US'
import developer from './webapp/developer.en-US'
import incentive from './webapp/incentive.en-US'
import errorCodes from './errors.en-US'
import palette from './palette.en-US'
import plugins from './plugins.en-US'
import studioEditor from './studio-editor.en-US'
import type { MessageSchema } from './zh-CN'

const enUS: MessageSchema = {
  app: {
    name: 'NEMC Workbench'
  },
  nav: {
    groups: {
      create: 'Create',
      works: 'Works',
      data: 'Data & Revenue',
      tools: 'Tools',
      plugins: 'Plugin Pages',
      account: 'Account'
    },
    webTag: 'Web',
    home: 'Home',
    projects: 'Projects',
    saves: 'Test Worlds',
    listing: 'Listings',
    feedback: 'Player Feedback',
    analytics: 'Analytics',
    income: 'Revenue',
    incentive: 'Incentives',
    rank: 'Rankings',
    devdocs: 'Developer Docs',
    devpacks: 'Dev packs',
    mcp: 'Agent Tools',
    plugins: 'Plugins',
    messages: 'Messages',
    settings: 'Settings',
    accounts: 'Accounts',
    developer: 'Developer center',
    platformFeatures: 'Platform Features',
    login: 'Add account'
  },
  shell: {
    search: 'Search projects, components or commands…',
    searchHints: {
      project: 'Search local projects…',
      component: 'Search platform components…',
      command: 'Type > for commands…',
      doc: 'Type ? for developer docs…'
    },
    searchShortcut: 'Ctrl K',
    collapseNav: 'Collapse sidebar',
    expandNav: 'Expand sidebar',
    collapseShortcut: 'Ctrl B',
    unreadCount: '{n} unread',
    signedOut: 'Not signed in',
    signIn: 'Sign in to the developer platform',
    switchAccount: 'Switch account',
    addAccount: 'Add account',
    manageAccounts: 'Manage accounts',
    refreshSession: 'Check session again',
    relogin: 'Session expired, click to sign in again',
    platform: 'Developer platform',
    platformStates: {
      none: 'Not signed in',
      unknown: 'Unknown',
      checking: 'Checking',
      active: 'Connected',
      expired: 'Session expired',
      restricted: 'Restricted'
    },
    quitConfirm: {
      title: 'Tasks are still running',
      message: '{n} dev test(s) are currently running.',
      pluginMessage: '{n} plugin task(s) are currently running.',
      bothMessage: '{tests} dev test(s) and {tasks} plugin task(s) are currently running.',
      detail:
        'You can stop running tests and plugin tasks before quitting, or quit directly and leave the game running (the workbench will re-attach next time).',
      pluginDetail:
        'You can stop running plugin tasks and processes before quitting, or quit directly.',
      quitAnyway: 'Quit anyway',
      stopAndQuit: 'Stop tests and quit',
      stopTasksAndQuit: 'Stop tasks and quit'
    }
  },
  session: {
    states: {
      unknown: 'Unknown',
      checking: 'Checking',
      active: 'Active',
      expired: 'Expired',
      restricted: 'Restricted'
    },
    restrictions: {
      notRegistered: 'Not registered as a developer',
      deactivated: 'Account deactivated',
      unverified: 'Real-name verification required',
      underReview: 'Developer application under review',
      forbidden: 'Account banned',
      subDeveloper: 'Sub-accounts cannot be used on their own'
    }
  },
  login: {
    title: 'Add account',
    meta: {
      partition: 'Each account uses its own session storage',
      local: 'Switching accounts does not affect local projects'
    },
    methods: {
      cookie: {
        title: 'Cookie sign-in',
        desc: 'Paste the Cookie request header from your browser, if you are already signed in there'
      },
      official: {
        title: 'Official sign-in',
        desc: 'Open the official sign-in page in an embedded window and sign in yourself'
      }
    },
    cookie: {
      warning:
        'A cookie is equivalent to your sign-in credentials. Never share it. The workbench only writes it into this account’s session storage, never to files or logs.',
      label: 'Cookie request header',
      help: 'Sign in to the developer platform in your browser, press F12 to open developer tools, select any request to mc-launcher.webapp.163.com under “Network”, and copy the whole Cookie line from the request headers.',
      placeholder: 'NTES_SESS=…; S_INFO=…; P_INFO=…',
      recognized: 'Recognized',
      empty: 'Recognized cookie names appear here after pasting; values are never shown',
      missing: 'Missing {name}',
      skipped: 'Ignored {count} unrecognized fragments',
      submit: 'Sign in'
    },
    official: {
      steps: {
        open: 'Open window',
        openDesc: 'Embedded window with its own session',
        signIn: 'Sign in',
        signInDesc: 'Sign in as usual in the window',
        verify: 'Verify',
        verifyDesc: 'Confirm the session is valid',
        done: 'Done',
        doneDesc: 'Close the window and add the account'
      },
      notice:
        'You do everything in the window yourself. The workbench never fills in passwords or handles captchas. Closing the window cancels sign-in and keeps no session.',
      start: 'Open official sign-in window',
      cancel: 'Cancel sign-in'
    },
    demo: {
      hint: 'No account yet, or just looking around?',
      action: 'Try it with demo data (never contacts the developer platform)'
    },
    success: {
      added: 'Added account “{name}”',
      merged: 'Account “{name}” signed in again'
    },
    errors: {
      noCookies: 'No cookies recognized. Paste the complete Cookie request header.',
      missingCookies:
        'Required cookie NTES_SESS is missing. Copy the complete Cookie request header.',
      cancelled: 'Sign-in cancelled. No session was kept.',
      timeout: 'Sign-in timed out. Please try again.',
      busy: 'The sign-in window is already open',
      expired:
        'The cookie is invalid or expired. Sign in again in your browser, then copy it again.',
      network:
        'Could not confirm the result: the developer platform is unreachable. Check your network and try again.',
      internal: 'An internal error occurred during sign-in. See the logs.',
      restricted: 'This account cannot be used right now: {reason}'
    }
  },
  accounts: {
    title: 'Accounts',
    count: '{count} accounts',
    removeHint: 'Removing an account only clears the local session; browser sign-ins stay valid',
    add: 'Add account',
    current: 'Current account',
    columns: {
      account: 'Account',
      channel: 'Region',
      method: 'Sign-in method',
      session: 'Session',
      lastUsed: 'Last used'
    },
    channels: { domestic: 'Mainland China', overseas: 'Overseas' },
    methods: { cookie: 'Cookie', official: 'Official', demo: 'Demo data' },
    actions: {
      info: 'Account info',
      switch: 'Switch',
      rename: 'Rename',
      remove: 'Remove',
      relogin: 'Sign in again',
      refresh: 'Check again'
    },
    rename: {
      title: 'Rename account',
      label: 'Local display name',
      help: 'Shown on this computer only; the platform nickname is unchanged. Leave empty to use the nickname.',
      save: 'Save'
    },
    remove: {
      title: 'Remove account',
      content:
        'This clears the local session of “{name}”. Browser sign-ins and local projects are not affected.',
      confirm: 'Remove'
    },
    empty: {
      title: 'No accounts yet',
      desc: 'Add a developer platform account to switch and manage it here.'
    },
    switched: 'Switched to “{name}”',
    failed: 'The action did not complete. Please try again.',
    info: {
      title: 'Account info',
      privacy:
        'For privacy, real name, phone, QQ, email, developer ID, and payment and tax details (bank card through the withholding authorization) are not shown here. View them on the developer platform website if needed.',
      avatar: 'Avatar',
      nickname: 'Nickname',
      role: 'Role',
      roles: { developer: 'Developer', uploader: 'Creator', unknown: 'Unknown' },
      player: 'Player account',
      developerLevel: 'Developer level',
      official: 'Official certification',
      level: 'Level',
      exp: 'Points',
      onsale: 'Items on sale',
      uploadMax: 'Monthly upload limit',
      deposit: 'Auction deposit',
      income: 'Earnings',
      unextracted: 'Unwithdrawn earnings',
      authorInfo: 'Developer profile',
      money: '¥ {n}',
      none: 'None',
      review: { reviewing: 'Under review', refused: 'Rejected' },
      failed: 'Could not load account info. Please try again later.'
    }
  },
  marketing,
  devdocs,
  devpacks,
  projects: {
    ...projects,
    ...projectsBrowse,
    ...projectsPlatform,
    testing: projectsTesting,
    storage: projectsStorage,
    info: projectsInfo
  },
  logs,
  review: { ...review, ...reviewRules },
  settings: { ...settings, mcdkOptions: settingsMcdkOptions },
  mcp,
  home,
  listing,
  editor,
  listingShell,
  resources,
  analytics,
  income,
  community,
  developer,
  incentive,
  i18n: {
    machineNotice:
      'This language is machine-translated and has not been reviewed by a human; accuracy is not guaranteed. (未经人工复审，不确定准确性)',
    dismiss: 'Got it'
  },
  calendar: {
    title: '{month}/{year}',
    weekdays: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
    actions: 'Actions',
    prevYear: 'Previous year',
    prevMonth: 'Previous month',
    nextMonth: 'Next month',
    nextYear: 'Next year'
  },
  placeholder: {
    images: 'Generate placeholder images',
    video: 'Generate placeholder video',
    imageSubtitle: 'Placeholder only · replace before release',
    videoSubtitle: 'Placeholder video · replace before release',
    untitled: 'Untitled item',
    overwriteTitle: 'Generate placeholders',
    overwrite: 'Some slots already have images. Replace all of them, or only fill the empty ones?',
    all: 'Replace all',
    emptyOnly: 'Empty only',
    imagesDone: '{n} placeholder images generated',
    videoDone: 'Placeholder video and cover generated',
    failed: 'Could not generate placeholders: {reason}'
  },
  rich: {
    size: { label: 'Size', small: 'Small', normal: 'Normal', large: 'Large', huge: 'Huge' },
    bold: 'Bold',
    italic: 'Italic',
    underline: 'Underline',
    strike: 'Strikethrough',
    align: { left: 'Align left', center: 'Center', right: 'Align right', justify: 'Justify' },
    color: 'Text color',
    background: 'Background color',
    defaultColor: 'Default',
    link: 'Link',
    linkPlaceholder: 'https://',
    linkHosts: 'Only links on 163.com, youdao.com or netease.com are allowed',
    linkApply: 'Apply',
    linkRemove: 'Remove link',
    image: 'Insert image',
    imageLimit: 'Up to {limit} images',
    preview: 'Preview',
    paperTone: 'Light paper',
    themeTone: 'Match theme',
    count: '{length}/{limit}',
    length: '{length}',
    pasteDropped: {
      image: 'Pasted images are not kept; use "Insert image" to upload',
      link: 'Only links on 163.com, youdao.com or netease.com are kept; other links were removed'
    }
  },
  gameMockup: {
    badge: 'Mockup · not a game screenshot',
    show: 'In-game look'
  },
  imageField: {
    pick: 'Click or drop an image',
    pickShort: 'Upload image',
    pickVideo: 'Upload video',
    dropVideo: 'Click or drop a video',
    dropFile: 'Click or drop a file',
    badExtension: 'Only {list} files are supported',
    dropTooLarge: 'Dropped files must be under {size} MB; click to pick larger files',
    rule: 'Exactly {width}×{height}, png, jpg or jpeg, up to {size} MB',
    replace: 'Replace',
    remove: 'Remove',
    change: 'Choose another',
    confirm: 'Confirm',
    cropTitle: 'Crop image',
    cropHint: 'Drag to move, scroll to zoom; output {width}×{height}',
    rotateLeft: 'Rotate left',
    rotateRight: 'Rotate right',
    reset: 'Reset',
    badType: 'Only png, jpg and jpeg images are supported',
    tooLarge: 'The image must not exceed {size} MB'
  },
  errors: {
    unauthenticated: 'Your session has expired. Please sign in again.',
    unknown:
      'The result could not be confirmed: the developer platform was unreachable or returned an unexpected response. Refresh later to check.',
    internal: 'An internal error occurred. See the logs.',
    codes: errorCodes
  },
  palette,
  plugins,
  studioEditor,
  common: {
    close: 'Close',
    cancel: 'Cancel',
    confirm: 'OK',
    notice: 'Notice',
    maximize: 'Maximize preview',
    restore: 'Restore window size'
  }
}

export default enUS
