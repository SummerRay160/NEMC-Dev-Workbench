/** 开发者中心：等级、月度贡献、信用分、协作成员的界面文本（简体中文，源语言）。 */
const developer = {
  meta: '开发者等级、月度能力贡献、信用分与协作成员',
  demoNotice: '演示账号：数据均为虚构，写操作只改变本次运行中的演示数据。',
  tutorial: '等级说明',
  total: '共 {n} 条',
  signedOut: {
    title: '尚未登录开发者平台',
    desc: '登录后可以查看开发者等级、能力贡献与信用分，并管理协作成员。',
    action: '添加账号'
  },
  failed: {
    title: '开发者中心加载失败',
    desc: '读取开发者等级时出错，请稍后重试。',
    retry: '重新加载'
  },
  hidden: {
    title: '开发者等级暂未开放',
    desc: '开发者平台没有为该账号开放开发者等级页面。'
  },
  tabs: {
    level: '基础等级',
    contribution: '月度能力贡献',
    credit: '信用分',
    members: '协作成员管理',
    creditSub: '{n}分'
  },
  level: {
    currentClass: '当前阶',
    progress: '升级进度',
    exp: '当前经验',
    threshold: '下一级门槛',
    full: '经验已满',
    max: 'MAX',
    lv: 'LV.{n}',
    upgrade: '即将升阶',
    next: '下一阶',
    achieved: '升阶任务已完成',
    pending: '升阶任务未完成',
    task: '请完成升阶任务:',
    topClass: '已到达最高阶，继续积累经验冲击 MAX。'
  },
  contribution: {
    title: '模组月度能力贡献情况',
    board: '模组榜',
    month: '{year}年{month}月',
    monthLabel: '统计月份',
    achieved: '你已获得成就: {name}',
    none: '暂无数据',
    noneDesc: '暂无能力贡献数据',
    idle: '{month}你暂未产生任何能力贡献值',
    rank: '排名',
    score: '能力贡献指数',
    tiers: {
      t1: '一览众山小',
      t2: '起飞时刻',
      t3: '奋斗老铁',
      t4: '闲鱼潜水',
      t5: '躺平的村民',
      none: '暂无结果'
    },
    board10: '模组能力贡献榜',
    top10: '只展示前 10 名',
    self: '我',
    empty: '本月暂无排行数据',
    columns: {
      rank: '能力贡献排行榜',
      developer: '开发者信息',
      score: '能力贡献指数'
    }
  },
  credit: {
    title: '当前信用分',
    score: '{n}/12',
    status: { excellent: '信用极好', good: '信用良好', poor: '信用极差' },
    records: '违规记录',
    columns: {
      date: '日期',
      level: '违规级别',
      description: '违规描述',
      status: '状态',
      actions: '操作'
    },
    recordStatus: { active: '生效中', expired: '已过期', unknown: '未知' },
    date: '{y}年{m}月{d}日',
    appeal: '我要申述',
    appealDemo: '演示账号不提供申诉入口，真实账号会打开开发者平台的问题反馈页。',
    empty: '没有违规记录'
  },
  members: {
    searchPlaceholder: '输入成员名称',
    search: '搜索',
    selfCore: '添加同通行证游戏账号为核心成员',
    selfCoreTitle: '核心成员',
    selfCoreOn: '是否确认添加同通行证游戏账号为核心成员？',
    selfCoreOff: '是否确认取消同通行证游戏账号为核心成员？',
    done: '操作成功',
    add: '添加成员',
    limit: '协作成员已达上限 (50 人)，删除成员后才能继续添加。',
    columns: {
      member: '成员 ({n}位协作成员)',
      core: '核心成员',
      developer: '是否有协作开发权限',
      beta: '手机版测试工具登录权限',
      status: '成员状态',
      auth: '实名状态',
      actions: '操作'
    },
    yes: '是',
    no: '否',
    status: { pending: '等待确认', accepted: '已确认', rejected: '已拒绝', unknown: '未知' },
    auth: { none: '未实名', waiting: '等待实名', done: '已实名', unknown: '未知' },
    actions: {
      permission: '权限设置',
      remove: '删除成员',
      revoke: '撤销',
      auth: '发起实名认证',
      more: '更多'
    },
    confirm: {
      ok: '确认',
      removeTitle: '删除成员',
      remove: '确认删除成员: {name}? 删除后对方将失去协作权限，需要重新邀请才能恢复。',
      revokeTitle: '撤销邀请',
      revoke: '确认撤销对 {name} 的邀请？撤销后对方无法再接受这次邀请。',
      authTitle: '发起实名认证'
    },
    removed: '删除成员成功',
    revoked: '撤销成功',
    authSent: '发起成功',
    empty: '还没有协作成员',
    noMatch: '没有匹配的成员',
    addDialog: {
      title: '添加成员',
      desc: '输入成员昵称进行添加',
      placeholder: '请输入成员昵称',
      exists: '该成员已存在，在列表中定位TA',
      required: '请输入成员昵称',
      searching: '正在查找…',
      found: '查找到：',
      confirmTitle: '添加成员',
      confirm: '确认邀请 {name} 成为协作成员？对方在开发者平台确认后生效。',
      added: '添加成功'
    },
    permission: {
      title: '成员权限设置',
      core: '设置为核心成员',
      beta: '测试版启动器登录权限',
      developer: '协作开发权限设置',
      develop: '开发阶段允许配置、部署与热更',
      online: '上线阶段允许控制台调试',
      download: '允许从云端列表下载源文件',
      replaceCoreTitle: '更换核心成员',
      replaceCore: '当前已有核心成员: {current}? 确认更换核心成员: {name}?',
      developerTitle: '设置协作开发权限',
      developerConfirm: '确认为该成员开启协作开发权限？',
      riskTitle: '风险提示',
      risk: '警告，该权限开启后，协作成员将可以直接下载源代码，可能存在模组被盗取的风险',
      save: '保存并应用',
      saveTitle: '保存成员权限',
      saveConfirm: '确认为 {name} 应用以下变更？',
      change: '{field}：{from} → {to}',
      success: {
        coreOn: '设置核心成员成功',
        coreOff: '取消核心成员成功',
        betaOn: '设置测试版启动器登录权限成功',
        betaOff: '取消测试版启动器登录权限成功',
        developerOn: '设置协作开发权限成功',
        developerOff: '取消协作开发权限成功',
        updated: '更新成功'
      },
      ursInvalidTitle: '不符合子账号条件',
      ursInvalid: '该账号不符合协作成员的条件'
    }
  }
}

export default developer
