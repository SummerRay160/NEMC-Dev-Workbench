/** 跨文件源控件查询、就地穿透编辑与写回：在当前 UI 预览上下文中直接修改项目内的继承源控件。 */
import { readFile } from 'node:fs/promises'
import { relative, resolve } from 'node:path'
import {
  applyNodeMutation,
  parseDocumentTree,
  type EditableNode
} from '@etrnex-studio/jsonui-engine'
import { fail, isOk, ok, type Result } from '@workbench/shared'
import { writeAtomically } from '../../../infra/json-store'
import type {
  InspectedSourceNode,
  JsonUiMutationInput,
  JsonUiSceneView
} from '../../../../shared/dto/studio-editor'
import { isRealPathInsideDir, resolvePackRootForFile } from '../assets'
import type { EditorSession } from './sessions.registry'
import { ensureProjectWatch } from './sessions.open'
import {
  broadcastAllWindows,
  invalidatePackRuntime,
  renderSessionView,
  type EditorRuntimeContext,
  type RenderQuery
} from './sessions.state'

function findNodeByPath(nodes: readonly EditableNode[], targetPath: string): EditableNode | null {
  for (const node of nodes) {
    if (node.path === targetPath) return node
    const nested = findNodeByPath(node.children, targetPath)
    if (nested) return nested
  }
  return null
}

async function ensureSourceSession(
  ctx: EditorRuntimeContext,
  projectId: string,
  filePath: string
): Promise<Result<EditorSession>> {
  const projRes = await ctx.deps.projectOf(projectId)
  if (!isOk(projRes)) return projRes
  const proj = projRes.value
  const absFile = resolve(filePath)
  if (!(await isRealPathInsideDir(proj.dir, absFile))) {
    return fail('invalid', '源控件文件不在当前项目目录内，禁止修改', {
      code: 'editor_file_outside_project'
    })
  }
  const existing = ctx.sessions.findByFile(absFile)
  if (existing) return ok(existing)
  let text: string
  try {
    text = await readFile(absFile, 'utf8')
  } catch {
    return fail('invalid', '无法读取源控件文件', { code: 'editor_file_unreadable' })
  }
  ensureProjectWatch(ctx, proj.id, proj.dir)
  return ok(
    ctx.sessions.openOrGet({
      kind: 'jsonui',
      projectId: proj.id,
      projectName: proj.name,
      packRoot: resolvePackRootForFile(proj, absFile),
      filePath: absFile,
      relativePath: relative(proj.dir, absFile).replaceAll('\\', '/'),
      text
    })
  )
}

export async function inspectSourceNodeOp(
  ctx: EditorRuntimeContext,
  input: { readonly projectId: string; readonly filePath: string; readonly nodePath: string }
): Promise<Result<InspectedSourceNode>> {
  const projRes = await ctx.deps.projectOf(input.projectId)
  if (!isOk(projRes)) return projRes
  const absFile = resolve(input.filePath)
  if (!(await isRealPathInsideDir(projRes.value.dir, absFile))) {
    return fail('invalid', '源控件文件不在当前项目目录内', { code: 'editor_file_outside_project' })
  }
  const existing = ctx.sessions.findByFile(absFile)
  let text: string
  try {
    text = existing ? existing.currentText : await readFile(absFile, 'utf8')
  } catch {
    return fail('invalid', '无法读取源控件文件', { code: 'editor_file_unreadable' })
  }
  const tree = parseDocumentTree(text)
  const node = findNodeByPath(tree.nodes, input.nodePath)
  if (!node) {
    return fail('invalid', `源文件中未找到节点：${input.nodePath}`, {
      code: 'editor_source_node_not_found'
    })
  }
  return ok({
    filePath: absFile,
    relativePath: relative(projRes.value.dir, absFile).replaceAll('\\', '/'),
    dirty: existing ? existing.currentText !== existing.savedText : false,
    node
  })
}

/** 修改跨文件源控件：在目标会话独立串行锁内变更，不嵌套宿主会话锁，避免 AB-BA 死锁。 */
export async function mutateSourceFileOp(
  ctx: EditorRuntimeContext,
  hostSession: EditorSession,
  input: RenderQuery & { readonly mutation: JsonUiMutationInput; readonly targetFile: string }
): Promise<Result<JsonUiSceneView>> {
  const targetRes = await ensureSourceSession(ctx, hostSession.projectId, input.targetFile)
  if (!isOk(targetRes)) return targetRes
  const target = targetRes.value
  const mutated = await ctx.sessions.serial(target.tabId, async () => {
    try {
      const next = applyNodeMutation(target.currentText, input.mutation)
      ctx.sessions.pushSnapshot(target.tabId, next.text, next.selectedPath)
      return ok(null)
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error)
      return fail('invalid', msg, { code: 'editor_mutation_failed' })
    }
  })
  if (!isOk(mutated)) return mutated
  const rendered = await renderSessionView(ctx, hostSession, input)
  void broadcastAllWindows(ctx)
  return rendered
}

export async function saveSourceFileOp(
  ctx: EditorRuntimeContext,
  input: { readonly projectId: string; readonly filePath: string }
): Promise<Result<{ readonly filePath: string; readonly dirty: boolean }>> {
  const projRes = await ctx.deps.projectOf(input.projectId)
  if (!isOk(projRes)) return projRes
  const absFile = resolve(input.filePath)
  if (!(await isRealPathInsideDir(projRes.value.dir, absFile))) {
    return fail('invalid', '源控件文件不在当前项目目录内', { code: 'editor_file_outside_project' })
  }
  const target = ctx.sessions.findByFile(absFile)
  if (!target) return ok({ filePath: absFile, dirty: false })
  return ctx.sessions.serial(target.tabId, async () => {
    try {
      ctx.deps.watcher.markSelfWrite(target.filePath)
      await writeAtomically(target.filePath, target.currentText)
      ctx.sessions.markSaved(target.tabId, target.currentText)
      await invalidatePackRuntime(ctx, target.packRoot)
      await broadcastAllWindows(ctx)
      return ok({ filePath: absFile, dirty: false })
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error)
      return fail('internal', `保存源文件失败：${msg}`, { code: 'editor_file_unreadable' })
    }
  })
}

export async function saveDetachedDirtySources(
  ctx: EditorRuntimeContext,
  projectId: string
): Promise<Result<void>> {
  const detached = ctx.sessions
    .all()
    .filter(
      (s) =>
        s.projectId === projectId &&
        s.currentText !== s.savedText &&
        !ctx.windows.windowOfTab(s.tabId)
    )
  const touchedPackRoots = new Set<string>()
  for (const s of detached) {
    const res = await ctx.sessions.serial(s.tabId, async () => {
      if (s.currentText === s.savedText) return ok(null)
      try {
        ctx.deps.watcher.markSelfWrite(s.filePath)
        await writeAtomically(s.filePath, s.currentText)
        ctx.sessions.markSaved(s.tabId, s.currentText)
        touchedPackRoots.add(s.packRoot)
        return ok(null)
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error)
        return fail('internal', `保存附属源文件失败：${msg}`, { code: 'editor_file_unreadable' })
      }
    })
    if (!isOk(res)) return res
  }
  for (const packRoot of touchedPackRoots) {
    await invalidatePackRuntime(ctx, packRoot)
  }
  return ok(undefined)
}
