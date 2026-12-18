/** 数据分析与作品榜单的界面文本（简体中文，源语言）。 */
const analytics = {
  meta: '手机版模组、广告、联机大厅商品与开发者账号的数据',
  demoNotice: '演示账号：数据为虚构，用于体验界面。',
  hidden: {
    title: '当前账号未开放数据分析',
    desc: '开发者平台暂未对当前账号开放数据分析。'
  },
  signedOut: {
    title: '尚未登录开发者平台',
    desc: '添加账号后可以查看作品的数据分析与榜单。',
    action: '添加账号'
  },
  categories: {
    pe: '模组',
    adv: '广告',
    lobby: '联机大厅商品',
    dape: '开发者账号'
  },
  platform: '手机版',
  pages: {
    track: '数据跟踪',
    summary: '数据汇总',
    months: '月度周期汇总',
    wishlist: '愿望单',
    refunds: '退款分析',
    performance: '性能分析'
  },
  common: {
    total: '共 {n} 条',
    date: '日期',
    export: '导出数据',
    exported: '已导出：{path}',
    noData: '暂无数据',
    startDate: '开始日期',
    endDate: '结束日期',
    startMonth: '开始月份',
    endMonth: '结束月份',
    to: '至'
  },
  range: {
    lastDays: '近{n}天',
    yesterday: '昨天',
    thisMonth: '当月',
    months3: '近三个月',
    months6: '近六个月',
    months12: '近十二个月',
    tooLong: '时间跨度不能大于{n}天',
    tooLongMonths: '时间跨度不能大于{n}个月',
    limit: '该项数据分析仅支持{date}后的分析',
    longDate: '{y}年{m}月{d}日'
  },
  metrics: {
    buys: '新增购买',
    downloads: '销售总量',
    diamonds: '收益',
    points: '绿宝石',
    dau: '日活',
    refundRate: '退款率',
    playtime: '人均游玩时长(min)',
    follows: '组件涨粉',
    shows: '展示数',
    fans: '粉丝数',
    wishlistAdds: '愿望单增量',
    wishlistRemoves: '愿望单移除',
    wishlistPurchases: '愿望单转化',
    wishlistGifts: '愿望单赠送'
  },
  refundRateHint: '当天销售的模组订单中，已经被确定完成退款的模组数量比例',
  track: {
    statsTitle: '数据统计',
    detailTitle: '全部资源跟踪明细',
    emptyTitle: '暂无数据',
    emptyDesc: '你还未发布作品，暂无可跟踪数据',
    emptyHint: '点击广场页右上角“发布新资源”按钮去发布',
    line: '折线图',
    pie: '扇形图',
    zeroTitle: '数值为0的模组:',
    daily: '日汇总'
  },
  compare: {
    label: '对比资源',
    query: '查询资源',
    top: 'Top10资源',
    daily: '每日汇总',
    add: '添加对比',
    addResource: '添加资源',
    addModule: '添加模组',
    remove: '移除',
    needItems: '请先选择资源',
    emptyHint: '还没有对比资源：点“添加对比”自选，或点“Top10资源”按当前指标取前 10 名',
    topApplied: '已换成当前指标的前 {n} 名',
    topEmpty: '平台没有返回 Top10 数据，已保留当前选择',
    title: '对比项设置',
    placeholder: '输入进行前缀模糊搜索名称',
    lobbyPlaceholder: '输入联机大厅名称进行前缀模糊搜索商品',
    selected: '已选资源 {n}/{max}',
    clear: '清除已选资源',
    recent: '最近',
    mine: '我的模组',
    overLimit: '不能选择超过{n}个资源',
    loading: '数据加载中，请稍后',
    confirm: '确认',
    cancel: '取消'
  },
  columns: {
    date: '日期',
    itemId: '资源ID',
    itemName: '资源名称',
    uploadTime: '上传时间',
    buys: '新增购买',
    downloads: '销售总量',
    diamonds: '收益',
    points: '绿宝石',
    dau: '日活',
    playtime: '玩家平均游戏时长(分钟)',
    refundRate: '退款率',
    follows: '组件涨粉',
    itemFollows: '模组涨粉',
    advStart: '开始时间',
    advEnd: '结束时间',
    shows: '展示次数',
    goodsId: '商品ID',
    goodsName: '商品名称',
    developerId: '开发者账号ID',
    nickname: '昵称',
    fans: '账号粉丝数',
    wishlistAdds: '愿望单增量',
    wishlistRemoves: '愿望单移除',
    wishlistPurchases: '愿望单转化',
    wishlistGifts: '愿望单赠送',
    month: '月份',
    totalDiamonds: '钻石流水',
    sharableFlow: '可分成流水',
    developerShare: '开发者分成',
    avgDau: '日均活跃',
    avgDayBuys: '日均新增购买',
    mau: '月活跃人数',
    monthShows: '展示数',
    advCpm: '单次曝光收益',
    advIncome: '当月广告收益',
    notCalculated: '暂未计算收益',
    refunds: '当天退款数',
    reason: '退款原因',
    reasonCount: '该原因退款数量',
    reasonRate: '退款原因当天占比'
  },
  summary: {
    noData: '所选时间段暂无数据'
  },
  wishlist: {
    statsTitle: '愿望单数据',
    detailTitle: '全部资源愿望单明细'
  },
  perf: {
    title: '模组性能数据查询',
    single: '单模组查询',
    singleHint: '查询单个模组的所有细化卡顿信息',
    multi: '多模组查询',
    multiHint: '同时查询多个模组的性能信息，用于性能横向对比',
    singleTitle: '{from}~{to} 模组卡顿数据　模组id: {id}',
    multiTitle: '{from}~{to} 模组性能数据',
    empty: '添加模组后查询性能数据',
    columns: {
      date: '日期',
      fps: '卡顿时平均帧率',
      fpsHint: '卡顿这一帧的帧率 (用来判断卡顿时玩家是否帧率骤降，可酌情作为优先修复条件)',
      avgTime: '平均卡顿时长(s)',
      avgTimeHint: '卡顿函数的帧耗时，可搭配方块探针快速分析逻辑重心',
      count: '卡顿次数',
      countHint: '抓取线上帧耗时>0.3秒的函数',
      module: '模块名称',
      funcName: '函数名称',
      itemId: '资源ID',
      itemName: '模组名称',
      loadTime: '平均加载时长 (预测)',
      forecastFps: '平均帧率 (预测)',
      forecastHint: '为大数据预测值，供参考',
      memory: '平均内存峰值',
      total: '卡顿总数'
    }
  },
  item: {
    back: '返回',
    title: '单组件数据',
    id: '模组ID:{id}',
    rating: '评分：',
    type: '资源类型',
    status: '模组状态',
    statsTitle: '数据统计',
    defaultHint: '默认查询近7天的数据',
    pass: '超越 {n}% 同类作品',
    self: '本模组',
    peer: '同类作品',
    sentence: '{metric} {value} 超过了 {n}% 的同类作品',
    detailTitle: '全部资源跟踪明细',
    missing: '请返回并选择模组进行查看',
    unknown: '-'
  },
  rank: {
    meta: '手机版作品的下载、畅销、热门与搜索榜单',
    tabs: {
      charts: '手游榜',
      hot: '手游热门飙升',
      search: '热门搜索',
      fresh: '新品热门'
    },
    freshHint: '过去一周值得关注的新品模组',
    categories: {
      mod: '模组',
      map: '地图',
      texture: '材质光影',
      lobby: '联机大厅'
    },
    boards: {
      free: '手游免费榜',
      paid: '手游畅销榜'
    },
    columns: {
      rank: '排行',
      name: '名称',
      place: '排名',
      module: '模组',
      hotRank: '热门排名',
      playtime: '玩家平均游玩时长(分钟)',
      rating: '评分与评价',
      updated: '最新版本时间',
      keyword: '搜索关键词',
      trend: '搜索趋势(近七天)',
      index: '搜索指数'
    },
    developer: '开发者:{name}',
    minutes: '{n}分钟',
    typeAvg: '分类平均时长{n}分钟',
    remarks: '近七天有{n}条评论',
    sinceUpdate: '距离上次更新{n}天',
    none: '--',
    tags: {
      newEntry: '新上榜',
      tenThousand: '万人评价',
      thousand: '千人评价',
      onRank: '上榜{n}天'
    },
    period: {
      placeholder: '请选择热门榜单',
      label: '{year}第{n}期 {from}-{to}'
    },
    card: {
      noImage: '暂无图片',
      rating: '评分:',
      downloads: '下载量:',
      playtime: '玩家平均游戏时长: {n}'
    },
    empty: '暂无数据'
  }
}

export default analytics
