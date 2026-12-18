/** 活跃激励专区、作品推广券与折扣券活动的界面文本（简体中文，源语言）。 */
const incentive = {
  meta: '激励活动、激励金历史与作品推广券',
  demoNotice: '演示账号：数据均为虚构，写操作只改变本次运行中的演示数据。',
  total: '共 {n} 条',
  failed: '加载失败，请稍后重试',
  retry: '重新加载',
  signedOut: {
    title: '尚未登录开发者平台',
    desc: '登录后可以参加激励活动、查看激励历史并使用作品推广券。',
    action: '添加账号'
  },
  tabs: {
    center: '激励活动中心',
    history: '激励历史',
    coupons: '作品推广券',
    rights: '权益中心'
  },
  rights: {
    title: '权益中心',
    desc: '开发者平台尚未在权益中心提供内容。'
  },
  agreement: {
    title: '开发者激励计划服务协议',
    loading: '正在读取协议…',
    loadFailed: '网络错误，请稍后重试',
    agree: '同意',
    disagree: '不同意'
  },
  fund: {
    title: '本月激励金',
    history: '查看获取历史'
  },
  center: {
    noBanner: '暂无活动，敬请期待',
    activities: '激励活动',
    joined: '已参与',
    join: '前往参与',
    empty: '暂无数据',
    period: '{from} ~ {to}'
  },
  tags: {
    '1': '即将开始',
    '2': '最新活动',
    '3': '我参与的',
    '4': '结算中',
    '5': '公示中',
    '6': '结算完成',
    '7': '往期活动'
  },
  detail: {
    back: '返回',
    info: '活动信息',
    time: '活动时间',
    signUpTime: '报名时间',
    reward: '活动奖励',
    condition: '参与要求',
    current: '当前状态',
    range: '{from} 至 {to}',
    introduce: '活动介绍',
    introduceEx: '活动说明',
    notice: '活动公示',
    submit: '活动模组提交',
    submitTips: '提交条件',
    notFound: '活动不存在或已下线',
    none: '-'
  },
  status: {
    ended: '已结束',
    signUpOpen: '开放报名',
    publicity: '公示中',
    autoJoined: '已自动参与',
    joined: '已参与'
  },
  signUp: {
    joined: '报名成功',
    open: '报名',
    notStarted: '报名未开始',
    ended: '报名已结束',
    ineligible: '未达报名条件',
    notStartedTip: '活动还未开始报名，将在 {at} 开始报名，敬请期待。',
    endedTip: '活动报名已结束，请关注其他活动。',
    ineligibleTip: '未达活动报名要求，请关注其他活动。',
    success: '报名成功'
  },
  submit: {
    limit: '报名模组上限',
    expand: '展开',
    collapse: '收起',
    valid: '可参与模组',
    price: '价格',
    add: '立即报名',
    addBatch: '批量报名',
    reviewing: '已报名模组',
    remove: '取消报名',
    removeBatch: '批量取消',
    accepted: '已参与模组',
    idPlaceholder: '输入模组ID',
    namePlaceholder: '输入模组名称',
    search: '搜索',
    reset: '重置',
    duplicate: '{name}已提交报名，请不要重复提交',
    selectFirst: '请先勾选模组',
    added: '模组报名成功',
    removed: '取消报名成功',
    removeTitle: '取消报名',
    removeContent: '确认取消 {n} 个模组的活动报名？取消后可以在报名期内重新提交。',
    confirm: '确认',
    empty: '暂无数据'
  },
  history: {
    month: '时间',
    source: '来源',
    amount: '激励金额变动',
    status: '结算状态',
    fromSettlement: '点击查看历史激励',
    statuses: { '0': '等待结算', '1': '结算中', '2': '已结算', '3': '结算异常' }
  },
  coupons: {
    emptyTitle: '你暂时没有获得作品推广券',
    mine: '我的推广券 ({n})',
    records: '使用记录 ({n} 曝光中)',
    use: '立即使用',
    none: '暂无推广券',
    expireAt: '有效期至：{date}',
    expiring: '即将过期：{date}',
    recordsNote: '只展示 60 天内的推广使用记录',
    types: { month: '月度奖励贡献' },
    columns: {
      task: '推广任务',
      item: '推广作品名称',
      period: '推广周期',
      status: '状态',
      actions: '操作'
    },
    usage: {
      waiting: '等待中',
      exposing: '曝光中',
      pending: '已完成，待发送',
      done: '已完成'
    },
    detail: '查看详情'
  },
  useCoupon: {
    title: '使用作品推广券',
    period: '推广周期',
    periodPlaceholder: '选择开始日期 (周六)',
    periodRange: '推广 {from} 至 {to}，共 7 天',
    item: '推广内容',
    itemPlaceholder: '输入作品名称搜索',
    rejectReason: '{name} ({reason})',
    coupons: '推广券选择',
    type: '类型',
    expire: '有效期至',
    submit: '提交',
    cancel: '取消',
    needStart: '请选择推广开始时间',
    needItem: '请选择符合条件的推广模组',
    needCoupons: '请至少选择一个推广券',
    confirmTitle: '使用作品推广券',
    confirmContent:
      '将使用 {n} 张推广券，为“{item}”在 {from} 至 {to} 增加推荐曝光。提交后推广券即被消耗，不能撤销。',
    success: '提交成功'
  },
  effect: {
    title: '作品推广券效果',
    id: '推广ID',
    period: '推广周期',
    item: '推广内容',
    coupons: '推广券',
    exposureTitle: '作品推广券能够优先增加作品曝光',
    exposureLead: '使用作品流量推广券后：',
    shownUp: '曝光人次上升到正常推荐通道的 {n} 倍',
    diamondAmountUp: '作品收益上升到正常推荐通道的 {n} 倍',
    qualityTitle: '作品推广券补充曝光质量',
    quality: '作品推广券增加的作品曝光转化质量“{q}”正常推荐通道',
    clickUp: '推广券通道位置的点击率为正常推荐通道位置的 {n} 倍',
    buyUp: '推广券通道位置的购买率为正常推荐通道位置的 {n} 倍',
    diamondUp: '推广券通道位置的单次曝光钻石收益为正常推荐通道位置的 {n} 倍',
    close: '关闭'
  },
  couponActivity: {
    tab: '折扣券活动',
    none: '暂无活动，敬请期待',
    period: '折扣活动生效时间',
    range: '折扣区间 ({min}-{max})',
    effect: '生效对象',
    currency: '折扣货币',
    diamond: '钻石',
    items: '参与模组',
    allItems: '本账号下所有钻石模组',
    effects: { all: '全体玩家', vip: '会员', fans: '粉丝' },
    columns: { name: '模组名称', id: '模组ID', type: '模组类型', subType: '子类型' },
    agree: '我要参与这次活动 (提交后不可撤销)',
    submit: '提交',
    applied: {
      reviewing: '已提交',
      reject: '未能参与',
      upcoming: '即将生效',
      active: '已生效'
    },
    confirmTitle: '参与折扣券活动',
    confirmContent:
      '参与“{name}”后，参与模组将在 {from} 至 {to} 按折扣 {discount} 向{target}出售。提交后不可撤销。',
    confirm: '确认提交',
    cancel: '取消',
    success: '提交成功'
  }
}

export default incentive
