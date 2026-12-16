/** 编辑器 · UI 设计（查询、打开与预览截图）：操作 studio-editor 内存会话，不直接修改磁盘文件。 */
import { z } from 'zod'
import { isOk, ok } from '@workbench/shared'
import type { ToolContent } from '@workbench/mcp-server'
import type { JsonUiEditableNode, JsonUiSceneView } from '../../../../../shared/dto/studio-editor'
import { defineTool, richResult } from '../define'

export const tabIdSchema = z
  .string()
  .trim()
  .min(1)
  .max(128)
  .describe('编辑器标签会话 ID（由 studio_ui_sessions 或 studio_ui_open 返回）')

export const renderQueryInput = {
  ref: z.string().trim().max(256).optional().describe('可选，指定预览的控件引用（namespace.name）'),
  width: z.number().int().min(64).max(2048).optional().describe('可选，UI 逻辑视口宽度'),
  height: z.number().int().min(64).max(2048).optional().describe('可选，UI 逻辑视口高度'),
  preset: z
    .enum(['desktop', 'mobile', 'mobile_safezone'])
    .optional()
    .describe('可选，渲染预设（desktop / mobile / mobile_safezone）'),
  scenario: z.string().max(128).optional().describe('可选，预览场景名')
}

export function pickRenderQuery(args: {
  readonly target?: 'live' | 'draft'
  readonly ref?: string
  readonly width?: number
  readonly height?: number
  readonly preset?: 'desktop' | 'mobile' | 'mobile_safezone'
  readonly scenario?: string
}) {
  return {
    ...(args.target !== undefined ? { target: args.target } : {}),
    ...(args.ref !== undefined ? { ref: args.ref } : {}),
    ...(args.width !== undefined ? { width: args.width } : {}),
    ...(args.height !== undefined ? { height: args.height } : {}),
    ...(args.preset !== undefined ? { preset: args.preset } : {}),
    ...(args.scenario !== undefined ? { scenario: args.scenario } : {})
  }
}

interface PrunedEditableNode {
  readonly path: string
  readonly key: string
  readonly name: string
  readonly type: JsonUiEditableNode['type']
  readonly visible: boolean
  readonly extendsRef?: string
  readonly childCount: number
  readonly hasMoreChildren?: boolean
  readonly props?: Readonly<Record<string, unknown>>
  readonly children?: readonly PrunedEditableNode[]
}

interface SummarizeSceneOptions {
  readonly nodePath?: string
  readonly depth?: number
  readonly includeProps?: boolean
  readonly includeLayout?: boolean
}

function findSubtree(
  nodes: readonly JsonUiEditableNode[],
  targetPath: string
): JsonUiEditableNode | null {
  for (const node of nodes) {
    if (node.path === targetPath) return node
    const nested = findSubtree(node.children, targetPath)
    if (nested) return nested
  }
  return null
}

function countTreeNodes(nodes: readonly JsonUiEditableNode[]): number {
  let total = 0
  for (const node of nodes) {
    total += 1 + countTreeNodes(node.children)
  }
  return total
}

interface PruneAcc {
  readonly includeProps: boolean
  readonly visitedPaths: Set<string>
  readonly inheritedRefs: Set<string>
}

function pruneNode(
  node: JsonUiEditableNode,
  remainingDepth: number,
  acc: PruneAcc
): PrunedEditableNode {
  acc.visitedPaths.add(node.path)
  if (node.extendsRef) acc.inheritedRefs.add(node.extendsRef)
  const hasChildren = node.children.length > 0
  const expand = remainingDepth > 0 && hasChildren
  const hasProps = acc.includeProps && Object.keys(node.props).length > 0
  return {
    path: node.path,
    key: node.key,
    name: node.name,
    type: node.type,
    visible: node.visible,
    ...(node.extendsRef ? { extendsRef: node.extendsRef } : {}),
    childCount: node.children.length,
    ...(hasChildren && !expand ? { hasMoreChildren: true } : {}),
    ...(hasProps ? { props: node.props } : {}),
    ...(expand ? { children: node.children.map((c) => pruneNode(c, remainingDepth - 1, acc)) } : {})
  }
}

