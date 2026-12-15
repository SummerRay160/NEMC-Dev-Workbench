/** 插件私有 kv.json 键值存储：作用域严格限定在 data/<pluginId>/ 下并排队原子写入。 */
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { writeAtomically } from '../../../infra/json-store'
import { pluginDataDir } from './paths'

export interface PluginKvStore {
  getState(pluginId: string, key: string): Promise<unknown>
  setState(pluginId: string, key: string, value: unknown): Promise<void>
}

const queues = new Map<string, Promise<unknown>>()

function validateKey(key: string): string {
  if (typeof key !== 'string' || key.length === 0 || key.length > 256) {
    throw new Error('插件存储键名无效')
  }
  return key
}

function enqueue(file: string, task: () => Promise<void>): Promise<void> {
  const next = (queues.get(file) ?? Promise.resolve()).then(task, task)
  const tail = next.catch(() => undefined)
  queues.set(file, tail)
  void tail.then(() => {
    if (queues.get(file) === tail) queues.delete(file)
  })
  return next
}

async function readRecord(file: string): Promise<Record<string, unknown>> {
  const raw = await readFile(file, 'utf8').catch(() => null)
  if (!raw) return {}
  try {
    const parsed = JSON.parse(raw) as unknown
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>
    }
  } catch {
    // 损坏时返回空对象
  }
  return {}
}

export function createPluginKvStore(getBaseRoot: () => string): PluginKvStore {
  const fileFor = (pluginId: string): string =>
    join(pluginDataDir(getBaseRoot(), pluginId), 'kv.json')

  return {
    async getState(pluginId, key) {
      const k = validateKey(key)
      const file = fileFor(pluginId)
      const pending = queues.get(file)
      if (pending) await pending
      const data = await readRecord(file)
      return data[k]
    },
    async setState(pluginId, key, value) {
      const k = validateKey(key)
      const file = fileFor(pluginId)
      await enqueue(file, async () => {
        const data = await readRecord(file)
        if (value === undefined) delete data[k]
        else data[k] = value
        await writeAtomically(file, `${JSON.stringify(data, null, 2)}\n`)
      })
    }
  }
}
