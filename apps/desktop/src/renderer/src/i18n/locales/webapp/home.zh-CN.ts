/** 首页的界面文本（简体中文，源语言）。 */
const home = {
  greeting: {
    morning: '早上好，{name}',
    noon: '中午好，{name}',
    afternoon: '下午好，{name}',
    evening: '晚上好，{name}'
  },
  counters: {
    online: '已上架',
    reviewing: '审核中',
    mail: '未读消息'
  },
  prev: '上一张',
  next: '下一张',
  open: '打开',
  noBanner: '暂无活动',
  dataTitle: '最新数据 (截止昨日)',
  dataMore: '数据分析',
  stats: {
    monthDiamond: '本月钻石收益',
    dayDiamond: '昨日钻石收益',
    monthDownload: '本月资源下载数',
    dayDownload: '昨日资源下载数'
  },
  ref: {
    lastMonth: '上月',
    avg14: '14 天日均'
  },
  trend: {
    up: '↑ 高于{ref} {n}',
    flat: '→ 与{ref}持平 {n}',
    down: '↓ 低于{ref} {n}'
  },
  worksTitle: '最近作品',
  worksAll: '上架管理',
  worksEmpty: '还没有组件',
  todoTitle: '待处理',
  todoEmpty: '暂无待处理事项',
  todo: {
    rejected: '{n} 个组件审核未通过',
    draft: '{n} 个组件待提交审核',
    mail: '有 {n} 条未读系统消息',
    activity: '作品活动有新的活动',
    credit: '信用分有新动态',
    wishlist: '愿望单分析已开放'
  },
  newsTitle: '新闻资讯',
  newsEmpty: '暂无新闻资讯',
  activityTitle: '平台活动',
  signedOut: {
    title: '尚未登录开发者平台账号',
    desc: '登录账号或使用演示数据后，即可在首页查看最新数据、最近作品、待处理事项与平台动态。',
    action: '添加账号'
  }
}

export default home
