/** 本地项目（项目页、新建或导入、MC Studio 导入、项目详情）的界面文本（简体中文，源语言）。 */
export default {
  types: {
    addon: '附加包',
    map: '地图',
    lobby: '联机大厅',
    texture: '材质包',
    unknown: '未识别类型'
  },
  location: { library: '资源库', external: '原位置' },
  health: {
    ok: '正常',
    missing_dir: '找不到目录',
    missing_marker: '标记丢失',
    mismatch: '已被替换'
  },
  healthHint: {
    ok: '项目目录正常。',
    missing_dir: '目录被移动或删除，或者所在的磁盘没有连接。',
    missing_marker: '目录中的 .mcwb/workbench.json 不存在或无法读取。',
    mismatch: '目录中的 .mcwb/workbench.json 属于另一个项目。'
  },
  packKinds: { behavior: '行为包', resource: '资源包' },
  actions: {
    refresh: '刷新',
    openLibrary: '打开资源库',
    create: '新建或导入',
    relocate: '重新定位',
    repair: '重新写入标记',
    adopt: '按目录中的项目更新登记',
    remove: '移除项目',
    openFolder: '打开文件夹',
    delete: '删除项目',
    exportAs: '导出为 {ext}',
    back: '返回项目',
    retry: '重试',
    copyPath: '复制路径',
    more: '更多操作',
    openProject: '打开项目',
    test: '开发测试',
    openEditor: '在 VS Code 中打开',
    openStudioEditor: '启动编辑',
    editorMissing: '没有检测到 VS Code'
  },
  toast: {
    created: '已创建项目“{name}”',
    copied: '已复制',
    removed: '已从工作台移除',
    relocated: '已更新项目位置',
    repaired: '已重新写入标记',
    deleted: '已移到回收站',
    exported: '已导出到 {path}'
  },
  remove: {
    title: '从工作台移除',
    content: '只删除“{name}”的登记，不操作文件，后续可重新登记。'
  },
  library: {
    title: '选择资源库位置',
    intro: '资源库是存放项目的文件夹：新建与导入的项目，工作台自身的索引与缓存都存放在此处。',
    tipDisk: '可以放在空间较大的磁盘上。',
    tipInstall: '不要放在工作台的安装目录里，升级或卸载时可能被清除。',
    tipExternal: '登记的外部文件夹留在原位置，不受影响。',
    suggested: '建议的位置',
    useThis: '使用这个位置',
    chooseOther: '选择其他位置…',
    label: '资源库'
  },
  list: {
    count: '{n} 个项目',
    createTitle: '新建或导入',
    createDesc: '基岩版组件、本地文件夹、MC Studio 或 GitHub',
    emptyTitle: '还没有项目',
    emptyDesc: '新建一个基岩版组件，或者登记已有的文件夹、导入 MC Studio 作品。',
    loadFailed: '无法读取项目列表',
    version: 'v{version}',
    noVersion: '无版本号',
    packs: '{n} 个包',
    noBranch: '无分支',
    clean: '无改动',
    changes: '{n} 处改动',
    noRepo: '未初始化仓库',
    gitUnavailable: 'Git 不可用',
    bindings: '已关联 {n} 个组件',
    unbound: '未关联平台组件',
    local: '本地 {n} 个',
    boundCount: '已绑定平台 {n} 个',
    relationCount: '关系 {n} 条',
    bindingsShort: '{n} 个组件',
    unboundShort: '未关联',
    nested: '上层仓库',
    noMatch: '没有匹配的项目',
    noMatchDesc: '调整搜索词或筛选条件。'
  },
  create: {
    title: '新建或导入项目',
    subtitle: '项目是本机上的模组工程目录，默认是 Git 仓库，可以关联平台组件。',
    steps: { method: '选择方式', config: '配置', confirm: '确认' },
    planned: '规划中',
    gitRequired: '需要 Git，可以在设置 › 版本控制中配置',
    methods: {
      template: { title: '新建基岩版组件', desc: '从模板创建附加包、地图、联机大厅或材质包' },
      register: {
        title: '登记已有文件夹',
        desc: '文件留在原位置，只写入 .mcwb/workbench.json 标记'
      },
      mcstudio: { title: '从 MC Studio 导入', desc: '批量导入官方工作站中的作品' },
      clone: { title: '克隆 Git 仓库', desc: '从远程仓库克隆到资源库' },
      archive: { title: '文件导入', desc: '支持 .mcaddon / .mcworld / .zip 等压缩格式' },
      platform: { title: '从平台组件创建', desc: '拉取已上架组件的文件并关联' }
    },
    typeChoice: {
      label: '项目类型',
      world: '地图与联机大厅的文件结构相同，无法自动区分，请按要上架的类别选择。',
      packs: '按识别结果预选，可以改选。'
    },
    prev: '上一步',
    next: '下一步',
    submit: '创建项目',
    template: {
      name: '项目名称',
      namePlaceholder: '例如：我的模组',
      description: '简介',
      descriptionPlaceholder: '可选',
      type: '类型',
      mapNote: '项目根就是世界目录，包放在 behavior_packs/、resource_packs/ 里',
      namespace: '命名空间',
      namespaceHelp: '模板中标识符的前缀，默认由名称生成',
      namespaceInvalid: '以小写字母开头，只能含小写字母、数字与下划线，长度限制 2~32',
      packs: '包含',
      behavior: '行为包',
      resource: '资源包',
      packsRequired: '至少包含一个包',
      packsTexture: '材质包只包含资源包',
      packsMap: '地图与联机大厅包含行为包与资源包',
      git: '版本控制',
      initGit: '初始化 Git 仓库'
    },
    register: {
      intro:
        '选择一个已有的工程文件夹。不会对原目录进行操作，只在文件夹中写入 .mcwb/workbench.json 作为标记。',
      choose: '选择文件夹…',
      rechoose: '重新选择…',
      path: '路径',
      type: '识别类型',
      packs: '包',
      noPacks: '没有识别到包',
      world: '包含世界',
      alreadyProject: '这个文件夹已经是工作台项目，沿用其中的标记。',
      alreadyRepo: '这个文件夹已经是 Git 仓库，保留现有仓库。',
      repoKept: '已在 Git 仓库中，保留现有仓库，不再初始化',
      nestedRepo: '这个文件夹位于上层仓库 {root} 中，不会再创建嵌套的仓库。',
      name: '项目名称',
      initGit: '初始化 Git 仓库'
    },
    clone: {
      url: '仓库地址',
      urlInvalid: '请填写以 https:// 开头的仓库地址',
      hint: '克隆到资源库后，按文件夹识别其中的包。'
    },
    cloneProgress: {
      starting: '正在连接远程仓库…',
      counting: '正在统计对象',
      compressing: '正在压缩对象',
      receiving: '正在接收对象',
      resolving: '正在处理差异',
      checkout: '正在检出文件',
      other: '正在克隆',
      hint: '大的仓库可能需要几分钟；取消后会删除已下载的内容。',
      cancel: '取消克隆'
    },
    archive: {
      intro:
        '选择 .mcaddon、.mcpack、.mcworld、.mctemplate 或 .zip。自动解压到资源库的临时目录并识别后加入资源库。',
      choose: '选择压缩包…',
      rechoose: '重新选择压缩包',
      unpacking: '正在解压并识别…'
    },
    platform: {
      intro: '选择当前账号的一个组件。工作台会下载它当前上传的资源包，导入后自动关联该组件。',
      downloading: '正在下载组件的资源包…',
      failed: '没有下载到资源包',
      fallback:
        '可以从 MC Studio 的云端列表下载源文件或使用自己的备份，再选择本地压缩包导入；导入后仍会关联这个组件。',
      retry: '重新下载'
    },
    github: {
      fromGithub: '从 GitHub 选择',
      fromUrl: '输入地址',
      repo: '仓库',
      placeholder: '搜索可访问的仓库',
      private: '私有',
      signedOut: '登录 GitHub 后可以从可访问的仓库中选择。',
      toSettings: '前往设置 › 版本控制'
    },
    confirm: {
      method: '方式',
      name: '名称',
      type: '类型',
      namespace: '命名空间',
      packs: '包含',
      location: '位置',
      url: '仓库地址',
      git: 'Git',
      inLibrary: '资源库 (目录名由项目名生成)',
      gitInit: '初始化本地仓库',
      gitKeep: '保留现有仓库',
      gitNone: '不初始化',
      gitClone: '克隆的仓库',
      noteTemplate: '只在本机的资源库中创建文件，不访问开发者平台。',
      noteRegister: '不操作原文件，只在这个文件夹中写入上面列出的内容。',
      noteClone: '克隆完成后登记到资源库，不访问开发者平台。',
      noteArchive: '解压后的文件移入资源库，不访问开发者平台。',
      notePlatform: '资源包已从开发者平台下载；导入后关联该组件，平台上的组件不会被修改。',
      file: '压缩包',
      component: '平台组件',
      noteMap: '世界在项目根目录生成，地形在第一次进入游戏时生成。',
      world: '世界',
      seed: '种子 {seed}',
      seedRandom: '随机种子',
      cheatsOn: '允许作弊',
      cheatsOff: '不允许作弊'
    },
    tree: {
      dir: '新项目目录/',
      repo: '新建的 Git 仓库',
      ignore: '忽略构建产物与编辑器残留',
      marker: '工作台标记与元数据',
      markerKept: '已存在，沿用',
      remoteRepo: '来自远程仓库',
      repoFiles: '仓库中的文件',
      packLists: '包列表',
      db: '世界数据 (空)',
      worldData: '世界数据',
      level: '世界设置'
    }
  },
  mcstudio: {
    title: '从 MC Studio 导入',
    desc: '将 MC Studio 的项目导入到工作台。来源文件只读取，不会被改动。',
    root: '下载目录',
    detectedBy: { registry: '从注册表读取', drive: '在磁盘上找到', user: '手动选择' },
    choose: '选择其他目录…',
    rescan: '重新扫描',
    notFoundTitle: '没有找到 MC Studio 的下载目录',
    notFoundDesc:
      'MC Studio 只有 Windows 版。如果装在其他位置，请手动选择它的下载目录 (其中有 work 文件夹)。',
    chooseDir: '选择目录…',
    emptyTitle: '这个目录中没有作品',
    groups: {
      addon: '附加包',
      map: '地图',
      lobby: '联机大厅',
      texture: '材质包',
      unsupported: '不支持导入'
    },
    selectAll: '全选可导入的作品',
    selected: '已选 {n} 项',
    initGit: '初始化 Git 仓库',
    gitKept: '所选作品都已有 Git 仓库，导入时保留原仓库',
    gitPartlyKept: '其中 {n} 个作品已有 Git 仓库，保留原仓库；开关只对其余作品生效',
    import: '导入所选 ({n})',
    updated: '修改于 {time}',
    warnings: {
      unsaved: '官方编辑器中有未保存的改动',
      customDirMissing: '自定义工作目录不存在'
    },
    hasGit: '已有 Git 仓库',
    hasGitHint: '导入时连同提交历史与远程一起保留，不再重新初始化。',
    states: { waiting: '等待中', copying: '复制中', done: '已导入', failed: '失败' },
    result: {
      imported: '已导入 {n} 个项目',
      failed: '{n} 个作品导入失败',
      none: '没有导入任何项目'
    }
  },
  detail: {
    title: '项目详情',
    notFound: '找不到该项目',
    packs: { title: '包', empty: '没有识别到包', minEngine: '引擎 ≥ {v}' },
    tabs: { overview: '概览', info: '信息', testing: '开发测试', review: '审查', platform: '平台' },
    bindingsSummary: '已关联 {n} 个平台组件',
    toPlatform: '查看平台关联',
    git: {
      title: '版本控制',
      unavailable: '没有可用的 Git，设置好后可以一键初始化仓库。',
      notRepo: '这个项目还不是 Git 仓库。',
      toSettings: '前往设置',
      init: '初始化仓库',
      initDone: '已初始化仓库',
      branch: '分支',
      noBranch: '无分支',
      changes: '改动',
      clean: '没有未提交的改动',
      changesValue: '{n} 处未提交的改动',
      sync: '同步',
      syncValue: '领先 {ahead}，落后 {behind}',
      remote: '远程',
      noRemote: '未设置',
      commits: '提交',
      noCommits: '还没有提交',
      commit: '提交全部改动',
      publish: '创建 GitHub 仓库并推送',
      githubLogin: '登录 GitHub 后可以创建远程仓库',
      push: '推送',
      pushed: '已推送',
      nested: '项目位于上层仓库 {root} 中，提交只包含项目目录内的改动。',
      moreFiles: '还有 {n} 处改动'
    },
    commit: {
      title: '提交全部改动',
      message: '提交说明',
      placeholder: '例如：添加新物品',
      submit: '提交',
      done: '已提交'
    },
    publish: {
      title: '创建 GitHub 仓库并推送',
      name: '仓库名',
      nameInvalid: '只能包含字母、数字、短横线、下划线与点',
      private: '私有仓库',
      submit: '创建并推送',
      done: '已推送到 GitHub'
    },
    bindings: {
      title: '平台绑定',
      empty: '尚未关联平台组件',
      channels: { pe: '手机版' },
      others: '其他账号',
      bind: '关联平台组件',
      unbind: '解除关联',
      unbindContent: '解除与组件 {id} 的关联？只修改项目中的 .mcwb/workbench.json。',
      bound: '已关联',
      unbound: '已解除关联'
    },
    picker: {
      title: '关联平台组件',
      search: '搜索组件名称或 ID',
      empty: '没有找到组件',
      bound: '已关联',
      mismatch: '类别不一致',
      submit: '关联'
    },
    delete: {
      title: '删除项目',
      content: '项目文件夹将移到系统回收站。',
      runningWarning:
        '当前有 {n} 个开发测试正在运行，直接删除会因文件被占用而失败。删除前将先停止这些测试。',
      prompt: '输入项目名“{name}”以确认',
      submit: '删除',
      stopAndSubmit: '停止测试并删除'
    }
  }
}
