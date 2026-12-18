/** 设置 › 开发套件 › MCDK 设置（简体中文，源语言）；并入 settings.mcdkOptions。 */
export default {
  title: 'MCDK 设置',
  desc: '每次启动测试时写进存档的配置，修改在下次启动时生效。世界类型、种子与规则在新建测试存档时设置；多开模式下包的链接方式与 MCP 服务由 MCDK 决定，不在这里。',
  reset: '恢复默认',
  resetConfirm: '把所有 MCDK 设置恢复为默认值 (插件声明与皮肤也会清除)？',
  resetDone: '已恢复默认',
  sections: {
    launch: '启动与日志',
    hotReload: '热更新',
    keys: '快捷键',
    player: '玩家',
    window: '游戏窗口',
    experiments: '实验性玩法',
    debuggers: '调试器',
    netease: '网易功能',
    plugins: 'C++ 插件'
  },
  fields: {
    autoJoin: { label: '自动进入存档', hint: '关闭后停在游戏主界面，需要手动进入' },
    background: {
      label: '后台模式',
      hint: '游戏窗口不抢前台：启动与进出存档时自己跳到前台会被放回后面 (你正在操作键鼠时不干预)；悬浮置顶不生效'
    },
    debugMod: {
      label: '附加调试模组',
      hint: '提供游戏内快捷键热更新，并给 Python 输出加上 [Python] 前缀'
    },
    logProtocol: { label: '日志获取方式', hint: 'Safaia 协议为实验性功能' },
    logProtocols: { stdio: '管道 (默认)', safaia: 'Safaia 协议 (实验性)' },
    hotReload: {
      mods: {
        label: '模组脚本',
        hint: '保存即热更新；多开时一次保存会带动同一项目的所有实例。关闭时用“重载脚本”'
      },
      ui: { label: 'JSON UI', hint: '资源包 ui 目录变化后，回到游戏前台时重载' },
      shaders: { label: 'Shader', hint: '资源包 shaders 目录变化后，回到游戏前台时重载' },
      materials: { label: 'Material', hint: '资源包 materials 目录变化后，回到游戏前台时重载' },
      particles: { label: 'Particle', hint: '资源包 particles 目录变化后，回到游戏前台时重载' }
    },
    keys: {
      reload: { label: '热更新', hint: '默认 R' },
      reloadWorld: { label: '重载世界' },
      reloadAddon: { label: '重载 Addon' },
      reloadShaders: { label: '重载着色器' },
      global: { label: '在所有界面响应', hint: '默认只在 HUD 界面响应热更新快捷键' }
    },
    keyNote: '快捷键由调试模组提供，关闭调试模组后不起作用。',
    keyCapture: '按下一个键',
    keyUnbound: '未绑定',
    keyValue: '{name} ({code})',
    keyClear: '清除',
    playerName: { label: '玩家名称', hint: '游戏里显示的名称' },
    skin: { label: '皮肤', hint: 'png 贴图；不选时使用默认皮肤' },
    skinDefault: '默认皮肤',
    choose: '选择…',
    clear: '清除',
    slim: { label: '纤细模型', hint: '手臂较细的皮肤模型' },
    window: {
      alwaysOnTop: { label: '悬浮置顶' },
      hideTitleBar: { label: '隐藏标题栏' },
      hideTaskbarIcon: { label: '隐藏任务栏图标' },
      titleBarColor: { label: '标题栏颜色', hint: '关闭时使用系统默认' },
      opacity: { label: '窗口不透明度', hint: '包括标题栏与窗口内容' },
      size: { label: '锁定大小', hint: '宽 × 高' },
      position: { label: '锁定位置', hint: '屏幕坐标' },
      corner: { label: '锁定在屏幕一角', hint: '优先于锁定位置' }
    },
    corners: {
      none: '不锁定',
      topLeft: '左上',
      topRight: '右上',
      bottomLeft: '左下',
      bottomRight: '右下'
    },
    experimentsNote: '实验性玩法只在创建世界时写入，已有的存档不受影响。',
    experiments: {
      dataDrivenBiomes: { label: '数据驱动生物群系' },
      upcomingCreatorFeatures: { label: '即将到来的创作者功能' },
      experimentalCreatorCameras: { label: '创作者相机实验性功能' },
      gametest: { label: 'Beta 版 API', hint: 'GameTest 框架' },
      deferredTechnicalPreview: { label: 'RenderDragon 创作者功能', hint: '延迟渲染技术预览' }
    },
    debuggersNote: '调试器使用固定端口，同一时间只能有一个实例启用。',
    modpc: { label: 'ModPC 调试器', hint: '需要 mcdbg 后端；端口与编辑器的调试配置一致' },
    ptvsd: { label: 'ptvsd 调试器', hint: 'Python 远程调试' },
    port: '端口',
    chatExtension: { label: '聊天扩展', hint: '网易修改版的游戏聊天界面' },
    pluginsNote: 'MCDK 只加载这里声明的插件；插件路径经系统对话框添加。',
    noPlugins: '还没有声明插件',
    addDir: '添加插件目录…',
    addFile: '添加动态库…',
    pluginEnable: '启用',
    pluginId: '插件 id',
    pluginIdHint: '选填；填写后与插件自报的 id 比对，不符时拒绝加载',
    priority: '加载顺序',
    priorityHint: '小的先加载',
    pluginConfig: '插件配置 (JSON)',
    pluginConfigInvalid: '必须是 JSON 对象',
    removePlugin: '移除'
  }
}
