/** 项目详情的“审查”页签（简体中文，源语言）；规则与差异表的说明在 review-rules，一起并入 review。 */
export default {
  run: {
    title: '模拟审查',
    help: '在本地按推断的机审流程检查推送时会上传的包：先按推送的方式打包，再逐阶段检查。\n结果只是本地检查的发现，不代表能通过机审；每条注明出处 (官方文档的错误码或 Python 模块白名单)。',
    content: '打包内容',
    world: '世界“{name}”',
    worldUnnamed: '世界',
    behavior: '行为包 {n}',
    resource: '资源包 {n}',
    sameAsPush: '与推送相同',
    python: 'Python 环境',
    pythonChecking: '正在读取…',
    pythonUnknown: '读取失败，审查时按实际的环境检查',
    noPython: '没有可用的 Python 2.7：审查时跳过语法、名字、导入、禁用调用与 pylint 检查',
    noModules: '{names} 不可用：审查时只检查语法、名字、导入与禁用调用，跳过 pylint',
    toSettings: '前往 设置 › 开发套件',
    last: '上次审查',
    never: '还没有审查过',
    start: '开始审查',
    cancel: '取消',
    blocked: {
      broken: '项目目录不可用',
      noType: '项目类型未知，不能按推送的方式打包',
      noWorld: '还没有世界，创建世界后才能审查',
      noPacks: '项目里没有包'
    }
  },
  stages: {
    package: '打包与解压',
    archive: '压缩包与文件名',
    packs: '包类型识别',
    structure: '目录结构',
    manifest: 'manifest',
    json: 'JSON',
    content: '资源内容',
    python: 'Python 脚本'
  },
  severity: { error: '错误', warning: '警告' },
  counts: { error: '错误 {n}', warning: '警告 {n}' },
  result: {
    title: '审查结果',
    help: '本地检查的发现，按推断的机审顺序分阶段列出。\n错误：机审实测会报。\n警告：文档或平台不让用，机审是否拦截未实测。\n机审每次只返回一个错误码，所以标出第一个有错误的阶段。',
    pending: '还没有审查结果，开始审查后在这里按阶段列出。',
    recognized: '识别为',
    recognizedWorld: '世界',
    recognizedNone: '没有识别出包或世界',
    archive: '压缩包',
    archiveValue: '{files} 个文件，{size}，用时 {seconds} 秒',
    scripts: '脚本检查',
    show: '显示',
    all: '全部 {n}',
    firstFailing: '平台可能在这里停止',
    none: '没有发现问题',
    skipped: '已跳过',
    showAll: '显示全部 {n} 条',
    code: '错误码 {code}',
    whitelist: '白名单',
    openFile: '在 VS Code 中打开这一行',
    gap: '口径不一致',
    suggest: '建议：{text}',
    gapUnknown: '机审环境与游戏运行时、白名单在这里不一致',
    copy: '复制报告',
    copied: '已复制报告',
    empty: '本地检查没有发现问题',
    emptyHint: '不代表能通过机审'
  },
  python: {
    ran: 'Python {python} · pylint {pylint} · mc-netease-sdk {sdk} · {files} 个 .py 文件',
    partial: '{reason}：只检查了语法、名字、导入与禁用调用 ({files} 个 .py 文件)',
    skipped: '{reason}：跳过了脚本检查',
    reasons: {
      no_python: '没有可用的 Python 2.7',
      no_pylint: '没有 pylint',
      no_sdk: '没有 mc-netease-sdk',
      no_scripts: '包里没有 .py 文件',
      lint_failed: 'pylint 运行出错 (详情见日志)',
      timeout: '脚本检查超过 10 分钟',
      failed: '启动脚本没能完成 (详情见日志)',
      unknown: '原因未知'
    }
  },
  report: {
    title: '模拟审查 - {name} ({time})',
    note: '本地检查的结果，不代表能通过机审'
  }
}
