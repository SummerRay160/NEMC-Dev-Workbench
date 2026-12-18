/** 项目的封面与背景、前置模组、平台页（简体中文，源语言）；并入 projects。 */
export default {
  appearance: {
    edit: '封面与背景',
    cover: '更换封面',
    background: '更换背景',
    fromFile: '从文件选择…',
    coverPack: '使用包图标',
    coverPlatform: '从平台下载组件图标',
    coverGradient: '预设渐变',
    reset: '恢复默认',
    backgroundDefault: '使用封面效果 (默认)',
    saved: '已更新，记在项目的 .mcwb 中'
  },
  prereq: {
    title: '前置模组',
    add: '添加前置',
    edit: '编辑前置',
    addPlaceholder: '选择本机的项目',
    empty: '还没有前置模组。',
    missing: '本机缺失',
    missingHint: '前置在本机没有登记',
    fromManifest: '来自 manifest',
    record: '记录为前置',
    openRepo: '打开仓库',
    remove: '移除前置',
    removeConfirm: '移除前置“{name}”？同时从本项目 manifest 的依赖中删掉它的包。',
    added: '已添加前置',
    removed: '已移除前置',
    note: '前置会写入 .mcwb 中并随仓库同步，添加时同时写入本项目 manifest 的依赖；其他设备上的缺失会被标记。'
  },
  platform: {
    create: '新建平台组件',
    emptyHint: '还没有关联平台组件：可以关联已有的组件，或用这个项目新建一个。',
    notMine: '不是当前账号的组件',
    statusUnknown: '状态未读取到',
    statusBlocked: '当前为“{status}”，不能执行',
    categoryMismatch: '组件类别 ({component}) 与项目类型 ({project}) 不一致',
    otherCategory: '其他类别',
    queueTitle: '机审排队',
    queueFallback: '当前机审队列共 {n} 个组件，是否继续？',
    continue: '继续',
    queueDeclined: '没有确认排队，未提交',
    batchLead: '逐个提交选中的组件，每个组件单独执行。',
    done: '已提交',
    close: '完成',
    runOn: '对 {n} 个组件执行',
    update: {
      title: '更新',
      push: '推送到平台',
      pushSelfTest: '推送并自测',
      lead: '把项目打包后上传到勾选的组件：将会依次打开各组件的编辑页，确认并保存后自动打开下一个。',
      go: '打包并依次打开编辑页 ({n} 个)',
      viaEditor: '逐个在编辑页确认',
      direct: '直接推送 (不打开编辑页)',
      directTitle: '{action}：直接推送',
      directLead:
        '不打开编辑页：沿用各组件在平台上现有的信息，只换成项目新打包的资源包，信息不完整的组件会跳过。',
      goDirect: '直接推送 ({n} 个)',
      onlineTag: '将调用更新接口',
      onlineNotice: '已选中 {n} 个已上架组件，推送时将直接调用更新接口写入新版本。',
      onlineNoticeSelfTest:
        '已选中 {n} 个已上架组件，推送时将先调用更新接口写入新版本，随后提交机审自测。'
    },
    uuids: {
      setting: '每个组件使用各自的 UUID',
      settingHint: '推荐开启：平台不允许两个模组的 UUID 相同。同一个组件之后的推送沿用同一套。',
      hint: '第一次推送的组件在行内选择 UUID 方式，记在项目的 .mcwb 中，之后推送沿用。',
      sourceShort: '沿用源码 UUID',
      mappedShort: '生成新的一套',
      oneSource: '只能有一个组件沿用源码中的 UUID，其他组件请选择生成新的 UUID。',
      reset: '包的 UUID 已变化，推送的 UUID 设置已重置，下次推送时重新选择。'
    },
    actions: {
      title: '操作',
      selfTest: '机审自测',
      selfTestNoCheck: '免机审自测',
      applyReview: '全部提审',
      hint: '只有状态允许的组件可以选中执行。'
    }
  }
}
