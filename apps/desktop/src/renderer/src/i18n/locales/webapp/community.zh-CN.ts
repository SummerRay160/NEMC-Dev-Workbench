/** 玩家反馈、系统消息、问题与反馈中心的界面文本（简体中文，源语言）。 */
const community = {
  common: {
    total: '共 {n} 条',
    search: '搜索',
    confirm: '确定',
    exported: '已导出'
  },
  signedOut: {
    title: '还没有登录开发者平台',
    desc: '登录或使用演示数据后即可查看。',
    action: '添加账号'
  },
  images: { title: '图片预览', count: '{index} / {total}' },
  reply: {
    confirmTitle: '确认提交回复',
    confirm: '回复提交后不能撤回，请确认内容：',
    submitted: '提交成功'
  },
  detail: {
    close: '收起详情',
    stars: '玩家评分',
    replies: '开发者回复',
    uid: 'UID {uid}',
    replyTo: '回复 {name}…',
    replyAgainTo: '再次回复 {name}…'
  },
  feedback: {
    meta: '查看并回复玩家对作品的反馈，导出退款备注，管理评论',
    tabs: { feedback: '玩家反馈管理', refund: '退款备注导出', comment: '评论管理' },
    keyword: '输入模组ID、名称',
    typePlaceholder: '请选择筛选类型',
    types: {
      '0': '故障问题反馈',
      '1': '玩法建议与意见',
      '2': '内容被侵权提醒',
      '3': '其他',
      '4': '组件冲突',
      '5': '“我的山头”问题反馈',
      '6': '性能反馈'
    },
    replyAll: '所有回复类型',
    replyCount: { '0': '未回复', '1': '回复一次', '2': '回复两次' },
    server: { formal: '正式服', tech: '先锋服测试' },
    exportAll: '导出所有筛选反馈',
    exportHint: '暂不支持批量导出玩家反馈时带上的游戏内容日志',
    empty: '暂无更多反馈',
    columns: {
      item: '相关模组',
      createdAt: '反馈日期',
      type: '反馈类型',
      content: '反馈内容',
      images: '图片',
      nickname: '玩家昵称',
      status: '回复状态'
    },
    conflictTypes: { '0': '界面元素遮挡', '1': '内容缺失', '2': '功能互相影响', '3': '其他' },
    conflictLine: '{detail} (冲突类型：{types}；相关模组：{mods})',
    generateLog: '生成日志',
    downloadLog: '日志下载',
    logPacking: '日志正在打包中，请稍后尝试',
    dialog: {
      itemId: '模组ID',
      hint: '反馈回复后，将会与原回复内容一同组成复邮件发送到开发者邮箱',
      submit: '反馈回复'
    }
  },
  refund: {
    platformAll: '全部平台',
    reasonAll: '全部退款原因',
    reasons: {
      expectation: '模组内容不符合我的预期',
      bugs: '模组bug过多，影响正常使用',
      mismatch: '模组内容与宣传不符',
      mistake: '我不小心购买此模组',
      boring: '不好玩',
      difficulty: '模组游玩难度过高',
      performance: '我的设备未达到性能要求',
      other: '其他 (请填写给开发者的备注)'
    },
    exportAll: '导出所有筛选数据',
    empty: '暂无数据',
    columns: {
      item: '相关模组',
      platform: '平台',
      date: '退款日期',
      reason: '退款原因',
      remarks: '退款备注',
      nickname: '玩家昵称',
      itemId: '模组ID'
    }
  },
  comment: {
    tags: {
      '0': '默认类型',
      '10': '问题求助',
      '20': '模组评测',
      '30': '玩法攻略',
      '40': '建议反馈',
      '50': '其他讨论',
      '60': '组件冲突'
    },
    tagPlaceholder: '请选择评论类型',
    repliedAll: '全部回复类型',
    unreplied: '未回复',
    replied: '已回复',
    exportAll: '导出所有筛选回复',
    empty: '暂无更多评论',
    columns: {
      item: '相关模组',
      publishedAt: '评论日期',
      tag: '评论类型',
      content: '评论内容',
      stars: '评分',
      nickname: '玩家昵称',
      status: '回复状态'
    },
    dialog: {
      itemId: '模组ID',
      hint: '评论回复后，将会在游戏内同步对玩家进行消息提醒；每条评论只能回复一次',
      submit: '评论回复'
    }
  },
  mail: {
    meta: '平台发来的公告、审核与收益通知，以及问题反馈的回复',
    nothing: '暂无系统消息',
    tabs: {
      all: '全部',
      unread: '未读',
      issue_feedback: '问题反馈',
      system_notice: '公告',
      review_notice: '审核通知',
      important_notice: '重要通知',
      income_notice: '收益通知'
    },
    search: '搜索邮件',
    markAll: '全标已读',
    markSelected: '标为已读',
    deleteRead: '删除已读',
    importantGroup: '未读重要通知',
    allGroup: '全部消息',
    time: { now: '刚刚', minutes: '{n}分钟前', hours: '{n}小时前', days: '{n}天前' },
    loadMore: '加载更多',
    publishedAt: '发布于 {time}',
    delete: '删除',
    attachment: '附件{n}：{name}',
    viewHistory: '查看本次反馈所有沟通记录',
    continue: '继续沟通回复',
    noMatch: '暂无符合条件的邮件',
    noneOfType: '暂无此类系统消息',
    pick: '选择左侧消息以查看',
    confirmTitle: '系统消息',
    markAllConfirm: '确定所有未读系统消息标记为已读吗？',
    markSelectedConfirm: '确定把选中的 {n} 条系统消息标记为已读吗？',
    marked: '已标记为已读',
    deleteReadConfirm: '确定删除选中的 {n} 条已读系统消息吗？删除后不能恢复。',
    deleteCurrentConfirm: '确定删除当前系统消息吗？删除后不能恢复。',
    deleted: '已删除'
  },
  support: {
    title: '问题与反馈中心',
    meta: '常见问题解答，以及向官方反馈开发中遇到的问题',
    tabs: { faq: '常见问题', submit: '反馈问题', record: '沟通记录' },
    faq: {
      search: '请输入关键词搜索',
      hits: '{current}/{total}',
      empty: '暂无常见问题',
      welcome: '欢迎来到问题反馈中心',
      welcomeDesc: '常见问题可点击左侧内容或搜索进行答疑',
      other: '反馈其他问题'
    },
    form: {
      types: {
        suggestion: '功能建议',
        bug: 'Bug反馈',
        review: '审核问题',
        plagiarism: '抄袭举报',
        server: '服务器问题',
        email: '开发者邮箱',
        other: '其他类型'
      },
      functions: {
        modsdk: 'Modsdk',
        apollo: 'Apollo',
        mcstudio: 'MCStudio',
        platform: '开发者平台',
        other: '其他功能',
        serverBug: 'bug反馈',
        machine: '机器申请',
        settle: '入驻二审申请',
        price: '价格反馈'
      },
      notice: '本功能仅用于进行问题与故障反馈，请勿用作其他用途。',
      type: '反馈类型',
      function: '功能类别',
      desc: '反馈描述',
      descPlaceholder: '请详细描述遇到的问题、出现的步骤与期望的结果',
      descRequired: '请填写反馈描述',
      contact: '联系方式',
      otherContact: '填写其他联系方式',
      contactPlaceholder: '未填写则默认联系开发者平台邮箱',
      attachmentHint:
        '工作台暂不支持上传附件；需要附件，或要提交信用分扣除申诉、不文明竞争反馈时，请在开发者平台网页端提交。',
      submit: '提交反馈',
      received: '我们已收到您的反馈，感谢您对网易我的世界的支持~',
      feedbackId: '反馈编号：{id}',
      viewHistory: '查看历史记录',
      again: '继续提交',
      continueTitle: '反馈ID：{id}'
    },
    history: {
      placeholder: '输入反馈编号',
      intro: '输入反馈编号查看沟通记录',
      empty: '暂无沟通记录',
      official: '官方回复',
      developer: '开发者',
      continue: '继续回复'
    }
  }
}

export default community
