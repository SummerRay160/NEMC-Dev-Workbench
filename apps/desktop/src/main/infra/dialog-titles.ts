/** 系统对话框的标题：随界面语言显示；调用方传用途键，不传文字。 */

const ZH = {
  gitExecutable: '选择 git 可执行文件',
  mcdkExecutable: '选择 mcdk.exe',
  tracyExecutable: '选择 tracy-profiler.exe',
  pythonExecutable: '选择 Python 2.7 的 python.exe',
  libraryDir: '选择资源库位置',
  storageRoot: '选择测试数据的位置',
  devpackDownloadDir: '选择开发包下载目录',
  mcdkSkin: '选择皮肤贴图',
  mcdkPluginDir: '选择插件目录 (含 plugin.json)',
  mcdkPluginFile: '选择插件动态库',
  exportLog: '导出日志',
  importArchive: '选择要导入的压缩包',
  projectLocation: '选择项目的新位置',
  mcstudioDownloads: '选择 MC Studio 的下载目录',
  registerProject: '选择要登记的项目文件夹',
  exportProject: '导出项目',
  worldIcon: '选择世界图标',
  coverImage: '选择封面图片',
  backgroundImage: '选择背景图片',
  promoImage: '选择宣传图片',
  promoVideo: '选择宣传视频',
  orderFile: '选择订单文件',
  resourcePack: '选择资源包',
  achievementConfig: '选择成就配置包',
  video: '选择视频',
  invoice: '选择电子发票',
  attachmentImage: '选择附件图片',
  proofImage: '选择证明截图',
  illustration: '选择插图',
  externalPreviewModel: '选择只读预览模型 (.geo.json / .bbmodel)',
  importProjectAudio: '选择要导入的音频文件 (.ogg / .wav / .mp3)',
  pluginArchive: '选择插件压缩包',
  pluginDevDir: '选择插件开发目录'
} as const

export type DialogTitle = keyof typeof ZH

const EN: Readonly<Record<DialogTitle, string>> = {
  gitExecutable: 'Choose the git executable',
  mcdkExecutable: 'Choose mcdk.exe',
  tracyExecutable: 'Choose tracy-profiler.exe',
  pythonExecutable: 'Choose python.exe of Python 2.7',
  libraryDir: 'Choose the resource library location',
  storageRoot: 'Choose where to keep test data',
  devpackDownloadDir: 'Choose the dev pack download folder',
  mcdkSkin: 'Choose a skin texture',
  mcdkPluginDir: 'Choose a plugin folder (containing plugin.json)',
  mcdkPluginFile: 'Choose a plugin library',
  exportLog: 'Export log',
  importArchive: 'Choose an archive to import',
  projectLocation: 'Choose the new location of the project',
  mcstudioDownloads: 'Choose the MC Studio download folder',
  registerProject: 'Choose the project folder to register',
  exportProject: 'Export project',
  worldIcon: 'Choose a world icon',
  coverImage: 'Choose a cover image',
  backgroundImage: 'Choose a background image',
  promoImage: 'Choose a promotional image',
  promoVideo: 'Choose a promotional video',
  orderFile: 'Choose the order file',
  resourcePack: 'Choose a resource pack',
  achievementConfig: 'Choose an achievement config package',
  video: 'Choose a video',
  invoice: 'Choose the e-invoice',
  attachmentImage: 'Choose an attachment image',
  proofImage: 'Choose a proof screenshot',
  illustration: 'Choose an illustration',
  externalPreviewModel: 'Choose a read-only preview model (.geo.json / .bbmodel)',
  importProjectAudio: 'Choose an audio file to import (.ogg / .wav / .mp3)',
  pluginArchive: 'Choose a plugin archive',
  pluginDevDir: 'Choose a plugin development folder'
}

/** 标题文字；不是英文界面时为简体中文。 */
export const dialogTitleText = (key: DialogTitle, locale: string): string =>
  locale === 'en-US' ? EN[key] : ZH[key]
