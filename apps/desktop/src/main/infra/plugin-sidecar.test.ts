/** plugin-sidecar 单元测试：realpath 边界拦截、子进程输出流转发与清理终止。 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Logger } from './logger'
import { createPluginSidecarHost } from './plugin-sidecar'

const silent: Logger = { debug() {}, info() {}, warn: vi.fn(), error() {} }

describe('createPluginSidecarHost', () => {
  let root: string
  let outside: string

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'nw-sidecar-in-'))
    outside = await mkdtemp(join(tmpdir(), 'nw-sidecar-out-'))
  })

  afterEach(async () => {
    await rm(root, { recursive: true, force: true })
    await rm(outside, { recursive: true, force: true })
  })

  it('拒绝越出允许目录的可执行路径', async () => {
    const evilFile = join(outside, 'evil.exe')
    await writeFile(evilFile, 'stub')
    const host = createPluginSidecarHost({ logger: silent })

    await expect(
      host.spawn({
        pluginId: 'p1',
        specId: 's1',
        executablePath: evilFile,
        allowedRoots: [root]
      })
    ).rejects.toThrow('越出')
  })

  it('使用真实 Node 可执行文件按 realpath 容器约束启动并捕获 stdout、终止清理', async () => {
    const script = join(root, 'worker.mjs')
    await writeFile(script, 'console.log("hello-sidecar"); setInterval(() => {}, 1000);', 'utf8')
    const host = createPluginSidecarHost({ logger: silent })
    const chunks: Array<{ stream: string; text: string }> = []
    let resolveSeen!: () => void
    const seenStdout = new Promise<void>((resolve) => (resolveSeen = resolve))
    const nodeDir = join(process.execPath, '..')

    const handle = await host.spawn({
      pluginId: 'p1',
      specId: 'echo',
      executablePath: process.execPath,
      allowedRoots: [nodeDir],
      args: [script],
      cwd: root,
      onOutput: (chunk) => {
        chunks.push(chunk)
        if (chunk.stream === 'stdout' && chunk.text.includes('hello-sidecar')) resolveSeen()
      }
    })

    expect(handle.pid).toBeGreaterThan(0)
    expect(host.activeCount('p1')).toBe(1)

    await Promise.race([
      seenStdout,
      new Promise((_, reject) => setTimeout(() => reject(new Error('stdout timeout')), 3000))
    ])
    expect(chunks.some((c) => c.stream === 'stdout' && c.text.includes('hello-sidecar'))).toBe(true)

    await host.killAll()
    expect(host.activeCount()).toBe(0)
  })

  it('killForPlugin 强制终止时触发一次 onExit 以清理句柄归属表', async () => {
    const script = join(root, 'stay.mjs')
    await writeFile(script, 'setInterval(() => {}, 1000);', 'utf8')
    const host = createPluginSidecarHost({ logger: silent })
    const onExit = vi.fn()
    const nodeDir = join(process.execPath, '..')

    await host.spawn({
      pluginId: 'p-leak',
      specId: 'stay',
      executablePath: process.execPath,
      allowedRoots: [nodeDir],
      args: [script],
      cwd: root,
      onExit
    })

    await host.killForPlugin('p-leak')
    expect(host.activeCount('p-leak')).toBe(0)
    expect(onExit).toHaveBeenCalledTimes(1)
  })
})
