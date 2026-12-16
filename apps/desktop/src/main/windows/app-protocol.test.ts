import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

const registerSchemesAsPrivileged = vi.fn()
vi.mock('electron', () => ({ net: {}, protocol: { registerSchemesAsPrivileged } }))
const { fileOf, registerAppSchemes } = await import('./app-protocol')

describe('app 协议', () => {
  const dir = join(tmpdir(), 'app', 'out', 'renderer')

  it('maps app://renderer/ paths into the renderer directory', () => {
    expect(fileOf('app://renderer/index.html', dir)).toBe(join(dir, 'index.html'))
    expect(fileOf('app://renderer/assets/a%20b.js', dir)).toBe(join(dir, 'assets', 'a b.js'))
  })

  it('rejects other hosts, escapes and malformed paths', () => {
    expect(fileOf('app://other/index.html', dir)).toBeNull()
    // URL 解析时已把 %2e%2e 当作 .. 并截在根上，结果仍在目录里
    expect(fileOf('app://renderer/%2e%2e/%2e%2e/secret.txt', dir)).toBe(join(dir, 'secret.txt'))
    expect(fileOf('app://renderer/..%5c..%5csecret.txt', dir)).toBeNull()
    expect(fileOf('app://renderer/%E0%A4%A', dir)).toBeNull()
    expect(fileOf('file:///C:/app/out/renderer/index.html', dir)).toBeNull()
  })

  it('registers app:// and plugin schemes in a single privileged call', () => {
    registerAppSchemes()
    expect(registerSchemesAsPrivileged).toHaveBeenCalledWith([
      {
        scheme: 'app',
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
  })
})
