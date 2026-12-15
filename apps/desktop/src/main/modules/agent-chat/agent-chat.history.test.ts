/** agent-chat 历史持久化单测：按项目隔离、落盘全字段脱敏与 configValues 键数上限。 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createAgentChatHistoryStore } from './agent-chat.history'

const dirs: string[] = []
afterEach(() => {
  while (dirs.length > 0) rmSync(dirs.pop()!, { recursive: true, force: true })
})

const silentLogger = { debug() {}, info() {}, warn() {}, error() {} }

describe('agent-chat history store', () => {
  it('persists, lists, retrieves, redacts sensitive fields, caps configValues, and removes conversations', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'nw-ac-history-'))
    dirs.push(dir)
    const store = createAgentChatHistoryStore(join(dir, 'history.json'), silentLogger)
    const manyConfigs: Record<string, string> = {}
    for (let i = 0; i < 40; i++) manyConfigs[`k_${i}`] = `v_${i}`
    manyConfigs['k_0'] = 'Bearer cfg_secret_token_001'

    await store.save({
      id: 'conv_1',
      projectId: 'p1',
      domain: 'jsonui',
      title: 'Fix header alignment',
      agentId: 'antigravity',
      acpSessionId: 'acp_1',
      messageCount: 1,
      createdAt: 100,
      updatedAt: 200,
      permissionPolicy: 'auto_safe',
      configValues: manyConfigs,
      messages: [
        {
          id: 'u1',
          role: 'assistant',
          text: 'Auth: Bearer secret_jwt_token_12345',
          thought: 'token=my_secret_value_abc',
          tools: [
            {
              id: 'tc1',
              title: 'curl',
              kind: 'read',
              status: 'completed',
              rawInput: 'Authorization: Bearer raw_in_secret_999',
              rawOutput: 'password=raw_out_secret_999'
            }
          ],
          plan: [{ content: 'Use Bearer plan_secret_123', priority: 'high', status: 'done' }],
          attachments: [
            {
              id: 'att_1',
              kind: 'diagnostic',
              label: 'Bearer att_label_secret_111',
              detail: 'token=att_detail_secret_222',
              message: 'password=att_msg_secret_333'
            }
          ],
          diffs: [
            {
              path: 'ui/a.json',
              kind: 'modified',
              changes: [{ key: 'text', before: 'token=before_secret', after: 'token=after_secret' }]
            }
          ],
          stopReason: 'end_turn',
          error: 'Failed with Bearer err_secret_777',
          timestamp: 100
        }
      ]
    })

    const list = await store.list('p1', 'jsonui')
    expect(list).toHaveLength(1)
    expect(list[0]).toMatchObject({ id: 'conv_1', acpSessionId: 'acp_1' })
    expect(await store.list('other_proj')).toHaveLength(0)

    const got = await store.get('conv_1')
    expect(got).not.toBeNull()
    expect(Object.keys(got!.configValues)).toHaveLength(32)
    const serialized = JSON.stringify(got)
    expect(serialized).not.toContain('secret_jwt_token_12345')
    expect(serialized).not.toContain('my_secret_value_abc')
    expect(serialized).not.toContain('raw_in_secret_999')
    expect(serialized).not.toContain('raw_out_secret_999')
    expect(serialized).not.toContain('plan_secret_123')
    expect(serialized).not.toContain('before_secret')
    expect(serialized).not.toContain('after_secret')
    expect(serialized).not.toContain('err_secret_777')
    expect(serialized).not.toContain('cfg_secret_token_001')
    expect(serialized).not.toContain('att_label_secret_111')
    expect(serialized).not.toContain('att_detail_secret_222')
    expect(serialized).not.toContain('att_msg_secret_333')

    const removedProject = await store.remove('conv_1')
    expect(removedProject).toBe('p1')
    expect(await store.get('conv_1')).toBeNull()
  })
})
