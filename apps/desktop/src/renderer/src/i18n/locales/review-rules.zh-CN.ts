/** 模拟审查各规则的说明与差异表（简体中文，源语言）；键为规则 ID 与差异条目 ID，并入 review。 */
export default {
  rules: {
    'name-non-ascii': '文件或文件夹名含非 ASCII 字符：{name}',
    'mcp-file': '包里有已编译的 .mcp 文件',
    'type-folder-missing': {
      behavior: '行为包 {pack} 没有 {folder}/ 类型文件夹',
      resource: '资源包 {pack} 没有 {folder}/ 类型文件夹'
    },
    'unrecognized-folder': '{folder}/ 里既没有类型文件夹，也没有 manifest.json',
    'resource-has-entities': '资源包 {pack} 里有 entities/ 文件夹，按类型文件夹会识别成行为包',
    'root-extra-files': '放包的位置有文件夹以外的文件：{name}',
    'resource-pack-folder': '{pack} 的 manifest.json 旁边有名为 resource_pack 的文件夹',
    'world-root': '压缩包顶层有 {count} 项，不是唯一的世界文件夹',
    'world-file-missing': '世界缺少 {name}',
    'level-dat-unreadable': 'level.dat 不能按 NBT 读出',
    'addon-has-level': '包里有 level.dat',
    'structures-depth': 'structures/ 下的路径有 {depth} 层，超过 2 层',
    'manifest-missing': '行为包 {pack} 有 entities/，但没有 manifest.json',
    'min-engine-version': {
      missing: '{pack} 的 manifest 没有 min_engine_version',
      low: '{pack} 的 min_engine_version 为 {version}，低于 1.18.0'
    },
    'manifest-encoding': {
      encoding: '{pack} 的 manifest.json 不是 UTF-8 编码',
      comment: '{pack} 的 manifest.json 含 /* */ 注释'
    },
    'pack-list-mismatch': {
      missing: '{list} 没有列出 UUID 为 {uuid} 的包',
      version: '{list} 中 {uuid} 的版本与包不一致',
      type: '{list} 中 {uuid} 缺少 "type": "Addon"',
      unknown: '{list} 中的 {uuid} 不是世界里的包'
    },
    'json-encoding': 'JSON 文件不是 UTF-8 文本',
    'json-parse': {
      syntax: 'JSON 解析失败：{message}',
      encoding: 'JSON 解析失败：文件不是 UTF-8 文本 (可能是编辑器生成的二进制文件)'
    },
    'json-nonstandard': {
      bom: 'JSON 文件开头有 BOM：游戏能读取，机审按严格的 JSON 解析可能判为无效',
      comment: 'JSON 含注释：游戏能读取，机审按严格的 JSON 解析可能判为无效',
      'trailing-comma': 'JSON 有尾随逗号：游戏能读取，机审按严格的 JSON 解析可能判为无效'
    },
    'json-numeric-key': '有“命名空间:数字”形式的键：{key}',
    'player-render-controllers':
      '自定义的 player.entity.json 只指定了 {count} 个 render_controllers，少于 4 个',
    'audio-not-ogg': 'sounds/ 下的音频是 {ext} 格式，不是 ogg',
    'ogg-bitrate': 'ogg 的标称码率为 {kbps} kbps，高于 128 kbps',
    'glyph-size': '字体贴图为 {width}×{height}，不是 256×256',
    sapi: {
      module: 'manifest 声明了 JavaScript 脚本模块：{name}',
      dependency: 'manifest 依赖了脚本 API：{name}',
      js: '行为包里有 JavaScript 文件：{name}'
    },
    'script-unchecked': {
      path: '这个脚本没有检查：路径含有系统代码页表示不了的字符，Python 2.7 打不开',
      other: '这个脚本没有检查：{reason}'
    },
    'editor-leftover': '有编辑器留下的文件：{name}',
    'repeated-chars': {
      identifier: '名字 {name} 含超过 5 个连续相同的字符',
      file: '文件名 {name} 含超过 5 个连续相同的字符'
    },
    syntax: 'Python 2.7 编译失败：{message}',
    'forbidden-call': '调用了 {name}',
    'not-whitelisted': '导入的 {module} 不在 Python 模块白名单里',
    pylint: '{messageId} {symbol}：{message}'
  },
  gaps: {
    component: {
      explain:
        '游戏里可以导入，但机审环境解析不了三端的 component 整包，机审实测会对这样的导入报错',
      suggest: '用 GetEngineCompFactory() 创建组件，不直接导入 component 下的模块'
    },
    'ui-controls': {
      explain: '游戏里可以导入，但机审环境解析不了 mod.client.ui.controls 整包',
      suggest: '从界面节点取得控件，不直接导入 controls 下的模块'
    },
    'view-binder': {
      explain:
        '白名单里有、游戏里也能导入，但机审环境解析不了 viewBinder、viewRequest 与 NativeScreenManager',
      suggest: '改用 clientApi.GetViewBinderCls() 等接口取得'
    },
    'missing-module': {
      explain: '游戏里可以导入，但机审环境缺少这个模块',
      suggest: '没有可替代的写法：机审环境缺少这个模块'
    },
    md5: {
      explain: '本地 Windows 的 Python 2.7 自带 _md5，机审环境没有，机审实测会报无法导入',
      suggest: '用 hashlib 计算 MD5'
    }
  }
}
