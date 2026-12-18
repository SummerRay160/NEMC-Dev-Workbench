/** 收益管理的界面文本（简体中文，源语言）。 */
const income = {
  meta: '手机版收益查看与中国版收益结算',
  demoNotice: '当前是演示账号：收益数据为虚构，结算、快递单号与申诉只改变演示数据。',
  signedOut: {
    title: '尚未登录开发者平台',
    desc: '登录后可以查看收益与申请结算。',
    action: '登录开发者平台'
  },
  tabs: { view: '收益查看', settle: '收益结算' },
  kinds: { pe: '模组', lobby: '联机大厅商品', adv: '广告' },
  scope: { view: '手机版', settle: '中国版' },
  common: {
    search: '搜索',
    reset: '重置',
    total: '共 {n} 条',
    back: '返回',
    pending: '待出',
    none: '无',
    yuan: '￥{n}',
    minusYuan: '-￥{n}',
    confirm: '确认',
    submit: '提交',
    more: '更多操作',
    notice: '提示'
  },
  list: {
    itemId: '模组ID',
    itemName: '模组名称',
    createdAt: '上传时间',
    keyword: 'ID/名称',
    itemIdPlaceholder: '输入模组ID',
    itemNamePlaceholder: '输入模组名称',
    keywordPlaceholder: '输入ID/名称',
    viewIncome: '查看收益'
  },
  adv: {
    itemId: '组件ID',
    itemName: '模组名',
    startedAt: '开始时间',
    month: '月份',
    watchTimes: '月浏览次数',
    downloadTimes: '月广告下载量',
    cpmValue: '当月单次视频播放价值',
    income: '当月结算收益',
    uncalculated: '暂未计算收益'
  },
  stats: {
    title: '{name} 收益统计',
    from: '起始日期',
    to: '结束日期',
    shortcuts: {
      yesterday: '昨天',
      week: '最近一周',
      month: '最近一个月',
      quarter: '最近三个月',
      halfYear: '最近半年'
    },
    refundLabel: '订单状态',
    refund: { all: '全部', refunding: '退款中', refunded: '已退款' },
    orderId: '订单id',
    playerId: '玩家id',
    nickname: '玩家昵称',
    productName: '消费物品',
    query: '查询',
    export: '导出查询结果',
    exported: '已保存到 {path}',
    totalLabel: '总收益',
    pickRange: '请选择 起始日期 与 结束日期',
    overYear: '选择的日期跨度不能超过一年',
    emptyInitial: '请选择日期时间段后进行查询',
    emptyLoading: '查询中...',
    emptyResult: '您所查询 {from} 至 {to} 时间段暂无收益',
    cards: {
      diamonds: '钻石',
      points: '绿宝石',
      orders: '订单数',
      share: '分成金额',
      shareHint: '钻石'
    },
    trend: '每日消费金额',
    columns: {
      orderId: '订单ID',
      date: '日期',
      playerId: '玩家ID',
      priceType: '价格类型',
      price: '商品价格',
      discount: '折扣状态',
      purchaseLimit: '限购数量',
      shareRate: '分成比例',
      amount: '消费金额',
      status: '订单状态',
      shareAmount: '分成金额',
      product: '消费物品',
      actions: '操作'
    },
    unlimited: '不限购',
    view: '查看',
    priceTypes: {
      diamond: '钻石',
      point: '绿宝石',
      nosale: '非卖品',
      gift: '承接礼包',
      free: '免费'
    }
  },
  order: {
    title: '查看订单详情信息',
    orderId: '订单ID',
    time: '订单时间',
    playerId: '玩家ID',
    amount: '消费金额',
    product: '消费物品',
    events: '相关事件时间',
    event: '事件',
    eventTime: '时间',
    noRecord: '暂无发生记录',
    limit: '仅支持查询180天内的数据'
  },
  settle: {
    columns: {
      month: '月份',
      platform: '平台',
      appliedAt: '结算申请时间',
      income: '当前月收益',
      available: '累计可结算收益',
      diamonds: '消耗钻石',
      incentive: '激励金额',
      penalty: '罚款金额',
      playPlan: '畅玩计划收益',
      usage: '网络服预估用量成本',
      tax: '税费',
      status: '当前进度',
      actions: '操作'
    },
    platforms: { pe: '手机端', pc: '电脑端' },
    noApply: '无申请信息',
    whitelistOpen: '限时开放提现入口',
    tips: {
      developerShare: '开发者分成: {n}',
      allowance: '优惠津贴: {n}',
      tax: '税费: ￥{n}',
      rate: '兑换比例: {r}',
      cash: '现金收益: ￥{n}',
      notEnough: '累计收益不满{min}元，无法结算',
      monthLine: '{month}：￥{n}',
      refund: '组件应急退款扣除 {id}：￥{n}',
      penaltyTotal: '应扣费用：￥{n}',
      penaltyPaid: '实扣费用：￥{n}',
      penaltyDue: '待扣费用：￥{n}',
      penaltyDetail: '扣费明细：',
      penaltyLine: '性能罚款 {id}：￥{n}'
    },
    status: {
      init: '未结算',
      fail: '结算失败',
      applying: '结算中',
      pay_success: '已打款',
      pay_fail: '打款失败',
      need_modify: '结算信息待更正',
      other: '---'
    },
    actions: {
      start: '开始结算',
      retry: '重新结算',
      reapply: '重新申请结算',
      express: '提交快递单号',
      appeal: '申诉',
      detail: '查看详情'
    },
    reapplyTitle: '提示',
    reapplyContent:
      '将为该笔失败的结算重新发起打款申请，请确认结算信息无误后继续。是否重新申请结算？',
    reapplyOk: '确认重新申请',
    stateChanged: '当前状态无法执行结算操作，请刷新页面后重试',
    infoReviewing: '结算信息审核中，请耐心等待',
    infoNeedUpdate: '结算信息有误，请先到开发者平台网页端更正结算信息',
    cards: {
      available: '累计可结算收益',
      availableHint: '{month} · 手机端与电脑端',
      income: '近 {n} 个月收益',
      incentive: '激励金额合计'
    },
    trend: '每月收益 (元)',
    retry: '重新加载'
  },
  info: {
    title: '结算信息',
    diamonds: '本月消耗钻石总数：{n}',
    income: '本月分成流水：{n}元 (包括优惠津贴{m}元)',
    tax: '提交税费：￥{n}',
    taxIncome: '本月税后流水：￥{n}',
    method: '发票提交方式：{m}',
    privateHint:
      '供应商名称、收款银行与银行卡号不在工作台显示；需要查看或修改结算信息，请到开发者平台网页端完成。',
    invoiceLabel: '上传电子发票',
    invoiceFormat: '限制格式：png、jpg、jpeg、pdf',
    invoiceSize: '限制大小：8M',
    invoiceRequired: '请上传电子发票',
    submit: '确认提交',
    confirmTitle: '确认提交结算申请',
    confirmContent:
      '将为 {month} {platform}向平台发起结算 (打款) 申请，金额以平台核算为准，提交后不能撤回。是否继续？',
    submitted: '已成功提交结算请求，请耐心等待'
  },
  methods: {
    individual_withhold: '个人开发者代扣代缴',
    individual_owned: '个人开发者自备税票',
    company_owned: '公司开发者自备税票'
  },
  detail: {
    title: '收益详情',
    developerShare: '开发者分成',
    allowance: '优惠津贴',
    allowanceNote: '(已计入分成流水)',
    tax: '税费',
    rate: '兑换比例',
    cash: '现金收益',
    submittedTax: '提交税费',
    techFee: '技术服务费',
    adjust: '扣款',
    actual: '实际收益',
    method: '发票提交方式',
    privateHint: '供应商名称、收款银行与银行卡号请到开发者平台网页端查看。',
    steps: {
      start: '开始结算',
      review: '财务审核',
      paying: '打款中',
      paid: '已打款',
      payFail: '打款失败',
      reviewFail: '审核未通过'
    }
  },
  appeal: {
    title: '申诉',
    reason: '申诉原因',
    reasons: { abnormalFlow: '流水异常', wrongCard: '卡号错误', bankChange: '开户银行修改' },
    detail: '详细描述',
    detailRequired: '请输入详细描述',
    detailMin: '详细描述至少8个字符',
    confirmTitle: '确认提交申诉',
    confirmContent: '申诉会转入平台人工处理，结果通过邮件答复。是否提交？',
    doneTitle: '提交成功',
    doneContent: '已提交申诉，请关注邮件答复。'
  },
  express: {
    title: '请输入快递单号',
    hint: '请注意正确填写，填写后无法更改',
    placeholder: '8 到 20 位字母或数字',
    invalid: '请准确填写您的快递单号，注意位数长度',
    confirmTitle: '确认快递单号',
    confirmContent: '快递单号 {id} 提交后无法更改，是否提交？',
    done: '已提交快递单号，请关注结算进度。'
  },
  agreement: {
    title: '开发者激励计划服务协议',
    agree: '同意',
    disagree: '不同意',
    loadFailed: '网络错误，请刷新本页重试',
    loading: '加载中...'
  }
}

export default income
