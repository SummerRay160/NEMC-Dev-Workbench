/** agent-chat 主进程会话竞态探针：快路径复用 connect() 广播 ready 与 startTurnStream 清除 live.busy。 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { agent, ndJsonStream, PROTOCOL_VERSION } from '@agentclientprotocol/sdk'
import { isOk, ok, type Result } from '@workbench/shared'
import { afterEach, describe, expect, it } from 'vitest'
import type { AgentChatConnectResult, AgentChatStreamEvent } from '../../../shared/dto/agent-chat'
import { createAgentChatService } from './agent-chat.service'

const tempDirs: string[] = []
afterEach(() => {
  while (tempDirs.length > 0) {
    const d = tempDirs.pop()
    if (d) rmSync(d, { recursive: true, force: true })
  }
})

function createPair() {
  const c2a = new TransformStream<Uint8Array, Uint8Array>()
  const a2c = new TransformStream<Uint8Array, Uint8Array>()
  return {
    clientStream: ndJsonStream(c2a.writable, a2c.readable),
    agentStream: ndJsonStream(a2c.writable, c2a.readable)
  }
}

describe('agent-chat 快路径复用与 idle/busy 竞态探针', () => {
  it('快路径复用 connect() 广播 ready；startTurnStream 在发 idle 前已清除 live.busy', async () => {
    const events: AgentChatStreamEvent[] = []
    const dir = mkdtempSync(join(tmpdir(), 'nw-ac-chal-'))
    tempDirs.push(dir)

    const mockAgent = agent({ name: 'fast-reuse-agent' })
      .onRequest('initialize', async () => ({
        protocolVersion: PROTOCOL_VERSION,
        agentCapabilities: {}
      }))
      .onRequest('session/new', async () => ({ sessionId: 'sess_fast' }))
      .onRequest('session/prompt', async () => ({ stopReason: 'end_turn' }))

    const reconnectRef: { current: Promise<Result<AgentChatConnectResult>> | null } = {
      current: null
    }

    const service = createAgentChatService({
      spawnAcp: async () => {
        const pair = createPair()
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
      historyFile: join(dir, 'history.json'),
      publish: (_ch, payload) => {
        const ev = payload as AgentChatStreamEvent
        events.push(ev)
        if (ev.type === 'status' && ev.state === 'idle' && !reconnectRef.current) {
          // 在收到 idle 事件的同一同步微任务帧立刻重连，若 live.busy 未先清零必撞 agent_chat_busy
          reconnectRef.current = service.connect({
            chatId: 'c_fast',
            agentId: 'antigravity',
            projectId: 'p1',
            domain: 'model_anim',
            resumeSessionId: 'sess_fast'
          })
        }
      },
      appVersion: '0.1.1-beta',
      logger: { debug() {}, info() {}, warn() {}, error() {} }
    })

    const c1 = await service.connect({
      chatId: 'c_fast',
      agentId: 'antigravity',
      projectId: 'p1',
      domain: 'model_anim'
    })
    expect(isOk(c1)).toBe(true)

    events.length = 0
    // 快路径复用同一 sessionId：必须发出 status='ready'
    const c2 = await service.connect({
      chatId: 'c_fast',
      agentId: 'antigravity',
      projectId: 'p1',
      domain: 'model_anim',
      resumeSessionId: 'sess_fast'
    })
    expect(isOk(c2)).toBe(true)
    expect(events.some((e) => e.type === 'status' && e.state === 'ready')).toBe(true)

    // 发送回合，并在收到 idle 的瞬间触发同会话重连，不得返回 agent_chat_busy
    const sent = await service.send({
      chatId: 'c_fast',
      agentId: 'antigravity',
      projectId: 'p1',
      domain: 'model_anim',
      prompt: 'hi'
    })
    expect(isOk(sent)).toBe(true)
    await new Promise((r) => setTimeout(r, 80))
    expect(reconnectRef.current).not.toBeNull()
    if (reconnectRef.current) {
      const reconRes = await reconnectRef.current
      expect(isOk(reconRes)).toBe(true)
    }
    service.dispose()
  })
})
