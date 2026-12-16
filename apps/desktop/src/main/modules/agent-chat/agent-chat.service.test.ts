/** agent-chat 端到端测试：通过内存双向 NDJSON 流连接真实 @agentclientprotocol/sdk AgentApp。 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  agent,
  ndJsonStream,
  PROTOCOL_VERSION,
  type NewSessionRequest
} from '@agentclientprotocol/sdk'
import { fail, isOk, ok } from '@workbench/shared'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AgentChatStreamEvent } from '../../../shared/dto/agent-chat'
import { createAgentChatService } from './agent-chat.service'

const tempDirs: string[] = []
function tempHistoryFile(): string {
  const dir = mkdtempSync(join(tmpdir(), 'nw-agent-chat-test-'))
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

async function waitForEvent(
  events: AgentChatStreamEvent[],
  pred: (e: AgentChatStreamEvent) => boolean,
  timeoutMs = 2000
): Promise<AgentChatStreamEvent> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const hit = events.find(pred)
    if (hit) return hit
    await new Promise((r) => setTimeout(r, 10))
  }
  throw new Error('Timed out waiting for agent-chat event')
}

describe('createAgentChatService (ACP SDK integration)', () => {
  it('injects MCP server, streams thoughts/tools/text, handles permission & rollback', async () => {
    const events: AgentChatStreamEvent[] = []
    let capturedSessionReq: NewSessionRequest | null = null
    let permissionOutcome = ''
    let cancelled = false
    const killed = vi.fn()
    const restored = vi.fn(async () => ok(null))

    const mockAgent = agent({ name: 'fake-acp-agent' })
      .onRequest('initialize', async () => ({
        protocolVersion: PROTOCOL_VERSION,
        agentCapabilities: {}
      }))
      .onRequest('session/new', async ({ params }) => {
        capturedSessionReq = params
        return { sessionId: 'sess_acp_1' }
      })
      .onNotification('session/cancel', async () => {
        cancelled = true
      })
      .onRequest('session/prompt', async ({ params, client }) => {
        await client.notify('session/update', {
          sessionId: params.sessionId,
          update: {
            sessionUpdate: 'agent_thought_chunk',
            content: { type: 'text', text: 'Inspecting UI tree...' }
          }
        })
        await client.notify('session/update', {
          sessionId: params.sessionId,
          update: {
            sessionUpdate: 'tool_call',
            toolCallId: 'tc_1',
            title: 'studio_ui_batch',
            kind: 'edit',
            status: 'in_progress'
          }
        })
        const perm = await client.request('session/request_permission', {
          sessionId: params.sessionId,
          toolCall: { toolCallId: 'tc_1', title: 'studio_ui_batch', kind: 'edit' },
          options: [
            { optionId: 'allow_once', name: 'Allow once', kind: 'allow_once' },
            { optionId: 'reject_once', name: 'Reject', kind: 'reject_once' }
          ]
        })
        permissionOutcome =
          perm.outcome.outcome === 'selected' ? perm.outcome.optionId : 'cancelled'
        await client.notify('session/update', {
          sessionId: params.sessionId,
          update: {
            sessionUpdate: 'tool_call_update',
            toolCallId: 'tc_1',
            status: 'completed'
          }
        })
        await client.notify('session/update', {
          sessionId: params.sessionId,
          update: {
            sessionUpdate: 'agent_message_chunk',
            content: { type: 'text', text: 'Updated panel layout.' }
          }
        })
        return { stopReason: 'end_turn' }
      })

    const service = createAgentChatService({
      spawnAcp: async () => {
        const pair = createInMemoryAcpPair()
        const conn = mockAgent.connect(pair.agentStream)
        return ok({
          stream: pair.clientStream,
          exited: conn.closed.then(() => 0),
          recentStderr: () => '',
          kill: () => {
            killed()
            conn.close()
          }
        })
      },
      listAgents: async () => [
        {
          id: 'gemini',
          name: 'Gemini CLI',
          transport: 'http',
          detected: true,
          status: 'installed',
          configPath: 'C:/home/.gemini/settings.json',
          cli: {
            command: 'gemini',
            acpMode: 'native',
            bridgePackage: null,
            detectedPath: 'C:/bin/gemini.exe',
            customPath: null,
            resolvedPath: 'C:/bin/gemini.exe',
            version: '1.0.0',
            marked: true,
            isDefault: true
          }
        }
      ],
      resolveLaunch: async () =>
        ok({
          agentId: 'gemini',
          name: 'Gemini CLI',
          acpMode: 'native',
          command: 'C:/bin/gemini.exe',
          args: ['--acp'],
          bridgePackage: null
        }),
      mcpConnection: async () => ({
        running: true,
        url: 'http://127.0.0.1:42619/mcp',
        token: 'secret-token'
      }),
      mcpStatus: () => ({ enabled: true, running: true, port: 42619 }),
      enableMcp: async () => ({ enabled: true, running: true, port: 42619 }),
      projectDirOf: async () => ok('C:/workspace/demo'),
      createCheckpoint: async () => 'cp_turn1',
      restoreCheckpoint: restored,
      historyFile: tempHistoryFile(),
      publish: (_ch, payload) => {
        events.push(payload as AgentChatStreamEvent)
      },
      appVersion: '0.1.1-beta',
      logger: { debug() {}, info() {}, warn() {}, error() {} }
    })

    const clis = await service.listClis()
    expect(clis).toHaveLength(1)
    expect(clis[0]).toMatchObject({ id: 'gemini', acpMode: 'native', ready: true, isDefault: true })

    const sent = await service.send({
      chatId: 'editor_win1',
      agentId: 'gemini',
      projectId: 'proj_1',
      tabId: 'et_1',
      domain: 'jsonui',
      prompt: 'Center the header label',
      contextSummary: 'tabId: et_1'
    })
    expect(isOk(sent)).toBe(true)
    if (!isOk(sent)) return
    expect(sent.value.checkpointId).toBe('cp_turn1')

    const permEvent = await waitForEvent(events, (e) => e.type === 'permission_request')
    expect(permEvent.type).toBe('permission_request')
    if (permEvent.type === 'permission_request') {
      const answered = service.answerPermission(permEvent.request.requestId, 'allow_once')
      expect(isOk(answered)).toBe(true)
    }

    const doneEvent = await waitForEvent(events, (e) => e.type === 'turn_done')
    expect(doneEvent).toMatchObject({ type: 'turn_done', stopReason: 'end_turn' })
    expect(permissionOutcome).toBe('allow_once')
    expect(capturedSessionReq).toMatchObject({
      cwd: 'C:/workspace/demo',
      mcpServers: [
        {
          type: 'http',
          name: 'nemc-workbench',
          url: 'http://127.0.0.1:42619/mcp',
          headers: [{ name: 'Authorization', value: 'Bearer secret-token' }]
        }
      ]
    })
    expect(events.some((e) => e.type === 'thought_delta' && e.text.includes('Inspecting'))).toBe(
      true
    )
    expect(events.some((e) => e.type === 'text_delta' && e.text.includes('Updated panel'))).toBe(
      true
    )
    expect(
      events.some(
        (e) => e.type === 'tool_call' && e.tool.id === 'tc_1' && e.tool.status === 'completed'
      )
    ).toBe(true)

    await service.cancel('editor_win1')
    await new Promise((r) => setTimeout(r, 20))
    expect(cancelled).toBe(true)

    const rolled = await service.rollback('et_1', 'cp_turn1')
    expect(isOk(rolled)).toBe(true)
    expect(restored).toHaveBeenCalledWith('et_1', 'cp_turn1')

    service.dispose()
    expect(killed).toHaveBeenCalled()
  })

  it('recovers cleanly when CLI fails to connect or dies mid-turn', async () => {
    const events: AgentChatStreamEvent[] = []
    let attempt = 0
    const mockAgent = agent({ name: 'recoverable-agent' })
      .onRequest('initialize', async () => ({
        protocolVersion: PROTOCOL_VERSION,
        agentCapabilities: { promptCapabilities: { image: true } }
      }))
      .onRequest('session/new', async () => ({ sessionId: `sess_${attempt}` }))
      .onRequest('session/prompt', async ({ params, client }) => {
        await client.notify('session/update', {
          sessionId: params.sessionId,
          update: {
            sessionUpdate: 'agent_message_chunk',
            content: { type: 'text', text: 'Recovered OK' }
          }
        })
        return { stopReason: 'end_turn' }
      })

    const service = createAgentChatService({
      spawnAcp: async () => {
        attempt += 1
        if (attempt === 1) {
          return fail('invalid', 'binary missing', { code: 'agent_acp_not_found' })
        }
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
      resolveLaunch: async () =>
        ok({
          agentId: 'antigravity',
          name: 'Antigravity',
          acpMode: 'native',
          command: 'C:/bin/agy.exe',
          args: ['acp'],
          bridgePackage: null
        }),
      mcpConnection: async () => ({ running: false, url: '', token: '' }),
      mcpStatus: () => ({ enabled: false, running: false, port: 42619 }),
      enableMcp: async () => ({ enabled: true, running: true, port: 42619 }),
      projectDirOf: async () => ok('C:/workspace/demo'),
      createCheckpoint: async () => null,
      restoreCheckpoint: async () => ok(null),
      historyFile: tempHistoryFile(),
      publish: (_ch, payload) => {
        events.push(payload as AgentChatStreamEvent)
      },
      appVersion: '0.1.1-beta',
      logger: { debug() {}, info() {}, warn() {}, error() {} }
    })

    const first = await service.send({
      chatId: 'c_recover',
      agentId: 'antigravity',
      projectId: 'p1',
      domain: 'workspace',
      prompt: 'hi'
    })
    expect(isOk(first)).toBe(false)
    expect(events.some((e) => e.type === 'status' && e.state === 'error')).toBe(true)

    const connRes = await service.connect({
      chatId: 'c_recover',
      agentId: 'antigravity',
      projectId: 'p1',
      domain: 'workspace'
    })
    expect(isOk(connRes)).toBe(true)
    if (isOk(connRes)) expect(connRes.value.supportsImage).toBe(true)

    const second = await service.send({
      chatId: 'c_recover',
      agentId: 'antigravity',
      projectId: 'p1',
      domain: 'workspace',
      prompt: 'hello again'
    })
    expect(isOk(second)).toBe(true)
    const done = await waitForEvent(events, (e) => e.type === 'turn_done')
    expect(done).toMatchObject({ type: 'turn_done', stopReason: 'end_turn' })
    service.dispose()
  })

  it('rejects concurrent send while connecting and kills spawned process if reset mid-connect', async () => {
    const events: AgentChatStreamEvent[] = []
    let releaseInit!: () => void
    const initGate = new Promise<void>((resolve) => {
      releaseInit = resolve
    })
    const killed = vi.fn()
    const mockAgent = agent({ name: 'slow-agent' })
      .onRequest('initialize', async () => {
        await initGate
        return { protocolVersion: PROTOCOL_VERSION, agentCapabilities: {} }
      })
      .onRequest('session/new', async () => ({ sessionId: 'sess_slow' }))

    const service = createAgentChatService({
      spawnAcp: async () => {
        const pair = createInMemoryAcpPair()
        const conn = mockAgent.connect(pair.agentStream)
        return ok({
          stream: pair.clientStream,
          exited: conn.closed.then(() => 0),
          recentStderr: () => '',
          kill: () => {
            killed()
            conn.close()
          }
        })
      },
      listAgents: async () => [],
      resolveLaunch: async () =>
        ok({
          agentId: 'antigravity',
          name: 'Antigravity',
          acpMode: 'native',
          command: 'C:/bin/agy.exe',
          args: ['acp'],
          bridgePackage: null
        }),
      mcpConnection: async () => ({ running: false, url: '', token: '' }),
      mcpStatus: () => ({ enabled: false, running: false, port: 42619 }),
      enableMcp: async () => ({ enabled: true, running: true, port: 42619 }),
      projectDirOf: async () => ok('C:/workspace/demo'),
      createCheckpoint: async () => null,
      restoreCheckpoint: async () => ok(null),
      historyFile: tempHistoryFile(),
      publish: (_ch, payload) => {
        events.push(payload as AgentChatStreamEvent)
      },
      appVersion: '0.1.1-beta',
      logger: { debug() {}, info() {}, warn() {}, error() {} }
    })

    const connectingPromise = service.connect({
      chatId: 'c_slow',
      agentId: 'antigravity',
      projectId: 'p1',
      domain: 'jsonui'
    })
    await waitForEvent(events, (e) => e.type === 'status' && e.state === 'connecting')

    // 连接过程中禁止发送消息，避免双进程竞态或无回复
    const blocked = await service.send({
      chatId: 'c_slow',
      agentId: 'antigravity',
      projectId: 'p1',
      domain: 'jsonui',
      prompt: 'too early'
    })
    expect(blocked).toMatchObject({ kind: 'invalid', code: 'agent_chat_connecting' })

    // 连接中途 reset 应在握手完成后立刻清理子进程，不残留孤儿进程
    await service.reset('c_slow')
    releaseInit()
    const connResult = await connectingPromise
    expect(isOk(connResult)).toBe(false)
    expect(killed).toHaveBeenCalled()
    service.dispose()
  })

  it('同参数快速复用已连接会话时也会发出 status=ready 清除前端 connecting 状态', async () => {
    const events: AgentChatStreamEvent[] = []
    const mockAgent = agent({ name: 'fast-reuse' })
      .onRequest('initialize', async () => ({
        protocolVersion: PROTOCOL_VERSION,
        agentCapabilities: {}
      }))
      .onRequest('session/new', async () => ({ sessionId: 'sess_reuse' }))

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
      resolveLaunch: async () =>
        ok({
          agentId: 'antigravity',
          name: 'Antigravity',
          acpMode: 'native',
          command: 'C:/bin/agy.exe',
          args: ['acp'],
          bridgePackage: null
        }),
      mcpConnection: async () => ({ running: false, url: '', token: '' }),
      mcpStatus: () => ({ enabled: false, running: false, port: 42619 }),
      enableMcp: async () => ({ enabled: true, running: true, port: 42619 }),
      projectDirOf: async () => ok('C:/workspace/demo'),
      createCheckpoint: async () => null,
      restoreCheckpoint: async () => ok(null),
      historyFile: tempHistoryFile(),
      publish: (_ch, payload) => events.push(payload as AgentChatStreamEvent),
      appVersion: '0.1.1-beta',
      logger: { debug() {}, info() {}, warn() {}, error() {} }
    })

    const first = await service.connect({
      chatId: 'c_reuse',
      agentId: 'antigravity',
      projectId: 'p1',
      domain: 'jsonui'
    })
    expect(isOk(first)).toBe(true)
    events.length = 0

    const reused = await service.connect({
      chatId: 'c_reuse',
      agentId: 'antigravity',
      projectId: 'p1',
      domain: 'jsonui'
    })
    expect(isOk(reused)).toBe(true)
    expect(events.some((e) => e.type === 'status' && e.state === 'ready')).toBe(true)
    service.dispose()
  })

  it('dispose() 清理 cancelOp 的强杀定时器，防止销毁后误触发', async () => {
    vi.useFakeTimers()
    try {
      const events: AgentChatStreamEvent[] = []
      const killed = vi.fn()
      const mockAgent = agent({ name: 'slow-cancel' })
        .onRequest('initialize', async () => ({
          protocolVersion: PROTOCOL_VERSION,
          agentCapabilities: { promptCapabilities: { image: false } }
        }))
        .onRequest('session/new', async () => ({ sessionId: 'sess_slow' }))
        .onRequest('session/prompt', async () => new Promise(() => undefined))

      const service = createAgentChatService({
        spawnAcp: async () => {
          const pair = createInMemoryAcpPair()
          const conn = mockAgent.connect(pair.agentStream)
          return ok({
            stream: pair.clientStream,
            exited: new Promise<number>(() => undefined),
            recentStderr: () => '',
            kill: () => {
              killed()
              conn.close()
            }
          })
        },
        listAgents: async () => [],
        resolveLaunch: async () =>
          ok({
            agentId: 'antigravity',
            name: 'Antigravity',
            acpMode: 'native',
            command: 'C:/bin/agy.exe',
            args: ['acp'],
            bridgePackage: null
          }),
        mcpConnection: async () => ({ running: false, url: '', token: '' }),
        mcpStatus: () => ({ enabled: false, running: false, port: 42619 }),
        enableMcp: async () => ({ enabled: true, running: true, port: 42619 }),
        projectDirOf: async () => ok('C:/workspace/demo'),
        createCheckpoint: async () => null,
        restoreCheckpoint: async () => ok(null),
        historyFile: tempHistoryFile(),
        publish: (_ch, payload) => events.push(payload as AgentChatStreamEvent),
        appVersion: '0.1.1-beta',
        logger: { debug() {}, info() {}, warn() {}, error() {} }
      })

      await service.connect({
        chatId: 'c_cancel_timer',
        agentId: 'antigravity',
        projectId: 'p1',
        domain: 'workspace'
      })
      void service.send({
        chatId: 'c_cancel_timer',
        agentId: 'antigravity',
        projectId: 'p1',
        domain: 'workspace',
        prompt: 'hang'
      })
      await vi.advanceTimersByTimeAsync(10)
      await service.cancel('c_cancel_timer')
      service.dispose()
      const killsAtDispose = killed.mock.calls.length
      await vi.advanceTimersByTimeAsync(5000)
      expect(killed.mock.calls.length).toBe(killsAtDispose)
    } finally {
      vi.useRealTimers()
    }
  })
})
