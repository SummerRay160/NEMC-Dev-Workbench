/** 编辑器 Agent 协同侧栏模块出口：异步按需导出面板组件与跨编辑域适配器契约。 */
import { defineAsyncComponent } from 'vue'
import type { EditorAgentAttachment } from './adapter'

export interface AgentChatPanelHandle {
  receiveAttachment(attachment: EditorAgentAttachment, draft?: string): void
}

export const AgentChatPanel = defineAsyncComponent(() => import('./AgentChatPanel.vue'))
export {
  createWindowAgentAdapter,
  createWorkspaceAgentAdapter,
  type EditorAgentAdapter,
  type EditorAgentAttachment,
  type EditorAgentCanvasSnapshot
} from './adapter'
