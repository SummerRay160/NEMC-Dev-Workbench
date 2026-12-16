/** 编辑器域视图注册表：按 StudioEditorKind 分发对应的编辑器主组件。 */
import type { Component } from 'vue'
import type { StudioEditorKind } from '../../../../../shared/dto/studio-editor'
import { JsonUiEditorView } from './jsonui'
import { ModelAnimEditorView } from './model-anim'

const EDITOR_REGISTRY: Readonly<Partial<Record<StudioEditorKind, Component>>> = {
  jsonui: JsonUiEditorView,
  model_anim: ModelAnimEditorView
}

export function resolveEditorComponent(kind: StudioEditorKind): Component {
  return EDITOR_REGISTRY[kind] ?? JsonUiEditorView
}
