/** 深色主题：主要取值见 docs/ui/design-system.md §3，也是各主题的键名基准。 */
import { WINDOW_CHROME } from '../../../../shared/window-chrome'

const chrome = WINDOW_CHROME.colors.dark

export const darkColors = {
  primary: '#36c478',
  primaryHover: '#4bd88b',
  primaryPressed: '#25a561',
  primarySoft: 'rgba(54, 196, 120, 0.13)',
  onPrimary: '#06190f',
  onColor: '#ffffff',
  success: '#4bd88b',
  successSoft: 'rgba(75, 216, 139, 0.13)',
  info: '#60a5fa',
  infoSoft: 'rgba(96, 165, 250, 0.13)',
  warning: '#eab348',
  warningSoft: 'rgba(234, 179, 72, 0.13)',
  error: '#f87171',
  errorSoft: 'rgba(248, 113, 113, 0.13)',
  purple: '#b993ff',
  purpleSoft: 'rgba(185, 147, 255, 0.13)',
  cyan: '#38d3c9',
  cyanSoft: 'rgba(56, 211, 201, 0.13)',
  // “最新”等少量强调用金色，不用于状态（状态用 success / warning / error）
  gold: '#f5c451',
  goldSoft: 'rgba(245, 196, 81, 0.14)',
  // 项目关系：前置依赖 / 合集 / 共享资源（图例、关系标记、高亮描边）
  relDepends: '#60a5fa',
  bgBase: chrome.titleBarColor,
  bgPanel: chrome.backgroundColor,
  bgRaised: '#1c2029',
  bgStrong: '#252a36',
  bgOverlay: '#1e232d',
  bgSunken: '#101218',
  scrim: 'rgba(8, 10, 14, 0.62)',
  shadow: 'rgba(0, 0, 0, 0.34)',
  scrollbar: '#303746',
  border: '#262b36',
  borderStrong: '#343b4a',
  // 按钮、输入框等可操作控件的描边：在卡片底色上也要一眼可辨
  borderControl: '#424b5d',
  borderControlHover: '#5b667d',
  // 建筑级精密扁平表面纹理与梯度描边
  gridLine: 'rgba(255, 255, 255, 0.044)',
  dotColor: 'rgba(255, 255, 255, 0.095)',
  aurora1: 'rgba(54, 196, 120, 0.09)',
  aurora2: 'rgba(96, 165, 250, 0.07)',
  aurora3: 'rgba(185, 147, 255, 0.055)',
  auroraBr1: 'rgba(96, 165, 250, 0.044)',
  auroraBr2: 'rgba(54, 196, 120, 0.032)',
  borderGrad:
    'linear-gradient(135deg, rgba(255, 255, 255, 0.17) 0%, rgba(255, 255, 255, 0.04) 45%, rgba(54, 196, 120, 0.28) 100%)',
  borderGradSubtle:
    'linear-gradient(180deg, rgba(255, 255, 255, 0.11) 0%, rgba(255, 255, 255, 0.03) 100%)',
  beamTop:
    'linear-gradient(90deg, transparent 0%, rgba(54, 196, 120, 0.52) 30%, rgba(96, 165, 250, 0.42) 70%, transparent 100%)',
  textGrad: 'linear-gradient(180deg, #ffffff 10%, #b4bccb 100%)',
  cardSheen: 'radial-gradient(360px 160px at 0% 0%, rgba(255, 255, 255, 0.03), transparent 70%)',
  text: chrome.symbolColor,
  text2: '#a8b0c0',
  text3: '#8891a3',
  textDisabled: '#515869',
  // 富文本等内容里的链接
  link: '#7fb2ff',
  // 页内查找：全部匹配为淡金色底，当前匹配为橙色底深色字
  findMatch: 'rgba(245, 196, 81, 0.32)',
  findCurrent: '#f0a03c',
  onFind: '#0c0d10',
  // 日志窗口的语法着色：时间戳、数字、字符串与对象表示
  logStamp: '#a98ae0',
  logNumber: '#b9a6f7',
  logString: '#cf8ce8',
  logRepr: '#e27bd5',
  // 文档代码块的着色（highlight.js 的类名），底色为 bgBase
  codeKeyword: '#c792ea',
  codeString: '#c3e88d',
  codeNumber: '#f78c6c',
  codeComment: '#7f8794',
  codeTitle: '#82aaff',
  codeBuiltIn: '#ffcb6b',
  codeMeta: '#89ddff',
  // 文档中的“服务端”“客户端”标签，沿用官网的红、蓝两色
  docServer: '#ff6b6b',
  docClient: '#8b8bff'
} as const

/** 一套主题的全部颜色：键与深色主题完全一致。 */
export type ThemeColors = { readonly [K in keyof typeof darkColors]: string }
