/** 插件长任务注册表：150ms 节流推送任务进度、环形日志缓冲、取消传播与退出清停。 */
import { randomUUID } from 'node:crypto'
import type {
  PluginTaskFinishOutcome,
  PluginTaskPatch,
  PluginTaskStartSpec,
  PluginTaskStatus
} from '@workbench/plugin-contract'
import { fail, ok, type Result } from '@workbench/shared'
import type { PluginTaskView } from '../../../../shared/dto/plugins'
import type { Publish } from '../../../ipc/events'

const EMIT_INTERVAL_MS = 150
const MAX_FINISHED_TASKS = 20
const MAX_LOG_LINES = 200

interface MutableTask {
  readonly taskId: string
  readonly pluginId: string
  readonly pluginName: string
  title: string
  status: PluginTaskStatus
  progress: number | null
  detail: string
  rateText: string | null
  readonly viewId: string | null
  readonly startedAt: number
  updatedAt: number
}

interface TaskRegistryDeps {
  readonly publish: Publish
  readonly onCancelToWorker: (pluginId: string, taskId: string) => void
  readonly now?: () => number
  readonly throttleMs?: number
}

export interface TaskRegistry {
  start(pluginId: string, pluginName: string, spec: PluginTaskStartSpec): string
  progress(pluginId: string, taskId: string, patch: PluginTaskPatch): boolean
  log(pluginId: string, taskId: string | null, line: string): void
  finish(pluginId: string, taskId: string, outcome: PluginTaskFinishOutcome): boolean
  cancelTask(taskId: string): Result<null>
  dismissTask(taskId: string): Result<null>
  clearFailedTasks(): Result<null>
  cancelPluginTasks(pluginId: string): void
  stopAllTasks(): Promise<void>
  activeTaskCount(pluginId?: string): number
  listTasks(): readonly PluginTaskView[]
  recentLogs(pluginId: string): readonly string[]
  clearPluginLogs(pluginId: string): void
  dispose(): void
}

function toView(task: MutableTask): PluginTaskView {
  return {
    taskId: task.taskId,
    pluginId: task.pluginId,
    pluginName: task.pluginName,
    title: task.title,
    status: task.status,
    progress: task.progress,
    detail: task.detail,
    rateText: task.rateText,
    viewId: task.viewId,
    startedAt: task.startedAt,
    updatedAt: task.updatedAt
  }
}

function clampProgress(val: number | null | undefined): number | null {
  if (val === undefined || val === null || !Number.isFinite(val)) return null
  return Math.max(0, Math.min(100, Math.round(val)))
}

function pruneFinished(tasks: Map<string, MutableTask>): void {
  const finished = [...tasks.values()]
    .filter((t) => t.status !== 'running')
    .sort((a, b) => a.updatedAt - b.updatedAt)
  const overflow = finished.length - MAX_FINISHED_TASKS
  for (let i = 0; i < overflow; i += 1) {
    const item = finished[i]
    if (item) tasks.delete(item.taskId)
  }
}

function createTaskEmitter(publish: Publish, tasks: Map<string, MutableTask>, interval: number) {
  let timer: ReturnType<typeof setTimeout> | null = null
  let disposed = false

  const emitNow = (): void => {
    if (timer) {
      clearTimeout(timer)
      timer = null
    }
    if (disposed) return
    pruneFinished(tasks)
    publish('plugins:task-updated', { tasks: [...tasks.values()].map(toView) })
  }

  return {
    isDisposed: () => disposed,
    emitNow,
    scheduleEmit: (): void => {
      if (disposed || timer) return
      timer = setTimeout(emitNow, interval)
    },
    dispose: (): void => {
      disposed = true
      if (timer) {
        clearTimeout(timer)
        timer = null
      }
    }
  }
}

function cancelTasksWhere(input: {
  readonly tasks: Map<string, MutableTask>
  readonly ts: number
  readonly predicate: (t: MutableTask) => boolean
  readonly onCancelToWorker: (pluginId: string, taskId: string) => void
}): boolean {
  let changed = false
  for (const task of input.tasks.values()) {
    if (task.status !== 'running' || !input.predicate(task)) continue
    task.status = 'cancelled'
    task.updatedAt = input.ts
    input.onCancelToWorker(task.pluginId, task.taskId)
    changed = true
  }
  return changed
}

function applyTaskProgress(task: MutableTask, patch: PluginTaskPatch, ts: number): void {
  if (patch.title !== undefined) task.title = patch.title
  if (patch.progress !== undefined) task.progress = clampProgress(patch.progress)
  if (patch.detail !== undefined) task.detail = patch.detail
  if (patch.rateText !== undefined) task.rateText = patch.rateText ?? null
  task.updatedAt = ts
}

function createStartTask(
  tasks: Map<string, MutableTask>,
  emitter: ReturnType<typeof createTaskEmitter>,
  now: () => number
) {
  return (pluginId: string, pluginName: string, spec: PluginTaskStartSpec): string => {
    const taskId = randomUUID()
    const ts = now()
    tasks.set(taskId, {
      taskId,
      pluginId,
      pluginName,
      title: spec.title,
      status: 'running',
      progress: null,
      detail: spec.detail ?? '',
      rateText: null,
      viewId: spec.viewId ?? null,
      startedAt: ts,
      updatedAt: ts
    })
    emitter.scheduleEmit()
    return taskId
  }
}

