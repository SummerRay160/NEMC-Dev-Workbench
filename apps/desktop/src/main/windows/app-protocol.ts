/**
 * 渲染页的自定义协议 app://renderer/：只读打包出的渲染目录。不用 file:// 加载，
 * 这样可以关闭 file:// 的额外权限（Electron fuse），也不会让同一磁盘上的其他文件与应用页面同源。
 */
import { isAbsolute, relative, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { net, protocol } from 'electron'

const SCHEME = 'app'
const HOST = 'renderer'

/** 渲染入口的地址。 */
export const APP_ENTRY_URL = `${SCHEME}://${HOST}/index.html`

/** 在 app 的 ready 之前调用：合并登记所有应用自定义协议（Electron 要求只调用一次）。 */
export function registerAppSchemes(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: SCHEME,
      privileges: { standard: true, secure: true, supportFetchAPI: true, codeCache: true }
    },
    {
      scheme: 'nw-plugin',
      privileges: { standard: true, secure: true, supportFetchAPI: true }
    },
    {
      scheme: 'nw-plugin-icon',
      privileges: { standard: true, secure: true }
    },
    {
      scheme: 'nw-media',
      privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true }
    }
  ])
}

/** 地址对应的文件；不是本应用的地址、无法解码或越出渲染目录时为 null。 */
export function fileOf(url: string, dir: string): string | null {
  try {
    const parsed = new URL(url)
    if (parsed.protocol !== `${SCHEME}:` || parsed.host !== HOST) return null
    const path = decodeURIComponent(parsed.pathname)
    // 反斜杠与 NUL 不是合法的地址字符，各平台一律拒绝
    if (/[\\\0]/.test(path)) return null
    const file = resolve(dir, `.${path}`)
    const inside = relative(dir, file)
    return inside && !inside.startsWith('..') && !isAbsolute(inside) ? file : null
  } catch {
    return null
  }
}

/** ready 之后调用：把 app://renderer/<路径> 映射到渲染目录下的文件。 */
export function serveRenderer(dir: string): void {
  protocol.handle(SCHEME, (request) => {
    const file = fileOf(request.url, dir)
    return file ? net.fetch(pathToFileURL(file).toString()) : new Response(null, { status: 404 })
  })
}
