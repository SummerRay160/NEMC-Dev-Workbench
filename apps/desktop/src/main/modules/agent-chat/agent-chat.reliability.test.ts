/** agent-chat 可靠性与多窗口协同回归单测：dispose 即时清理、多回合零未处理拒绝、权限校验与跨窗口历史占用标记。 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { agent, ndJsonStream, PROTOCOL_VERSION } from '@agentclientprotocol/sdk'
import { isOk, ok } from '@workbench/shared'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AgentChatStreamEvent } from '../../../shared/dto/agent-chat'
import { createAgentChatService } from './agent-chat.service'

const tempDirs: string[] = []
function tempHistoryFile(): string {
  const dir = mkdtempSync(join(tmpdir(), 'nw-ac-rel-'))
  tempDirs.push(dir)
  return join(dir, 'history.json')
}
afterEach(() => {
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true })
})

function createPair() {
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

describe('agent-chat reliability, permission validation & multi-window history', () => {
  it('immediately kills in-flight connecting process on dispose() and prevents TOCTOU double connect', async () => {
    const events: AgentChatStreamEvent[] = []
    let releaseInit!: () => void
    const initGate = new Promise<void>((r) => {
      releaseInit = r
    })
    const killed = vi.fn()
    const mockAgent = agent({ name: 'hang-init' })
      .onRequest('initialize', async () => {
        await initGate
        return { protocolVersion: PROTOCOL_VERSION, agentCapabilities: {} }
      })
      .onRequest('session/new', async () => ({ sessionId: 's_hang' }))

    const service = createAgentChatService({
      spawnAcp: async () => {
        const pair = createPair()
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
      projectDirOf: async () => {
        await new Promise((r) => setTimeout(r, 15))
        return ok('C:/workspace/demo')
      },
      createCheckpoint: async () => null,
      restoreCheckpoint: async () => ok(null),
      historyFile: tempHistoryFile(),
      publish: (_ch, payload) => events.push(payload as AgentChatStreamEvent),
      appVersion: '0.1.1-beta',
      logger: { debug() {}, info() {}, warn() {}, error() {} }
    })

    // 在 projectDirOf 解析之前连续两次 connect，第二次必须立即返回 agent_chat_connecting
    const first = service.connect({
      chatId: 'c_race',
      agentId: 'antigravity',
      projectId: 'p1',
      domain: 'jsonui'
    })
    const second = await service.connect({
      chatId: 'c_race',
      agentId: 'antigravity',
      projectId: 'p1',
      domain: 'jsonui'
    })
    expect(second).toMatchObject({ kind: 'invalid', code: 'agent_chat_connecting' })

    await waitForEvent(events, (e) => e.type === 'status' && e.state === 'connecting')
    await new Promise((r) => setTimeout(r, 20))

    // dispose 必须立刻终止正在握手的子进程，不等握手完成
    service.dispose()
    expect(killed).toHaveBeenCalledTimes(1)
    releaseInit()
    const res = await first
    expect(isOk(res)).toBe(false)
  })

  it('produces zero unhandled rejections across multiple turns and validates answerPermission options & chatId', async () => {
    const unhandled: unknown[] = []
    const onUnhandled = (reason: unknown) => unhandled.push(reason)
    process.on('unhandledRejection', onUnhandled)
    try {
      const events: AgentChatStreamEvent[] = []
      const historyChanged: string[] = []
      let turnNo = 0
      const mockAgent = agent({ name: 'multi-turn-agent' })
        .onRequest('initialize', async () => ({
          protocolVersion: PROTOCOL_VERSION,
          agentCapabilities: {}
        }))
        .onRequest('session/new', async () => ({ sessionId: 's_multi' }))
        .onRequest('session/prompt', async ({ params, client }) => {
          turnNo += 1
          if (turnNo === 1) {
            await client.request('session/request_permission', {
              sessionId: params.sessionId,
              toolCall: { toolCallId: 'tc_1', title: 'Edit file', kind: 'edit' },
              options: [
                { optionId: 'allow_once', name: 'Allow once', kind: 'allow_once' },
                { optionId: 'reject_once', name: 'Reject', kind: 'reject_once' }
              ]
            })
          }
          return { stopReason: 'end_turn' }
        })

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
        historyFile: tempHistoryFile(),
        publish: (ch, payload) => {
          if (ch === 'agent-chat:history-changed') {
            historyChanged.push((payload as { projectId: string }).projectId)
          } else {
            events.push(payload as AgentChatStreamEvent)
          }
        },
        appVersion: '0.1.1-beta',
        logger: { debug() {}, info() {}, warn() {}, error() {} }
      })

      // 窗口 A 占用 conv_shared
      await service.historySave({
        id: 'conv_shared',
        projectId: 'p1',
        domain: 'jsonui',
        title: 'Shared',
        agentId: 'antigravity',
        acpSessionId: 's_multi',
        messageCount: 0,
        createdAt: 1,
        updatedAt: 2,
        permissionPolicy: 'ask',
        configValues: {},
        messages: []
      })
      expect(historyChanged).toEqual(['p1'])

      const t1 = await service.send({
        chatId: 'editor_winA',
        agentId: 'antigravity',
        projectId: 'p1',
        domain: 'jsonui',
        conversationId: 'conv_shared',
        prompt: 'first turn'
      })
      expect(isOk(t1)).toBe(true)

      // 窗口 B 查询历史时应看到 conv_shared 被其他窗口占用；窗口 A 自己查询不应标记
      const listForB = await service.historyList('p1', 'jsonui', 'editor_winB')
      const listForA = await service.historyList('p1', 'jsonui', 'editor_winA')
      expect(isOk(listForB) && listForB.value[0]?.activeInOtherWindow).toBe(true)
      expect(isOk(listForA) && listForA.value[0]?.activeInOtherWindow).toBeUndefined()

      // 权限回答校验：错误 chatId 与非法 optionId 均应拒绝，合法 optionId 放行
      const permEvt = await waitForEvent(events, (e) => e.type === 'permission_request')
      if (permEvt.type === 'permission_request') {
        expect(
          isOk(service.answerPermission(permEvt.request.requestId, 'allow_once', 'editor_winB'))
        ).toBe(false)
        expect(
          isOk(service.answerPermission(permEvt.request.requestId, 'forged_opt', 'editor_winA'))
        ).toBe(false)
        expect(
          isOk(service.answerPermission(permEvt.request.requestId, 'allow_once', 'editor_winA'))
        ).toBe(true)
      }
      if (isOk(t1)) {
        await waitForEvent(events, (e) => e.type === 'turn_done' && e.turnId === t1.value.turnId)
      }

      // 连续多回合后关闭进程，应零 unhandledRejection
      for (let i = 0; i < 3; i++) {
        const res = await service.send({
          chatId: 'editor_winA',
          agentId: 'antigravity',
          projectId: 'p1',
          domain: 'jsonui',
          prompt: `turn ${i + 2}`
        })
        expect(isOk(res)).toBe(true)
        if (isOk(res)) {
          await waitForEvent(events, (e) => e.type === 'turn_done' && e.turnId === res.value.turnId)
        }
      }

      await service.historyDelete('conv_shared')
      expect(historyChanged).toEqual(['p1', 'p1'])
      service.dispose()
      await new Promise((r) => setTimeout(r, 30))
      expect(unhandled).toEqual([])
    } finally {
      process.off('unhandledRejection', onUnhandled)
    }
  })

  it('连接期间 cancel 发送 status=disconnected 且 turn_done 后可立即开始下一回合（不卡在 busy）', async () => {
    const events: AgentChatStreamEvent[] = []
    let releaseInit!: () => void
    const initGate = new Promise<void>((r) => {
      releaseInit = r
    })
    let connectAttempt = 0
    const mockAgent = agent({ name: 'cancel-during-connect' })
      .onRequest('initialize', async () => {
        if (connectAttempt === 1) await initGate
        return { protocolVersion: PROTOCOL_VERSION, agentCapabilities: {} }
      })
      .onRequest('session/new', async () => ({ sessionId: `s_${connectAttempt}` }))
      .onRequest('session/prompt', async ({ params, client }) => {
        await client.notify('session/update', {
          sessionId: params.sessionId,
          update: {
            sessionUpdate: 'agent_message_chunk',
            content: { type: 'text', text: 'ok' }
          }
        })
        return { stopReason: 'end_turn' }
      })

    const service = createAgentChatService({
      spawnAcp: async () => {
        connectAttempt += 1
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
      historyFile: tempHistoryFile(),
      publish: (_ch, payload) => events.push(payload as AgentChatStreamEvent),
      appVersion: '0.1.1-beta',
      logger: { debug() {}, info() {}, warn() {}, error() {} }
    })

    const connecting = service.connect({
      chatId: 'c_cancel_conn',
      agentId: 'antigravity',
      projectId: 'p1',
      domain: 'jsonui'
    })
    await waitForEvent(events, (e) => e.type === 'status' && e.state === 'connecting')

    await service.cancel('c_cancel_conn')
    expect(events.some((e) => e.type === 'status' && e.state === 'disconnected')).toBe(true)
    releaseInit()
    await connecting

    // 取消连接后可立即重连并发送连续两回合，turn_done 后状态立刻恢复为 idle
    const recon = await service.connect({
      chatId: 'c_cancel_conn',
      agentId: 'antigravity',
      projectId: 'p1',
      domain: 'model_anim'
    })
    expect(isOk(recon)).toBe(true)
    const t1 = await service.send({
      chatId: 'c_cancel_conn',
      agentId: 'antigravity',
      projectId: 'p1',
      domain: 'model_anim',
      prompt: 'turn 1'
    })
    expect(isOk(t1)).toBe(true)
    if (isOk(t1)) {
      await waitForEvent(events, (e) => e.type === 'turn_done' && e.turnId === t1.value.turnId)
    }
    const t2 = await service.send({
      chatId: 'c_cancel_conn',
      agentId: 'antigravity',
      projectId: 'p1',
      domain: 'model_anim',
      prompt: 'turn 2'
    })
    expect(isOk(t2)).toBe(true)
    service.dispose()
  })
})
