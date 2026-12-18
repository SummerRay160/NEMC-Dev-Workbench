/** 项目页（工具栏、分组、视图、卡片、右侧面板）与测试存档页的文本（简体中文，源语言）；并入 projects。 */
export default {
  toolbar: {
    search: '搜索名称、分类、路径或组件 ID',
    searchHints: {
      name: '搜索项目名称…',
      category: '搜索分类或标签…',
      path: '搜索本地路径…',
      component: '搜索关联组件 ID…'
    },
    group: '分组',
    view: '视图',
    highlight: '高亮关联项目'
  },
  filters: {
    all: '全部',
    update: '可发布更新',
    review: '审核与处理中',
    todo: '待提交 / 未通过',
    unbound: '未绑定平台',
    related: '有关联',
    attention: '需处理'
  },
  groupBy: { time: '时间', status: '状态', series: '系列' },
  views: { grid: '卡片', list: '列表', graph: '关系图' },
  groups: {
    time: { today: '今天', yesterday: '昨天', week: '7 天内', month: '本月更早', older: '更早' },
    status: {
      update: '可发布更新',
      review: '审核与处理中',
      todo: '待提交 / 未通过',
      done: '已上架 / 已通过',
      unbound: '未绑定平台',
      other: '平台状态未知'
    },
    series: '{name} 等 {n} 个',
    solo: '独立项目'
  },
  relations: { depends: '前置依赖' },
  graph: { hint: '单击选中、双击打开；开启高亮后与选中项目无关的项目淡出' },
  columns: {
    project: '项目',
    status: '状态',
    relations: '关系',
    version: '版本',
    git: 'Git',
    modified: '修改'
  },
  card: {
    updatable: '可更新 {v}',
    unbound: '未绑定平台',
    statusUnknown: '平台状态未知',
    depends: '依赖 {n}',
    dependents: '被依赖 {n}',
    noRelations: '无关联项目',
    missingDeps: '缺少前置 {n}'
  },
  inspector: {
    detail: '项目详情',
    toggle: '右侧面板',
    collapse: '收起右侧面板',
    expand: '展开右侧面板',
    publish: '发布',
    bind: '绑定平台',
    loading: '读取中…',
    repo: '本地仓库',
    branch: '分支',
    changes: '{n} 改动',
    lastCommit: '最近提交',
    manifest: 'manifest',
    platform: '开发者平台',
    componentId: '组件 ID',
    version: '版本',
    playPlan: '畅玩计划',
    joined: '已加入',
    notJoined: '未加入',
    unboundHint: '尚未绑定平台组件。绑定后可以在这里查看审核状态与版本。',
    relations: '关系',
    noRelations: '暂无关联。可以在项目详情的概览中添加前置，manifest 中声明的依赖也会自动识别。',
    dependsOn: '依赖于',
    dependsOnHint: '本项目使用了',
    dependedBy: '被依赖',
    dependedByHint: '使用了本项目',
    noSaves: '暂无测试存档'
  },
  time: { now: '刚刚', minutes: '{n} 分钟前', hours: '{n} 小时前', days: '{n} 天前' },
  packShort: { behavior: 'BP', resource: 'RP' },
  saves: {
    count: '{n} 个测试世界',
    emptyTitle: '还没有测试存档',
    emptyDesc: '在项目详情的“开发测试”中启动一次测试，游戏创建的世界会出现在这里。',
    toProjects: '前往项目',
    openProject: '打开项目',
    unknownProject: '已移除的项目'
  }
}
