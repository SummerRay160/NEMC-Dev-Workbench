/** 编辑器 Agent 适配器与草稿差异模型导出出口。 */
export {
  buildDraftComparisonFromPreview,
  collectEditablePropsMap,
  computePropsSnapshotDiff,
  type EditorAgentCanvasSnapshot,
  type EditorAgentDiffEntry,
  type EditorAgentDraftComparison
} from './draft-comparison'
export {
  AGENT_FILE_DRAG_MIME,
  AGENT_NODE_DRAG_MIME,
  createWindowAgentAdapter,
  createWorkspaceAgentAdapter,
  parseAgentDropAttachment,
  resolveAgentDragKind,
  type AgentDragFilePayload,
  type AgentDragNodePayload,
  type EditorAgentAdapter,
  type EditorAgentAttachment,
  type EditorAgentMentionItem
} from './editor-agent-adapter'
