/** studio-editor-api IPC 代理剥离回归测试：null 原型对象内嵌 Vue Proxy 可安全通过 structuredClone。 */
import { reactive } from 'vue'
import { afterEach, describe, expect, it } from 'vitest'
import { ok } from '@workbench/shared'
import { studioEditorApi } from './studio-editor-api'

describe('studioEditorApi IPC plain() cloning', () => {
  const originalWorkbench = (globalThis as { window?: { workbench?: unknown } }).window?.workbench

  afterEach(() => {
    const w = (globalThis as { window?: { workbench?: unknown } }).window
    if (w) w.workbench = originalWorkbench
  })

  it('strips Vue reactive proxies nested inside Object.create(null) records before IPC structuredClone', async () => {
    const received: unknown[] = []
    const g = globalThis as { window?: { workbench?: unknown } }
    g.window = {
      workbench: {
        invoke: async (_ch: string, payload: unknown) => {
          const cloned = structuredClone(payload)
          received.push(cloned)
          return ok({
            saved: true,
            storageMode: 'project_sidecar',
            relativePath: '.mcwb/anim/x.rig.json'
          })
        }
      }
    }

    const reactiveFrame = reactive({
      id: 'cf_1',
      kind: 'active' as const,
      startTime: 0.1,
      endTime: 0.35,
      label: '判定'
    })
    const nullProtoRecord = Object.create(null) as Record<string, unknown>
    nullProtoRecord['animation.hero.slash'] = [reactiveFrame]

    const res = await studioEditorApi.saveRigMeta({
      projectId: 'proj_1',
      sourceKey: { kind: 'project', relativePath: 'models/hero.geo.json' },
      sidecar: {
        version: 1,
        sourceKind: 'project',
        modelKey: 'project:models/hero.geo.json',
        rigMeta: {
          version: 1,
          skeletonKind: 'humanoid_6',
          boneRoles: {},
          ikChains: [],
          jointLimits: {},
          massOverrides: {},
          fulcrumSensitivity: 0.5
        },
        combatFramesByClip: nullProtoRecord as never
      }
    })

    expect(res.kind).toBe('ok')
    expect(received).toHaveLength(1)
  })
})
