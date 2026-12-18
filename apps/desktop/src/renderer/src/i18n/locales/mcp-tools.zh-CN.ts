/** MCP 工具列表的界面文本（简体中文，源语言）。 */
export default {
  workbench_status: { title: '工作台状态', desc: '账号、资源库、MCDK、开发包与 Tracy 是否就绪' },
  storage_overview: {
    title: '存储空间概览',
    desc: '存储根目录与测试数据、套件、日志、缓存的磁盘占用'
  },
  projects_list: { title: '列出项目', desc: '本地项目的类型、版本、路径、Git 状态与前置关系' },
  project_detail: { title: '项目详情', desc: '包与 manifest 依赖、前置、Git 改动、平台绑定' },
  project_create: { title: '新建项目', desc: '在资源库中按模板新建附加包、地图或材质项目' },
  project_add_dependency: { title: '添加前置项目', desc: '写入 .mcwb 与包的 manifest 依赖' },
  project_remove_dependency: { title: '移除前置项目', desc: '同时从 manifest 依赖中删除' },
  project_update_info: { title: '修改项目信息', desc: '名称、简介与标签 (.mcwb)' },
  project_update_packs: { title: '修改包信息与版本', desc: '各包 manifest 的名称、描述与版本' },
  project_pack_add: { title: '新增行为包或资源包', desc: '按模板新建包并更新 .mcwb 包列表' },
  project_pack_remove: { title: '移除项目包', desc: '把包文件夹移入回收站并从包列表移除' },
  project_rescan_packs: { title: '重新扫描项目包', desc: '重新识别目录里的包并更新 .mcwb' },
  project_pack_lists_sync: {
    title: '同步世界包列表',
    desc: '按项目包更新世界的行为包与资源包列表'
  },
  project_world_create: {
    title: '创建项目世界',
    desc: '为尚无世界的地图或联机大厅项目创建初始世界'
  },
  project_world_update: {
    title: '修改项目世界设置',
    desc: '修改 level.dat 与 levelname.txt 世界配置与规则'
  },
  project_uuid_plan: {
    title: '预览 UUID 重生影响',
    desc: '查看重生包 UUID 会影响的文件与依赖项目'
  },
  project_uuid_regenerate: {
    title: '重新生成包 UUID',
    desc: '重生包的 header/module UUID 并更新依赖'
  },
  project_bind: { title: '关联平台组件', desc: '把本地项目绑定到开发者平台组件' },
  project_unbind: { title: '解除平台组件关联', desc: '取消本地项目与平台组件的绑定' },
  project_git_init: { title: '初始化 Git 仓库', desc: '为本地项目初始化 Git 仓库' },
  project_set_remote: { title: '设置 Git 远程', desc: '设置或移除 origin 地址' },
  project_git_commit: { title: 'Git 提交改动', desc: '暂存并提交项目仓库中的改动' },
  project_git_push: { title: 'Git 推送远端', desc: '把当前分支推送到 origin 远端仓库' },
  project_set_cover: { title: '设置项目封面', desc: '包图标、预设渐变或平台组件图标' },
  project_review: { title: '模拟审查', desc: '按推断的机审流程检查推送时会上传的包' },
  project_review_result: { title: '模拟审查结果', desc: '上一次模拟审查的结果与运行中的进度' },
  project_remove: { title: '移除项目登记', desc: '仅从工作台取消登记，不删除本地文件' },
  project_delete: { title: '删除项目', desc: '将资源库内的项目目录移入系统回收站' },
  studio_ui_sessions: {
    title: '列出编辑器 UI 会话',
    desc: '查看当前打开的编辑器窗口、标签会话与未保存状态'
  },
  studio_ui_open: {
    title: '在编辑器打开 UI 文件',
    desc: '打开指定项目或 JSON UI 文件并聚焦编辑器窗口'
  },
  studio_ui_inspect: {
    title: '检查 UI 节点树与诊断',
    desc: '读取内存会话的节点树、布局坐标、文字与诊断'
  },
  studio_ui_screenshot: {
    title: '截取 UI 预览画面',
    desc: '离线渲染当前 UI 并返回 PNG 截图与诊断摘要'
  },
  studio_ui_design_assets: {
    title: '查询 UI 可用贴图与控件',
    desc: '枚举资源包叠层栈内合法的 pack:// 贴图路径与可引用控件 ref'
  },
  studio_ui_design_preview: {
    title: '提交 HTML 视觉设计预览稿',
    desc: '在零脚本沙箱中编译预览 HTML/CSS/SVG 视觉稿并支持 <mc-control> 与 pack:// 贴图'
  },
  studio_ui_mutate: {
    title: '单步编辑 UI 控件',
    desc: '在内存会话执行单步增删改 (默认写入独立草稿提案，确认后再应用画布)'
  },
  studio_ui_batch: {
    title: '原子批量编辑 UI 控件',
    desc: '原子事务执行多步 UI 修改 (默认写入独立草稿提案供前后画布对比)'
  },
  studio_ui_checkpoint: {
    title: '管理 UI 会话检查点',
    desc: '创建、列出或一键回滚内存会话检查点快照'
  },
  studio_ui_undo: {
    title: '撤销或重做 UI 编辑',
    desc: '在内存会话中执行撤销或重做并同步画布'
  },
  studio_ui_save: {
    title: '保存 UI 会话到磁盘',
    desc: '保留 JSONC 注释将当前内存修改原子写回磁盘'
  },
  studio_anim_sessions: {
    title: '列出模型动画会话',
    desc: '查看当前已打开的模型与动画会话状态、挂载片段及待应用草稿'
  },
  studio_anim_open: {
    title: '打开模型动画会话',
    desc: '打开项目模型动画文件或内置 steve / alex 虚拟角色骨架会话'
  },
  studio_anim_inspect: {
    title: '检视骨架与运动学状态',
    desc: '读取当前模型骨骼层级、约束、关键帧统计、姿态摘要与足部接地诊断'
  },
  studio_anim_render_sheet: {
    title: '渲染多视角接触表',
    desc: '按时间点与机位渲染 3D 预览接触表 PNG 与关键帧摘要'
  },
  studio_anim_pose_ik: {
    title: 'IK 摆姿与姿态调整',
    desc: '执行全身或局部 IK 解算、镜像姿态、足部接地与站姿归零并写入草稿'
  },
  studio_anim_simulate_physics: {
    title: '程序化物理模拟',
    desc: '在当前时间轴上模拟自由落体/抛体或弹簧骨骼动力学并生成关键帧草稿'
  },
  studio_anim_edit_timeline: {
    title: '原子批量编辑时间轴',
    desc: '在单次原子事务中批量增删改关键帧、循环设置、时间裁剪或缩放'
  },
  studio_anim_rig_config: {
    title: '配置骨架 Sidecar 与姿态库',
    desc: '读写关节限位、IK 链、物理骨骼组、地面偏移、骨骼别名与姿态预设库'
  },
  studio_anim_draft_ops: {
    title: '管理动画实时草稿',
    desc: '对比动画或骨架 Sidecar 草稿差异，并执行预览、应用或丢弃'
  },
  studio_anim_checkpoint: {
    title: '管理动画检查点与撤销重做',
    desc: '创建或恢复包含挂载动画与骨架 Sidecar 的检查点，或执行撤销/重做'
  },
  studio_anim_validate_save: {
    title: '校验并保存动画到磁盘',
    desc: '校验骨骼命名、限位与平台兼容性，原子写回文件并按需触发热重载'
  },
  testing_saves: { title: '测试存档', desc: '存档、运行状态、快照，以及 MCDK 的会话名' },
  testing_save: { title: '创建或编辑测试存档', desc: '仅创建新测试存档或保存已有存档的修改' },
  testing_launch: { title: '启动测试', desc: '新建或再次启动测试存档' },
  testing_stop: { title: '停止测试', desc: '结束运行中的游戏' },
  testing_reload: { title: '动态重载', desc: '脚本、资源、着色器、材质与粒子' },
  testing_logs: { title: '测试日志', desc: '完整的会话日志，可只看错误或增量读取' },
  testing_wait_log: {
    title: '等待日志命中',
    desc: '离箱等待完整会话日志出现匹配关键字或正则的行'
  },
  testing_log_history: { title: '历史运行日志列表', desc: '列出项目保存的历史测试日志文件' },
  testing_execute: { title: '执行代码', desc: '在客户端或服务端执行 Python 2 代码' },
  testing_jsonui: { title: 'JSON UI 检查', desc: '当前界面与控件树' },
  testing_screenshot: {
    title: '截取游戏画面',
    desc: '离箱调用 capture_game_window 并返回游戏截图'
  },
  testing_mcdk_input: {
    title: '模拟游戏输入',
    desc: '离箱调用 MCDK 的 mc_input 模拟键鼠与界面操作'
  },
  testing_mcdk_call: {
    title: '调用 MCDK 工具',
    desc: '离箱调用运行中实例的任意 MCDK 或插件工具'
  },
  testing_perf_start: { title: '开始性能采集', desc: 'Native 性能分析' },
  testing_perf_result: { title: '性能采集结果', desc: '采集记录与热点函数' },
  testing_snapshot: { title: '创建快照', desc: '复制测试存档的世界' },
  testing_restore: { title: '恢复快照', desc: '用快照替换当前世界' },
  testing_copy: { title: '复制测试存档', desc: '复制存档记录与其世界目录' },
  testing_write_back: { title: '测试世界写回项目', desc: '把测试世界写回地图或联机大厅项目' },
  testing_debug_config: {
    title: '写入 VS Code 调试配置',
    desc: '写入 ModPC 调试器附加配置到 .vscode/launch.json'
  },
  testing_delete: { title: '删除测试存档', desc: '世界、隔离目录与运行日志一起删除' },
  mcdk_options: { title: '查看 MCDK 设置', desc: '读取工作台全局 MCDK 启动与热更新选项' },
  mcdk_options_update: {
    title: '修改 MCDK 设置',
    desc: '局部更新全局 MCDK 启动、热更新与调试器选项'
  },
  mcdk_cli: { title: '执行 MCDK 命令', desc: '离箱受控透传执行本机 mcdk.exe (禁止 dc_* 参数)' },
  platform_items: { title: '平台组件列表', desc: '组件的状态、类别、定价与时间' },
  platform_item_detail: { title: '组件详情', desc: '版本、类别与标签、介绍文字' },
  platform_editor_item: { title: '组件编辑详情', desc: '读取组件完整的可编辑表单字段与素材槽位' },
  platform_review_feedback: { title: '审核意见', desc: '最近一次审核的意见' },
  platform_player_feedback: { title: '玩家反馈', desc: '玩家的问题反馈' },
  platform_refund_feedback: { title: '玩家退款反馈记录', desc: '玩家逐条退款原因与反馈明细' },
  platform_comments: { title: '玩家评论', desc: '星级、内容与是否已回复' },
  platform_messages: { title: '系统消息', desc: '消息列表与正文' },
  platform_developer: { title: '开发者概况', desc: '等级、贡献值与信用分' },
  platform_combos: { title: '整合包列表', desc: '列出当前账号的手机版整合包' },
  platform_combo_detail: { title: '整合包详情', desc: '读取整合包的组件列表、折扣与合作状态' },
  platform_lobbies: { title: '联机大厅列表', desc: '列出当前账号下的联机大厅项目' },
  platform_lobby_goods: {
    title: '联机大厅商品与分组',
    desc: '读取大厅商品库、分组或单个商品详情'
  },
  platform_personas: { title: '个性化皮肤列表', desc: '列出当前账号的个性化皮肤资源' },
  platform_persona_detail: { title: '个性化皮肤详情', desc: '读取个性化皮肤资源的详细信息' },
  platform_promotion_overview: { title: '推广位概览', desc: '读取可用推广位、档期与配额' },
  platform_promotion_applications: {
    title: '我的推广申请',
    desc: '分页查看推广位申请与竞价记录'
  },
  platform_promotion_report: { title: '推广效果报告', desc: '读取单条推广申请的投放效果数据' },
  platform_flash_sale: { title: '秒杀活动日历与记录', desc: '读取秒杀可报名日历与历史报名记录' },
  platform_discounts: { title: '折扣活动列表', desc: '读取当前折扣活动与分组可报名作品' },
  platform_review_activities: {
    title: '评测与审核活动',
    desc: '读取平台评测专题活动、详情与模块'
  },
  platform_batch_gifts: { title: '批量赠送订单', desc: '读取批量赠送订单列表与订单详情' },
  platform_reply_feedback: { title: '回复玩家反馈', desc: '以开发者身份公开回复' },
  platform_reply_comment: { title: '回复玩家评论', desc: '以开发者身份公开回复' },
  platform_mark_messages_read: { title: '标记消息已读', desc: '只标记指定的消息' },
  platform_upload_project_package: {
    title: '打包上传项目资源包',
    desc: '把本地项目打包并上传为平台资源包'
  },
  platform_editor_save: { title: '保存平台组件编辑', desc: '新建或更新手机版组件表单' },
  platform_guide_save: { title: '保存组件攻略', desc: '新建或修改已有组件的攻略内容' },
  platform_self_test: { title: '组件自测与撤销自测', desc: '发起或撤销指定平台组件的自测' },
  platform_apply_review: { title: '组件提审与撤销审核', desc: '提交或撤销指定平台组件的审核' },
  platform_online: { title: '组件上架与定时上架', desc: '立即上架、定时上架或取消定时上架' },
  platform_urgent: { title: '申请加急审核', desc: '为审核中的组件提交加急审核申请' },
  platform_promotion_submit: {
    title: '提交推广申请',
    desc: '向指定推广位与档期提交作品推广申请'
  },
  platform_flash_sale_apply: { title: '报名秒杀活动', desc: '为指定组件报名指定日期的秒杀活动' },
  platform_discount_join: { title: '报名或取消折扣活动', desc: '为组件报名或取消平台折扣活动' },
  platform_review_activity_join: {
    title: '报名评测活动',
    desc: '为指定组件报名平台评测专题活动'
  },
  stats_overview: {
    title: '数据概览',
    desc: '本月与昨日的钻石收益和销售总量、本月激励金、组件数'
  },
  stats_daily: { title: '逐日数据', desc: '全部作品的每日合计或逐个组件的每日指标' },
  stats_by_item: { title: '按作品汇总', desc: '日期范围内每个作品的购买、销量与收益' },
  stats_monthly: { title: '月度明细', desc: '每月的钻石流水、可分成流水与开发者分成' },
  stats_item: { title: '单组件数据', desc: '与同类作品的对比与评分' },
  stats_refunds: { title: '退款分析', desc: '每个作品的退款数与退款原因' },
  stats_performance: { title: '线上性能分析', desc: '玩家设备上的加载、帧率、内存与卡顿函数' },
  stats_rank: { title: '作品榜单与热搜', desc: '手机版免费榜、畅销榜、热门榜、热搜词与新品榜' },
  stats_wishlist: { title: '愿望单趋势', desc: '组件每日愿望单变化趋势' },
  income_settlements: { title: '收益结算', desc: '按月的结算记录与收益详情 (元)' },
  income_orders: { title: '订单统计', desc: '一个作品的订单、每日合计与退款情况' },
  docs_search: { title: '检索开发文档', desc: '按标题与小标题检索官网文档' },
  docs_search_text: { title: '全文检索开发文档', desc: '经官网的搜索接口在正文中查找关键词' },
  docs_read: { title: '读取开发文档', desc: '在线读取官网文档的正文' }
}