function appendTaskLog(input: {
  readonly tasks: Map<string, MutableTask>
  readonly logs: Map<string, string[]>
  readonly emitter: ReturnType<typeof createTaskEmitter>
  readonly publish: Publish
  readonly pluginId: string
  readonly taskId: string | null
  readonly line: string
}): void {
  const { tasks, logs, emitter, publish, pluginId, taskId, line } = input
  const task = taskId ? tasks.get(taskId) : null
  if (taskId && (!task || task.pluginId !== pluginId)) return
  const ring = logs.get(pluginId) ?? []
  ring.push(line)
  if (ring.length > MAX_LOG_LINES) ring.splice(0, ring.length - MAX_LOG_LINES)
  logs.set(pluginId, ring)
  if (!emitter.isDisposed()) publish('plugins:log-line', { pluginId, lines: [line] })
}

function finishTaskImpl(input: {
  readonly tasks: Map<string, MutableTask>
  readonly emitter: ReturnType<typeof createTaskEmitter>
  readonly pluginId: string
  readonly taskId: string
  readonly outcome: PluginTaskFinishOutcome
  readonly ts: number
}): boolean {
  const task = input.tasks.get(input.taskId)
  if (!task || task.pluginId !== input.pluginId || task.status !== 'running') return false
  task.status = input.outcome.status
  if (input.outcome.detail !== undefined) task.detail = input.outcome.detail
  if (input.outcome.status === 'completed' && task.progress !== null) task.progress = 100
  task.updatedAt = input.ts
  input.emitter.scheduleEmit()
  return true
}

function cancelTaskImpl(input: {
  readonly tasks: Map<string, MutableTask>
  readonly emitter: ReturnType<typeof createTaskEmitter>
  readonly taskId: string
  readonly ts: number
  readonly onCancelToWorker: (pluginId: string, taskId: string) => void
}): Result<null> {
  const task = input.tasks.get(input.taskId)
  if (!task) return fail('invalid', '找不到指定的插件任务', { code: 'plugin_task_not_found' })
  if (task.status !== 'running') return ok(null)
  task.status = 'cancelled'
  task.updatedAt = input.ts
  input.onCancelToWorker(task.pluginId, input.taskId)
  input.emitter.scheduleEmit()
  return ok(null)
}

function dismissTaskImpl(
  tasks: Map<string, MutableTask>,
  emitter: ReturnType<typeof createTaskEmitter>,
  taskId: string
): Result<null> {
  const task = tasks.get(taskId)
  if (!task || task.status === 'running') return ok(null)
  tasks.delete(taskId)
  emitter.emitNow()
  return ok(null)
}

function clearFailedTasksImpl(
  tasks: Map<string, MutableTask>,
  emitter: ReturnType<typeof createTaskEmitter>
): Result<null> {
  let changed = false
  for (const [id, task] of [...tasks.entries()]) {
    if (task.status !== 'failed') continue
    tasks.delete(id)
    changed = true
  }
  if (changed) emitter.emitNow()
  return ok(null)
}

export function createTaskRegistry(deps: TaskRegistryDeps): TaskRegistry {
  const now = deps.now ?? Date.now
  const tasks = new Map<string, MutableTask>()
  const logs = new Map<string, string[]>()
  const emitter = createTaskEmitter(deps.publish, tasks, deps.throttleMs ?? EMIT_INTERVAL_MS)

  return {
    start: createStartTask(tasks, emitter, now),
    progress(pluginId, taskId, patch) {
      const task = tasks.get(taskId)
      if (!task || task.pluginId !== pluginId || task.status !== 'running') return false
      applyTaskProgress(task, patch, now())
      emitter.scheduleEmit()
      return true
    },
    log: (pluginId, taskId, line) =>
      appendTaskLog({ tasks, logs, emitter, publish: deps.publish, pluginId, taskId, line }),
    finish: (pluginId, taskId, outcome) =>
      finishTaskImpl({ tasks, emitter, pluginId, taskId, outcome, ts: now() }),
    cancelTask: (taskId) =>
      cancelTaskImpl({
        tasks,
        emitter,
        taskId,
        ts: now(),
        onCancelToWorker: deps.onCancelToWorker
      }),
    dismissTask: (taskId) => dismissTaskImpl(tasks, emitter, taskId),
    clearFailedTasks: () => clearFailedTasksImpl(tasks, emitter),
    cancelPluginTasks(pluginId) {
      const changed = cancelTasksWhere({
        tasks,
        ts: now(),
        predicate: (t) => t.pluginId === pluginId,
        onCancelToWorker: deps.onCancelToWorker
      })
      if (changed) emitter.scheduleEmit()
    },
    async stopAllTasks() {
      const changed = cancelTasksWhere({
        tasks,
        ts: now(),
        predicate: () => true,
        onCancelToWorker: deps.onCancelToWorker
      })
      if (changed) emitter.emitNow()
    },
    activeTaskCount: (pluginId) =>
      [...tasks.values()].filter(
        (t) => t.status === 'running' && (!pluginId || t.pluginId === pluginId)
      ).length,
    listTasks: () => [...tasks.values()].map(toView),
    recentLogs: (pluginId) => [...(logs.get(pluginId) ?? [])],
    clearPluginLogs: (pluginId) => void logs.delete(pluginId),
    dispose: () => emitter.dispose()
  }
}
