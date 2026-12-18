/**
 * 简体中文：源语言。新增文本先写在这里，再同步到其他语言（docs/conventions/engineering.md §10）。
 * 注意 vue-i18n 消息语法：{ } 用于插值，@ 与 | 有特殊含义，正文中避免直接使用。
 */
import marketing from './marketing.zh-CN'
import devdocs from './devdocs.zh-CN'
import devpacks from './devpacks.zh-CN'
import projects from './projects.zh-CN'
import projectsBrowse from './projects-browse.zh-CN'
import projectsPlatform from './projects-platform.zh-CN'
import projectsTesting from './projects-testing.zh-CN'
import projectsStorage from './projects-storage.zh-CN'
import projectsInfo from './projects-info.zh-CN'
import logs from './logs.zh-CN'
import settings from './settings.zh-CN'
import settingsMcdkOptions from './settings-mcdk-options.zh-CN'
import mcp from './mcp.zh-CN'
import review from './review.zh-CN'
import reviewRules from './review-rules.zh-CN'
import home from './webapp/home.zh-CN'
import listing from './webapp/listing.zh-CN'
import editor from './webapp/editor.zh-CN'
import listingShell from './webapp/listing-shell.zh-CN'
import resources from './webapp/resources.zh-CN'
import analytics from './webapp/analytics.zh-CN'
import income from './webapp/income.zh-CN'
import community from './webapp/community.zh-CN'
import developer from './webapp/developer.zh-CN'
import incentive from './webapp/incentive.zh-CN'
import errorCodes from './errors.zh-CN'
import palette from './palette.zh-CN'
import plugins from './plugins.zh-CN'
import studioEditor from './studio-editor.zh-CN'

