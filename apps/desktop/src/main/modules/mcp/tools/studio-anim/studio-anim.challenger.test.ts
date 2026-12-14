/** studio_anim MCP 工具响应体积裁剪探针：draft_ops(compare) 剥离大 JSON blob 并保留字符统计。 */
import { isOk, ok } from '@workbench/shared'
import { describe, expect, it } from 'vitest'
import { studioAnimDraftOps } from './studio-anim.tools'

describe('studio_anim MCP draft_ops(compare) Token 裁剪探针', () => {
  it('剥离 4 份多 KB JSON blob 并保留摘要与字符计数', async () => {
    const bigAnim = JSON.stringify({
      format_version: '1.8.0',
      animations: { 'animation.hero.slash': { animation_length: 1, padding: 'x'.repeat(4096) } }
    })
    const bigSidecar = JSON.stringify({ version: 1, padding: 'y'.repeat(2048) })
    const res = await studioAnimDraftOps.run(
      { tabId: 'tab_mcp_cmp', action: 'compare' },
      {
        call: async () =>
          ok({
            tabId: 'tab_mcp_cmp',
            hasDraft: true,
            draftId: 'dr_1',
            draftLabel: 'IK',
            createdAt: 1,
            baseChanged: false,
            targetSource: 'session_text',
            mountedFilePath: null,
            baseAnimText: bigAnim,
            draftAnimText: bigAnim,
            baseSidecarJson: bigSidecar,
            draftSidecarJson: bigSidecar,
            summary: {
              affectedClips: ['animation.hero.slash'],
              affectedBones: ['rightArm'],
              keyframeDelta: 1,
              trackDelta: 0,
              hasSidecarChanges: false
            },
            diffs: []
          }) as never
      }
    )

    expect(isOk(res)).toBe(true)
    if (isOk(res)) {
      const payload = res.value as Record<string, unknown>
      expect('baseAnimText' in payload).toBe(false)
      expect('draftAnimText' in payload).toBe(false)
      expect('baseSidecarJson' in payload).toBe(false)
      expect('draftSidecarJson' in payload).toBe(false)
      expect(payload['baseAnimChars']).toBe(bigAnim.length)
      expect(payload['draftAnimChars']).toBe(bigAnim.length)
      expect(payload['baseSidecarChars']).toBe(bigSidecar.length)
      expect(payload['draftSidecarChars']).toBe(bigSidecar.length)
    }
  })
})
