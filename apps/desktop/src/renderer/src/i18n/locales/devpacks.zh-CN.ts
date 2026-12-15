/** 开发包页与侧栏提示的界面文本（简体中文，源语言）。 */
export default {
  intro:
    '开发包是测试用的开发版游戏客户端；支持从官方渠道直接下载与修复，也可只读兼容 MC Studio 已有版本。',
  hint: { none: '未安装', update: 'Update!', attention: '需处理' },
  tabs: {
    local: '本机版本（{n}）',
    channels: '官方版本渠道',
    settings: '存储与启动设置'
  },
  hero: {
    defaultLabel: '默认开发包',
    runningLabel: '默认 · 运行中',
    attentionLabel: '默认版本需处理',
    emptyLabel: '尚未安装开发包',
    noDefaultLabel: '没有可用的完整版本',
    readyHeading: '准备就绪，一键获取官方开发包',
    emptyHeading: '未检测到本地开发包',
    launchAction: '启动开发包',
    kpi: {
      localTitle: '本机版本',
      localComplete: '{n} 个完整',
      localNone: '未安装',
      officialTitle: '官方最新',
      officialUpdate: '可下载更新',
      officialLatest: '已是最新',
      officialCheck: '点击检查',
      storageTitle: '工作台占用',
      policyTitle: '保留策略',
      keepN: '{n} 个',
      cleanupReady: '{n} 个可清理',
      keepLatest: '保留最新 {n} 个'
    }
  },
  actions: {
    rescan: '重新扫描',
    checkUpdates: '检查更新',
    checkOfficial: '检查官方版本',
    openFolder: '打开目录',
    verify: '完整性校验',
    cancel: '取消',
    launch: '启动',
    more: '更多操作',
    oneClickDownload: '一键下载最新版（{version}）',
    download: '下载',
    downloadVersion: '下载 {version}',
    repair: '补全修复',
    retry: '重试',
    dismiss: '关闭',
    changeDir: '更改位置…',
    resetDownloadDir: '恢复默认',
    cleanup: '清理旧版本',
    confirmCleanup: '确认清理',
    cleanupSettings: '清理设置',
    deleteVersion: '删除版本',
    confirmDelete: '确认删除'
  },
  overview: {
    title: '概览',
    storageCardTitle: '下载目录与旧版本清理',
    defaultCardTitle: '默认版本与启动参数',
    sourcesCardTitle: '兼容目录来源',
    defaultVersion: '默认版本',
    auto: '自动',
    autoDesc: '始终自动选择最新的完整版本（同版本优先工作台下载）',
    noDefault: '没有可用的完整版本',
    downloadDir: '下载目录',
    downloadDirHint:
      '默认位于存储根目录下的 devpacks 文件夹；更换「设置 › 存储」位置时不会自动搬运已有开发包。',
    downloadDirCustom: '自定义',
    downloadDirDefault: '默认',
    cleanup: '旧版本清理',
    cleanupAutoSummary: '下载后自动清理（保留最新 {keepCount} 个完整版本）',
    cleanupManualSummary: '未开启自动清理（可保留最新 {keepCount} 个完整版本）',
    cleanupEmptyTooltip:
      '当前没有可清理的旧版本（仅清理工作台下载目录，且始终保留默认版本、运行中版本及最新 {keepCount} 个完整版本）',
    mcstudio: 'MC Studio 目录',
    mcstudioReadonly: '只读',
    mcstudioMissing: '未检测到 MC Studio 的下载目录',
    notDownloaded: '尚未下载',
    detectedBy: {
      registry: '从注册表读取',
      drive: '在磁盘根目录找到',
      workbench: '工作台下载目录'
    }
  },
  source: { workbench: '工作台下载', mcstudio: 'MC Studio' },
  problems: {
    missing: '缺失',
    verifyFailed: '校验未通过',
    noManifest: '无清单'
  },
  live: { running: '运行中', downloading: '下载中' },
  defaultTag: '默认',
  latestTag: '最新',
  size: { pending: '统计中…' },
  channels: {
    title: '官方版本渠道',
    help: '版本清单来自公开 GitHub 镜像（channels.json，不可达时回退 latest.json），游戏文件直接从官方网易 CDN 下载并校验 MD5。',
    stale: '离线缓存',
    justNow: '刚刚检查',
    minutesAgo: '{n} 分钟前检查',
    hoursAgo: '{n} 小时前检查',
    unavailable: '尚未获取官方版本清单，或暂时无法连接到远端渠道。',
    tracks: { stable: '正式版', beta: '测试版' },
    trackCount: '共 {n} 个版本',
    trackRecommended: '推荐 {version}',
    emptyTrack: '当前轨道暂无可用版本',
    summaryStable: '正式版最新 {version}',
    summaryBeta: '测试版最新 {version}',
    summaryNone: '暂无版本信息',
    latestStable: '最新正式版',
    previousStable: '上一正式版',
    latestBeta: '官方推荐',
    recommendedHint: '官方渠道指针当前指向该版本；列表中更高版本号为未设为推荐的构建实体',
    unavailableTag: '暂不可用',
    installed: '已安装',
    downloadingPercent: '下载中 {percent}%',
    readonlyIncompleteTip:
      '该版本当前来自 MC Studio 只读目录，工作台不会修改原目录；点击将下载完整副本到工作台下载目录。',
    featuredMeta: '{count} 个可用版本，预计解包 {size}'
  },
  downloadPanel: {
    stages: {
      manifest: '获取文件清单中…',
      preflight: '预检本地文件中…',
      copying: '正在复用本地文件…',
      downloading: '正在下载缺失文件…',
      verifying: '正在校验文件完整性…'
    },
    filesProgress: '文件 {done} / {total}',
    reusedFiles: '已复用 {count}',
    doneTitle: '开发包 {version} 下载完成',
    doneSummary: '共 {filesTotal} 个文件，复用 {reusedFiles} 个，下载 {downloadedFiles} 个',
    cancelledTitle: '已取消下载 {version}',
    cancelledDesc: '下载已取消，已完成的文件已保留在目标目录，再次下载同一版本可断点续传。',
    errorTitle: '开发包 {version} 下载失败'
  },
  updateDialog: {
    title: '发现新版本开发包',
    installTitle: '安装官方开发包',
    estimatedSize: '预计解包 {size}',
    upgradeDesc: '官方已发布新的推荐正式版，下载完成后将自动设为默认版本。',
    installDesc: '尚未检测到本机开发包，可直接下载官方推荐正式版到工作台目录。',
    readyDesc: '可下载该官方推荐正式版到工作台目录。',
    reuseHint: '下载时会自动复用本机已有开发包中的相同文件，只下载差异部分。',
    skip: '跳过此版本',
    later: '稍后提醒',
    background: '后台下载',
    downloadNow: '立即下载',
    goToDevpacks: '前往开发包',
    launchNow: '立即启动'
  },
  updateNotice: {
    downloadedTitle: '开发包 {version} 下载完成',
    downloadedBody:
      '共 {filesTotal} 个文件（复用 {reusedFiles} 个，下载 {downloadedFiles} 个），现可直接使用。',
    goToDevpacks: '前往开发包',
    launchNow: '立即启动'
  },
  cleanupDialog: {
    title: '清理旧版本',
    summary:
      '将从工作台下载目录永久删除以下 {count} 个旧版本，预计释放 {size}（默认版本、运行中版本与最新 {keepCount} 个完整版本不受影响）：',
    unknownSize: '未知大小',
    empty: '当前没有可清理的旧版本。'
  },
  deleteConfirm: {
    title: '删除开发包',
    content: '将从工作台下载目录永久删除开发包 {version}，此操作不可恢复。是否继续？',
    contentDefault:
      '将永久删除工作台下载的开发包 {version}。该版本当前为默认版本，删除后将自动切换为其他最新的完整版本。是否继续？',
    blockedReadonly: 'MC Studio 目录为只读，无法删除',
    blockedInUse: '有测试实例正在运行此版本，请先停止测试',
    blockedVerifying: '正在校验完整性，请稍后',
    blockedDownloading: '正在下载此版本，请先取消或等待完成'
  },
  list: {
    title: '本机版本（{n}）',
    note: '此处可直接启动开发包客户端；若要装载组件，请在项目 › 开发测试中使用。'
  },
  launchArgs: {
    label: '启动参数',
    placeholder: '额外参数，例如 screenSizeWidth=1280 screenSizeHeight=720',
    save: '保存',
    hint: '每次启动都会使用这些额外参数，包括开发测试。'
  },
  card: {
    noManifest: '没有文件清单，无法判断完整性',
    missing: '缺少 {count} 个文件',
    noExe: '缺少可执行文件'
  },
  notices: {
    official: {
      title: '有新版本 {version}',
      desc: '本机还没有这个官方推荐正式版，可直接下载到工作台下载目录。'
    }
  },
  verify: {
    running: '正在校验 {version}',
    progress: '{done} / {total}',
    passed: '{version} 校验通过，{total} 个文件全部一致',
    cancelled: '{version} 的校验已取消',
    failed: '{version} 校验未通过',
    mismatched: '内容不一致：{count}',
    missing: '缺失：{count}',
    truncated: '每类最多列出 50 个文件'
  },
  empty: {
    title: '没有找到开发包',
    desc: '可直接一键下载官方最新正式版，或从官方版本渠道选择所需版本。',
    targetDirLabel: '下载目录',
    changeLocation: '更改位置…'
  },
  unsupported: {
    title: '当前系统不支持',
    desc: '开发包是 Windows 程序，只能在 Windows 上检测与使用。'
  },
  messages: {
    argsSaved: '已保存启动参数',
    launched: '已启动开发包 {version}',
    updatesChecked: '已刷新官方版本渠道',
    downloadDirChanged: '已更改开发包下载目录',
    downloadDirReset: '已恢复默认下载目录',
    versionDeleted: '已删除开发包 {version}',
    cleanupDone: '已清理 {count} 个旧版本，释放 {size}',
    cleanupEmpty: '没有可清理的旧版本'
  }
}