const zhCN = {
  app: {
    name: 'NEMC Workbench'
  },
  nav: {
    groups: {
      create: '创作',
      works: '作品管理',
      data: '数据与收益',
      tools: '工具',
      plugins: '扩展页面',
      account: '账号'
    },
    webTag: '网页端',
    home: '首页',
    projects: '项目',
    saves: '测试存档',
    listing: '上架管理',
    feedback: '玩家反馈',
    analytics: '数据分析',
    income: '收益管理',
    incentive: '激励专区',
    rank: '作品榜单',
    devdocs: '开发文档',
    devpacks: '开发包',
    mcp: 'Agent 工具',
    plugins: '插件',
    messages: '系统消息',
    settings: '设置',
    accounts: '账号管理',
    developer: '开发者中心',
    platformFeatures: '平台功能',
    login: '添加账号'
  },
  shell: {
    search: '搜索项目、组件或命令…',
    searchHints: {
      project: '搜索本地项目…',
      component: '搜索平台组件…',
      command: '输入 > 执行快捷命令…',
      doc: '输入 ? 查找开发文档…'
    },
    searchShortcut: 'Ctrl K',
    collapseNav: '收起侧栏',
    expandNav: '展开侧栏',
    collapseShortcut: 'Ctrl B',
    unreadCount: '{n} 条未读',
    signedOut: '未登录',
    signIn: '登录开发者平台',
    switchAccount: '切换账号',
    addAccount: '添加账号',
    manageAccounts: '管理账号',
    refreshSession: '重新检查会话',
    relogin: '会话已过期，点此重新登录',
    platform: '开发者平台',
    platformStates: {
      none: '未登录',
      unknown: '状态未知',
      checking: '检查中',
      active: '已连接',
      expired: '会话已过期',
      restricted: '账号受限'
    },
    quitConfirm: {
      title: '仍有任务在运行',
      message: '当前有 {n} 个开发测试正在运行。',
      pluginMessage: '当前有 {n} 个插件长任务正在运行。',
      bothMessage: '当前有 {tests} 个开发测试与 {tasks} 个插件长任务正在运行。',
      detail:
        '可以先停止测试与插件任务再退出，也可以直接退出 (游戏进程会继续运行，下次打开工作台时会自动接回)。',
      pluginDetail: '可以先停止插件任务与托管进程再退出，也可以直接退出。',
      quitAnyway: '直接退出',
      stopAndQuit: '停止测试并退出',
      stopTasksAndQuit: '停止任务并退出'
    }
  },
  session: {
    states: {
      unknown: '状态未知',
      checking: '检查中',
      active: '有效',
      expired: '已过期',
      restricted: '受限'
    },
    restrictions: {
      notRegistered: '尚未注册为开发者',
      deactivated: '账号已注销',
      unverified: '尚未实名认证',
      underReview: '开发者资格审核中',
      forbidden: '账号已被封禁',
      subDeveloper: '子账号不能单独使用'
    }
  },
  login: {
    title: '添加账号',
    meta: { partition: '每个账号使用独立的会话存储', local: '切换账号不影响本地项目' },
    methods: {
      cookie: {
        title: 'Cookie 登录',
        desc: '粘贴浏览器请求中的 Cookie 请求头，适合已在浏览器登录的情况'
      },
      official: {
        title: '官方登录',
        desc: '在内嵌窗口中打开官网登录页，由你本人完成登录'
      }
    },
    cookie: {
      warning:
        'Cookie 等同于登录凭据，不要发给任何人。工作台只把它写入该账号的会话存储，不保存到文件或日志。',
      label: 'Cookie 请求头',
      help: '在浏览器中登录开发者平台，按 F12 打开开发者工具，在“网络”中选中任一发往 mc-launcher.webapp.163.com 的请求，复制请求标头中 Cookie 的整行内容。',
      placeholder: 'NTES_SESS=…; S_INFO=…; P_INFO=…',
      recognized: '识别结果',
      empty: '粘贴后在这里显示识别到的 Cookie 名称，不显示值',
      missing: '缺少 {name}',
      skipped: '已忽略 {count} 个无法识别的片段',
      submit: '登录'
    },
    official: {
      steps: {
        open: '打开登录窗口',
        openDesc: '内嵌窗口，独立会话',
        signIn: '完成登录',
        signInDesc: '在窗口中正常登录',
        verify: '校验账号',
        verifyDesc: '确认会话有效',
        done: '完成',
        doneDesc: '关闭窗口，添加账号'
      },
      notice:
        '窗口中的一切操作都由你本人完成，工作台不代填账号密码，也不处理验证码。关闭窗口即取消，不会保存任何会话。',
      start: '打开官方登录窗口',
      cancel: '取消登录'
    },
    demo: {
      hint: '还没有账号，或者只想先看看？',
      action: '使用演示数据体验 (不访问开发者平台)'
    },
    success: {
      added: '已添加账号「{name}」',
      merged: '账号「{name}」已重新登录'
    },
    errors: {
      noCookies: '没有识别到 Cookie，请粘贴完整的 Cookie 请求头',
      missingCookies: '缺少必需的 Cookie：NTES_SESS，请复制完整的 Cookie 请求头',
      cancelled: '已取消登录，没有保存任何会话',
      timeout: '登录超时，请重试',
      busy: '登录窗口已经打开',
      expired: 'Cookie 无效或已过期，请在浏览器中重新登录后再复制',
      network: '无法确认登录结果：连接开发者平台失败，请检查网络后重试',
      internal: '登录时出现内部错误，请查看日志',
      restricted: '该账号暂时不能使用：{reason}'
    }
  },
  accounts: {
    title: '账号管理',
    count: '{count} 个账号',
    removeHint: '移除账号只清除本地会话，不会让浏览器中的登录失效',
    add: '添加账号',
    current: '当前账号',
    columns: {
      account: '账号',
      channel: '渠道',
      method: '登录方式',
      session: '会话',
      lastUsed: '最近使用'
    },
    channels: { domestic: '国内', overseas: '海外' },
    methods: { cookie: 'Cookie 登录', official: '官方登录', demo: '演示数据' },
    actions: {
      info: '账号信息',
      switch: '切换',
      rename: '重命名',
      remove: '移除',
      relogin: '重新登录',
      refresh: '重新检查'
    },
    rename: {
      title: '重命名账号',
      label: '本地显示名',
      help: '只在本机显示，不修改平台昵称。留空则使用平台昵称。',
      save: '保存'
    },
    remove: {
      title: '移除账号',
      content: '将清除「{name}」在本机的会话。浏览器中的登录与本地项目都不受影响。',
      confirm: '移除'
    },
    empty: {
      title: '还没有账号',
      desc: '添加开发者平台账号后，可以在这里切换和管理。'
    },
    switched: '已切换到「{name}」',
    failed: '操作没有完成，请重试',
    info: {
      title: '账号信息',
      privacy:
        '为保护隐私，这里不显示实名、手机号、QQ、邮箱、开发者 ID，以及银行卡至代扣代缴授权书的收款与税务信息；需要时请到开发者平台网页端查看。',
      avatar: '我的头像',
      nickname: '我的昵称',
      role: '身份',
      roles: { developer: '开发者', uploader: 'UP主', unknown: '未知' },
      player: '玩家账户',
      developerLevel: '开发者等级',
      official: '官方认证等级',
      level: '等级',
      exp: '积分',
      onsale: '在售组件总数',
      uploadMax: '每月最大上传数量',
      deposit: '我的竞拍保证金',
      income: '我的收益',
      unextracted: '未提取收益',
      authorInfo: '开发者信息',
      money: '￥ {n} 元',
      none: '暂无信息',
      review: { reviewing: '审核中', refused: '未通过审核' },
      failed: '账号信息读取失败，请稍后重试'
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
    machineNotice: '当前语言为机器翻译，未经人工复审，不确定准确性。',
    dismiss: '知道了'
  },
  calendar: {
    title: '{year}年{month}月',
    weekdays: ['一', '二', '三', '四', '五', '六', '日'],
    actions: '操作',
    prevYear: '上一年',
    prevMonth: '上个月',
    nextMonth: '下个月',
    nextYear: '下一年'
  },
  placeholder: {
    images: '一键生成占位图',
    video: '一键生成占位视频',
    imageSubtitle: '仅占位图 发布时需更换',
    videoSubtitle: '仅占位视频 发布时需更换',
    untitled: '未命名组件',
    overwriteTitle: '生成占位图',
    overwrite: '部分位置已有图片。要全部替换为占位图，还是只补空位？',
    all: '全部替换',
    emptyOnly: '只补空位',
    imagesDone: '已生成 {n} 张占位图',
    videoDone: '已生成占位视频与封面',
    failed: '生成占位素材失败：{reason}'
  },
  rich: {
    size: { label: '字号', small: '小', normal: '正常', large: '大', huge: '超大' },
    bold: '加粗',
    italic: '斜体',
    underline: '下划线',
    strike: '删除线',
    align: { left: '左对齐', center: '居中', right: '右对齐', justify: '两端对齐' },
    color: '文字颜色',
    background: '背景颜色',
    defaultColor: '默认',
    link: '链接',
    linkPlaceholder: 'https://',
    linkHosts: '只支持 163.com、youdao.com、netease.com 域名的链接',
    linkApply: '确定',
    linkRemove: '移除链接',
    image: '插入图片',
    imageLimit: '最多 {limit} 张图片',
    preview: '预览',
    paperTone: '白底预览',
    themeTone: '跟随主题',
    count: '{length}/{limit}',
    length: '{length}',
    pasteDropped: {
      image: '粘贴的图片不会保留，请用“插入图片”上传',
      link: '只保留 163.com、youdao.com、netease.com 域名的链接，其他链接已去掉'
    }
  },
  gameMockup: {
    badge: '示意图 (非游戏截图)',
    show: '游戏内效果'
  },
  imageField: {
    pick: '点击或拖入图片',
    pickShort: '上传图片',
    pickVideo: '上传视频',
    dropVideo: '点击或拖入视频',
    dropFile: '点击或拖入文件',
    badExtension: '只支持 {list} 文件',
    dropTooLarge: '拖入的文件不能超过 {size}MB，更大的文件请点击选择',
    rule: '固定尺寸 {width}×{height}，png、jpg、jpeg，不超过 {size}MB',
    replace: '更换',
    remove: '移除',
    change: '更换图片',
    confirm: '确定',
    cropTitle: '裁剪图片',
    cropHint: '拖动调整位置，滚轮缩放；输出 {width}×{height}',
    rotateLeft: '左转',
    rotateRight: '右转',
    reset: '重置',
    badType: '只支持 png、jpg、jpeg 图片',
    tooLarge: '图片不能超过 {size}MB'
  },
  errors: {
    unauthenticated: '登录已失效，请重新登录',
    unknown: '无法确认结果：连接开发者平台失败或响应异常，请稍后刷新查看',
    internal: '出现内部错误，请查看日志',
    codes: errorCodes
  },
  palette,
  plugins,
  studioEditor,
  common: {
    close: '关闭',
    cancel: '取消',
    confirm: '确定',
    notice: '提示',
    maximize: '放大预览窗口',
    restore: '还原窗口大小'
  }
}

export type MessageSchema = typeof zhCN
export default zhCN
