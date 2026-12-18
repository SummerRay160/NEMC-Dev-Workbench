import { safeImageUrl } from './image-url'
import { checkAttr, TAGS } from './rich-html'

// 宽松地切出标签（属性值可带引号）与注释；清洗结果只由下面重新拼出的标签与转义后的文字组成
const ANY = /<!--[\s\S]*?-->|<(\/?)([a-zA-Z][a-zA-Z0-9]*)\b((?:[^>"']|"[^"]*"|'[^']*')*)>/g
const LOOSE_ATTR = /([a-zA-Z-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g
const DROP_WITH_CONTENT = new Set([
  'script',
  'style',
  'iframe',
  'object',
  'embed',
  'noscript',
  'template',
  'svg',
  'math',
  'textarea',
  'select',
  'title',
  'head'
])
// 其他块级标签按段落处理，保留分段
const AS_PARAGRAPH = new Set(['div', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'li', 'blockquote', 'pre'])
const VOID = new Set(['br', 'img'])

const esc = (text: string): string =>
  text
    .replace(/&(?!(?:[a-z]+|#\d+|#x[0-9a-f]+);)/gi, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')

const DATA_BITMAP_IMAGE = /^data:image\/(?:png|jpeg|jpg|webp|gif);base64,/i
// 清洗时只放行平台 CDN 的 https 图片与位图 data:image，阻止外站域名、http 与 svg data URL
const check = checkAttr(
  (src) => DATA_BITMAP_IMAGE.test(src) || (/^https:/i.test(src) && safeImageUrl(src) === src)
)

function cleanValue(tag: string, name: string, value: string): string | null {
  if (name === 'class') {
    const kept = value.split(/\s+/).filter((c) => c && check(tag, name, c) === null)
    return kept.length ? kept.join(' ') : null
  }
  if (name === 'style') {
    const kept = value
      .split(';')
      .map((r) => r.trim().replace(/\s*:\s*/, ': '))
      .filter((r) => r && check(tag, name, r) === null)
    return kept.length ? `${kept.join('; ')};` : null
  }
  return check(tag, name, value) === null ? value : null
}

function keptAttrs(tag: string, raw: string): string {
  let out = ''
  for (const m of raw.matchAll(LOOSE_ATTR)) {
    const name = (m[1] ?? '').toLowerCase()
    if (!(TAGS[tag] ?? []).includes(name)) continue
    const value = cleanValue(tag, name, m[2] ?? m[3] ?? m[4] ?? '')
    if (value !== null) out += ` ${name}="${esc(value).replace(/"/g, '&quot;')}"`
  }
  return out
}

function cleanTag(closing: boolean, rawTag: string, attrs: string): string {
  const tag = AS_PARAGRAPH.has(rawTag) ? 'p' : rawTag
  if (!(tag in TAGS)) return ''
  if (closing) return VOID.has(tag) ? '' : `</${tag}>`
  return `<${tag}${keptAttrs(tag, attrs)}>`
}

/**
 * 平台返回的富文本交给界面前按编辑器的白名单清洗（docs/conventions/platform-safety.md §7）：
 * 脚本、样式等整段去掉，不认识的标签去掉但保留文字，属性只留合规的值。
 */
export function cleanRichHtml(html: string): string {
  const state = { out: '', skip: null as string | null }
  let last = 0
  for (const m of html.matchAll(ANY)) {
    if (!state.skip) state.out += esc(html.slice(last, m.index))
    last = m.index + m[0].length
    step(state, m)
  }
  if (!state.skip) state.out += esc(html.slice(last))
  return state.out
}

/** 处理一个标签：正在跳过整段内容时只等对应的结束标签。 */
function step(state: { out: string; skip: string | null }, m: RegExpMatchArray): void {
  const rawTag = m[2]?.toLowerCase()
  if (!rawTag) return
  const closing = m[1] === '/'
  if (state.skip) {
    if (closing && rawTag === state.skip) state.skip = null
    return
  }
  if (DROP_WITH_CONTENT.has(rawTag)) {
    if (!closing && !/\/\s*$/.test(m[3] ?? '')) state.skip = rawTag
    return
  }
  state.out += cleanTag(closing, rawTag, m[3] ?? '')
}