function pickLayoutNodes(
  scene: JsonUiSceneView,
  visitedPaths: ReadonlySet<string>,
  inheritedRefs: Set<string>
) {
  return scene.nodes
    .filter((n) => visitedPaths.has(n.path))
    .map((n) => {
      if (n.inheritedFrom) inheritedRefs.add(n.inheritedFrom)
      return {
        path: n.path,
        parentPath: n.parentPath,
        name: n.name,
        type: n.type,
        rect: n.rect,
        layer: n.layer,
        anchorFrom: n.anchorFrom,
        anchorTo: n.anchorTo,
        offset: n.offset,
        visible: n.visible,
        ...(n.inheritedFrom ? { inheritedFrom: n.inheritedFrom } : {}),
        ...(n.texture ? { texture: n.texture } : {}),
        ...(n.text ? { text: n.text } : {})
      }
    })
}

/** 裁剪掉 rgba 像素数组并按 depth 分层折叠子树，仅返回当前切片内节点坐标与可复用控件 ref。 */
export function summarizeScene(scene: JsonUiSceneView, opts: SummarizeSceneOptions = {}) {
  const prefix = opts.nodePath?.trim()
  const depth = Math.max(0, Math.min(8, Math.trunc(opts.depth ?? 2)))
  const rawRoots = prefix
    ? (() => {
        const hit = findSubtree(scene.tree, prefix)
        return hit ? [hit] : []
      })()
    : scene.tree
  const acc: PruneAcc = {
    includeProps: Boolean(opts.includeProps),
    visitedPaths: new Set<string>(),
    inheritedRefs: new Set<string>()
  }
  const tree = rawRoots.map((root) => pruneNode(root, depth, acc))
  const layoutNodes = opts.includeLayout
    ? pickLayoutNodes(scene, acc.visitedPaths, acc.inheritedRefs)
    : undefined
  const labels = prefix
    ? scene.labels.filter((l) => l.nodePath === prefix || l.nodePath.startsWith(`${prefix}/`))
    : scene.labels
  return {
    tabId: scene.tabId,
    namespace: scene.namespace,
    ref: scene.ref,
    refs: scene.refs,
    scenarios: scene.scenarios,
    viewport: { width: scene.width, height: scene.height, scale: scene.scale },
    selectedPath: scene.selectedPath,
    dirty: scene.dirty,
    externalChanged: scene.externalChanged,
    canUndo: scene.canUndo,
    canRedo: scene.canRedo,
    undoCount: scene.undoCount,
    hasDraft: scene.hasDraft ?? false,
    draftLabel: scene.draftLabel ?? null,
    target: scene.target ?? 'live',
    renderMs: scene.renderMs,
    nodeCount: scene.nodes.length,
    totalTreeNodes: countTreeNodes(scene.tree),
    inspectedDepth: depth,
    reusableControls: {
      currentFileRefs: scene.refs,
      inheritedRefs: [...acc.inheritedRefs]
    },
    tree,
    ...(layoutNodes !== undefined ? { nodes: layoutNodes } : {}),
    labels,
    diagnostics: scene.diagnostics
  }
}

export const studioUiSessions = defineTool({
  name: 'studio_ui_sessions',
  group: 'studio_ui',
  risk: 'read',
  title: '列出编辑器 UI 会话',
  description:
    '列出当前工作台已打开的编辑器窗口与 JSON UI 标签会话（含 tabId、所属项目、文件路径、未保存脏状态与撤销深度），用于定位要检查或编辑的 UI 会话。',
  input: {},
  run: async (_args, { call }) => {
    const res = await call('studio-editor:list-sessions', null)
    if (!isOk(res)) return res
    const sessions = res.value.sessions.filter((s) => s.kind === 'jsonui')
    const sessionIds = new Set(sessions.map((s) => s.tabId))
    const windows = res.value.windows.map((w) => ({
      ...w,
      activeTabId: w.activeTabId && sessionIds.has(w.activeTabId) ? w.activeTabId : null,
      tabIds: w.tabIds.filter((id) => sessionIds.has(id))
    }))
    return ok({ windows, sessions })
  }
})

