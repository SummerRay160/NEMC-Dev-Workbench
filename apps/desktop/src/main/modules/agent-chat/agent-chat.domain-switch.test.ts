/** agent-chat 编辑域切换单测：切换 jsonui / model_anim / workspace 时淘汰旧 ACP 进程并按新作用域重建。 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  agent,
  ndJsonStream,
  PROTOCOL_VERSION,
  type NewSessionRequest
} from '@agentclientprotocol/sdk'
import { isOk, ok } from '@workbench/shared'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AgentChatDomain } from '../../../shared/dto/agent-chat'
import type { McpToolGroup } from '../../../shared/dto/mcp'
import { createAgentChatService } from './agent-chat.service'

const tempDirs: string[] = []
function tempHistoryFile(): string {
  const dir = mkdtempSync(join(tmpdir(), 'nw-agent-domain-'))
  tempDirs.push(dir)
  return join(dir, 'history.json')
}
afterEach(() => {
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true })
})

function createInMemoryAcpPair() {
  const c2a = new TransformStream<Uint8Array, Uint8Array>()
  const a2c = new TransformStream<Uint8Array, Uint8Array>()
  return {
    clientStream: ndJsonStream(c2a.writable, a2c.readable),
    agentStream: ndJsonStream(a2c.writable, c2a.readable)
  }
}

const DOMAIN_SCOPES: Record<AgentChatDomain, readonly McpToolGroup[]> = {
  jsonui: ['studio_ui'],
  model_anim: ['studio_anim'],
  vfx: [],
  map: [],
  workspace: []
}

describe('agent-chat domain switch eviction & scoped rebuild', () => {
  it('kills previous ACP process and rebuilds with scoped MCP URL across jsonui <-> model_anim <-> workspace', async () => {
    let spawnCount = 0
    const killedProcIds: number[] = []
    const capturedSessionReqs: NewSessionRequest[] = []
    const requestedDomains: AgentChatDomain[] = []

    const mockAgent = agent({ name: 'domain-switch-agent' })
      .onRequest('initialize', async () => ({
        protocolVersion: PROTOCOL_VERSION,
        agentCapabilities: {}
      }))
      .onRequest('session/new', async ({ params }) => {
        capturedSessionReqs.push(params)
        return { sessionId: `sess_${capturedSessionReqs.length}` }
      })
      .onRequest('session/prompt', async ({ params, client }) => {
        await client.notify('session/update', {
          sessionId: params.sessionId,
          update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'ok' } }
        })
        return { stopReason: 'end_turn' }
      })

    const service = createAgentChatService({
      spawnAcp: async () => {
        const procId = ++spawnCount
        const pair = createInMemoryAcpPair()
        const conn = mockAgent.connect(pair.agentStream)
        return ok({
          stream: pair.clientStream,
          exited: conn.closed.then(() => 0),
          recentStderr: () => '',
          kill: () => {
            killedProcIds.push(procId)
            conn.close()
          }
        })
      },
      listAgents: async () => [],
      resolveLaunch: async () =>
        ok({
          agentId: 'gemini',
          name: 'Gemini CLI',
          acpMode: 'native',
          command: 'gemini',
          args: ['--acp'],
          bridgePackage: null
        }),
      mcpConnection: async (domain) => {
        requestedDomains.push(domain)
        const scopes = DOMAIN_SCOPES[domain]
        const url =
          scopes.length > 0
            ? `http://127.0.0.1:42619/mcp?mode=compact&scope=${scopes.join(',')}`
            : 'http://127.0.0.1:42619/mcp?mode=compact'
        return {
          running: true,
          url,
          token: 'token-domain-switch'
        }
      },
      mcpStatus: () => ({ enabled: true, running: true, port: 42619 }),
      enableMcp: async () => ({ enabled: true, running: true, port: 42619 }),
      projectDirOf: async () => ok('C:/workspace/proj'),
      createCheckpoint: async () => null,
      restoreCheckpoint: vi.fn(async () => ok(null)),
      historyFile: tempHistoryFile(),
      publish: () => undefined,
      appVersion: '0.2.1-beta',
      logger: { debug() {}, info() {}, warn() {}, error() {} }
    })

    // 1. jsonui -> scope=studio_ui
    const r1 = await service.connect({
      chatId: 'chat_win_1',
      agentId: 'gemini',
      projectId: 'proj_1',
      domain: 'jsonui'
    })
    expect(isOk(r1)).toBe(true)
    expect(spawnCount).toBe(1)
    expect(killedProcIds).toEqual([])
    expect(capturedSessionReqs[0]?.mcpServers?.[0]).toMatchObject({
      url: 'http://127.0.0.1:42619/mcp?mode=compact&scope=studio_ui'
    })

    // 2. 同域重复连接复用既有进程，不淘汰
    const r1Same = await service.connect({
      chatId: 'chat_win_1',
      agentId: 'gemini',
      projectId: 'proj_1',
      domain: 'jsonui'
    })
    expect(isOk(r1Same)).toBe(true)
    expect(spawnCount).toBe(1)
    expect(killedProcIds).toEqual([])

    // 3. 切换至 model_anim -> 淘汰进程 #1 并重建连接 scope=studio_anim
    const r2 = await service.connect({
      chatId: 'chat_win_1',
      agentId: 'gemini',
      projectId: 'proj_1',
      domain: 'model_anim'
    })
    expect(isOk(r2)).toBe(true)
    expect(spawnCount).toBe(2)
    expect(killedProcIds).toEqual([1])
    expect(capturedSessionReqs[2]?.mcpServers?.[0]).toMatchObject({
      url: 'http://127.0.0.1:42619/mcp?mode=compact&scope=studio_anim'
    })

    // 4. 切换至 workspace -> 淘汰进程 #2 并重建精简核心连接（无 scope）
    const r3 = await service.connect({
      chatId: 'chat_win_1',
      agentId: 'gemini',
      projectId: 'proj_1',
      domain: 'workspace'
    })
    expect(isOk(r3)).toBe(true)
    expect(spawnCount).toBe(3)
    expect(killedProcIds).toEqual([1, 2])
    expect(capturedSessionReqs[3]?.mcpServers?.[0]).toMatchObject({
      url: 'http://127.0.0.1:42619/mcp?mode=compact'
    })

    // 5. 切回 model_anim -> 淘汰进程 #3 并重建 scope=studio_anim
    const r4 = await service.connect({
      chatId: 'chat_win_1',
      agentId: 'gemini',
      projectId: 'proj_1',
      domain: 'model_anim'
    })
    expect(isOk(r4)).toBe(true)
    expect(spawnCount).toBe(4)
    expect(killedProcIds).toEqual([1, 2, 3])
    expect(requestedDomains).toEqual(['jsonui', 'jsonui', 'model_anim', 'workspace', 'model_anim'])

    service.dispose()
    expect(killedProcIds).toEqual([1, 2, 3, 4])
  })

  it('回归：connecting 状态被 cancel 后立即切换域重连不得被残留 connecting 锁拒绝', async () => {
    let releaseGate!: () => void
    let gated = true
    const mockAgent = agent({ name: 'race-agent' })
      .onRequest('initialize', async () => ({
        protocolVersion: PROTOCOL_VERSION,
        agentCapabilities: {}
      }))
      .onRequest('session/new', async () => ({ sessionId: 'sess_race' }))

    const service = createAgentChatService({
      spawnAcp: async () => {
        const pair = createInMemoryAcpPair()
        const conn = mockAgent.connect(pair.agentStream)
        return ok({
          stream: pair.clientStream,
          exited: conn.closed.then(() => 0),
          recentStderr: () => '',
          kill: () => conn.close()
        })
      },
      listAgents: async () => [],
      resolveLaunch: async () => {
        if (gated) {
          gated = false
          await new Promise<void>((resolve) => {
            releaseGate = resolve
          })
        }
        return ok({
          agentId: 'gemini',
          name: 'Gemini CLI',
          acpMode: 'native',
          command: 'gemini',
          args: ['--acp'],
          bridgePackage: null
        })
      },
      mcpConnection: async (domain) => ({
        running: true,
        url:
          domain === 'model_anim'
            ? 'http://127.0.0.1:42619/mcp?mode=compact&scope=studio_anim'
            : 'http://127.0.0.1:42619/mcp?mode=compact&scope=studio_ui',
        token: 'tok'
      }),
      mcpStatus: () => ({ enabled: true, running: true, port: 42619 }),
      enableMcp: async () => ({ enabled: true, running: true, port: 42619 }),
      projectDirOf: async () => ok('C:/workspace/proj'),
      createCheckpoint: async () => null,
      restoreCheckpoint: vi.fn(async () => ok(null)),
      historyFile: tempHistoryFile(),
      publish: () => undefined,
      appVersion: '0.2.1-beta',
      logger: { debug() {}, info() {}, warn() {}, error() {} }
    })

    const firstConnect = service.connect({
      chatId: 'chat_race',
      agentId: 'gemini',
      projectId: 'proj_1',
      domain: 'jsonui'
    })
    await new Promise((r) => setTimeout(r, 10))
    await service.cancel('chat_race')
    const switchConnect = await service.connect({
      chatId: 'chat_race',
      agentId: 'gemini',
      projectId: 'proj_1',
      domain: 'model_anim'
    })
    releaseGate()
    await firstConnect
    expect(isOk(switchConnect)).toBe(true)
    service.dispose()
  })
})