export const studioUiOpen = defineTool({
  name: 'studio_ui_open',
  group: 'studio_ui',
  risk: 'local',
  title: '在编辑器打开 UI 文件',
  description:
    '在工作台多窗口编辑器中打开指定项目（可附带具体 JSON UI 文件路径），创建或复用内存编辑会话并聚焦窗口，返回 windowId 与 tabId。',
  input: {
    projectId: z.string().trim().min(1).max(128).describe('本地项目 ID（projects_list 返回）'),
    filePath: z
      .string()
      .trim()
      .min(1)
      .max(1024)
      .optional()
      .describe('可选，要打开的 JSON UI 绝对文件路径（必须在项目目录内）')
  },
  run: async (args, { call }) =>
    call('studio-editor:open-project', {
      projectId: args.projectId,
      ...(args.filePath ? { filePath: args.filePath } : {})
    })
})

export const studioUiInspect = defineTool({
  name: 'studio_ui_inspect',
  group: 'studio_ui',
  risk: 'read',
  title: '分层检查 UI 节点树与诊断',
  description:
    '按层级读取指定 JSON UI 内存会话的可编辑节点树、可复用控件清单（reusableControls）、诊断与当前切片布局坐标，不返回像素缓冲。默认 depth=2、includeProps=false 防止一次倾倒整棵大树；遇到 hasMoreChildren=true 的容器节点时，请传 nodePath 逐层下钻，需要查看具体属性时再传 includeProps=true。',
  input: {
    tabId: tabIdSchema,
    target: z
      .enum(['live', 'draft'])
      .optional()
      .describe('可选，读取目标：live（当前画布，默认）或 draft（Agent 草稿提案）'),
    nodePath: z
      .string()
      .trim()
      .max(1024)
      .optional()
      .describe('可选，仅检查该节点路径及其子树（如 /content/root_panel/bg/main），用于逐层下钻'),
    depth: z
      .number()
      .int()
      .min(0)
      .max(8)
      .default(2)
      .describe('最大展开层级（0=仅当前节点，默认 2 层），避免一次展开全树'),
    includeProps: z
      .boolean()
      .default(false)
      .describe('是否附带节点原始 props（默认 false，下钻具体目标节点时再设为 true）'),
    includeLayout: z
      .boolean()
      .default(true)
      .describe('是否附带本次返回树切片内节点的渲染布局坐标（nodes，仅包含本次返回路径）'),
    ...renderQueryInput
  },
  async run(args, { call }) {
    const res = await call('studio-editor:jsonui-render', {
      tabId: args.tabId,
      skipRaster: true,
      ...pickRenderQuery(args)
    })
    return isOk(res)
      ? ok(
          summarizeScene(res.value, {
            nodePath: args.nodePath,
            depth: args.depth,
            includeProps: args.includeProps,
            includeLayout: args.includeLayout
          })
        )
      : res
  }
})

export const studioUiScreenshot = defineTool({
  name: 'studio_ui_screenshot',
  group: 'studio_ui',
  risk: 'read',
  title: '截取 UI 预览画面',
  description:
    '离线渲染指定 JSON UI 内存会话并返回 PNG 图片块（image/png）及视口、文字列表与诊断元数据。传 target="draft" 可验收尚未应用到画布的草稿提案。',
  input: {
    tabId: tabIdSchema,
    target: z
      .enum(['live', 'draft'])
      .optional()
      .describe('可选，截图目标：live（当前画布，默认）或 draft（Agent 草稿提案）'),
    ...renderQueryInput
  },
  async run(args, { call }) {
    const res = await call('studio-editor:jsonui-screenshot', {
      tabId: args.tabId,
      ...pickRenderQuery(args)
    })
    if (!isOk(res)) return res
    const { base64, mimeType, ...meta } = res.value
    const content: ToolContent[] = [
      { type: 'text', text: JSON.stringify(meta, null, 2) },
      { type: 'image', data: base64, mimeType }
    ]
    return ok(richResult(content))
  }
})
