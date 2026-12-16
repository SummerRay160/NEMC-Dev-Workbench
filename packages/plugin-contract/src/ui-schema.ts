/** Declarative UI v1 有限节点联合类型定义（禁止任意 HTML 或脚本字段）。 */
import type { PluginProjectAssetCategory } from './dto'

export const DECLARATIVE_NODE_TYPES = [
  'column',
  'row',
  'card',
  'alert',
  'stat',
  'infoRows',
  'progress',
  'table',
  'form',
  'button',
  'logTail',
  'mediaPreview',
  'tabs',
  'divider',
  'badge',
  'empty',
  'projectPicker',
  'projectCard',
  'assetGrid'
] as const

export type DeclarativeNodeType = (typeof DECLARATIVE_NODE_TYPES)[number]

export type DeclarativeGap = 'sm' | 'md' | 'lg'
export type DeclarativeTone = 'default' | 'info' | 'success' | 'warning' | 'error'
export type DeclarativeScalar = string | number | boolean | null

export interface DeclarativeColumnNode {
  readonly type: 'column'
  readonly id?: string
  readonly gap?: DeclarativeGap
  readonly children: readonly DeclarativeNode[]
}

export interface DeclarativeRowNode {
  readonly type: 'row'
  readonly id?: string
  readonly gap?: DeclarativeGap
  readonly align?: 'start' | 'center' | 'end' | 'stretch'
  readonly wrap?: boolean
  readonly children: readonly DeclarativeNode[]
}

export interface DeclarativeCardNode {
  readonly type: 'card'
  readonly id?: string
  readonly title?: string
  readonly subtitle?: string
  readonly children: readonly DeclarativeNode[]
}

export interface DeclarativeAlertNode {
  readonly type: 'alert'
  readonly id?: string
  readonly variant: 'info' | 'success' | 'warning' | 'error'
  readonly title?: string
  readonly message: string
}

export interface DeclarativeStatNode {
  readonly type: 'stat'
  readonly id?: string
  readonly label: string
  readonly value: string | number
  readonly hint?: string
  readonly tone?: 'default' | 'success' | 'warning' | 'error'
}

export interface DeclarativeInfoRowItem {
  readonly label: string
  readonly value: string
  readonly mono?: boolean
}

export interface DeclarativeInfoRowsNode {
  readonly type: 'infoRows'
  readonly id?: string
  readonly items: readonly DeclarativeInfoRowItem[]
}

export interface DeclarativeProgressNode {
  readonly type: 'progress'
  readonly id?: string
  readonly label?: string
  readonly percent: number
  readonly status?: 'default' | 'success' | 'warning' | 'error'
  readonly detail?: string
}

export interface DeclarativeTableColumn {
  readonly key: string
  readonly title: string
  readonly width?: number
}

export interface DeclarativeTableNode {
  readonly type: 'table'
  readonly id?: string
  readonly columns: readonly DeclarativeTableColumn[]
  readonly rows: readonly Readonly<Record<string, DeclarativeScalar>>[]
}

export interface DeclarativeFormOption {
  readonly label: string
  readonly value: string | number
}

export interface DeclarativeFormField {
  readonly name: string
  readonly label: string
  readonly kind: 'text' | 'number' | 'select' | 'switch'
  readonly required?: boolean
  readonly placeholder?: string
  readonly min?: number
  readonly max?: number
  readonly defaultValue?: string | number | boolean
  readonly options?: readonly DeclarativeFormOption[]
}

export interface DeclarativeFormNode {
  readonly type: 'form'
  readonly id?: string
  readonly action: string
  readonly submitLabel?: string
  readonly fields: readonly DeclarativeFormField[]
}

export interface DeclarativeButtonNode {
  readonly type: 'button'
  readonly id?: string
  readonly label: string
  readonly action: string
  readonly variant?: 'primary' | 'default' | 'warning' | 'danger'
  readonly disabled?: boolean
  readonly payload?: Readonly<Record<string, DeclarativeScalar>>
}

export interface DeclarativeLogTailNode {
  readonly type: 'logTail'
  readonly id?: string
  readonly title?: string
  readonly lines: readonly string[]
  readonly maxLines?: number
}

export interface DeclarativeMediaPreviewNode {
  readonly type: 'mediaPreview'
  readonly id?: string
  readonly title?: string
  readonly mediaType: 'video' | 'image'
  readonly artifactUrl: string
  readonly aspectRatio?: string
}

export interface DeclarativeTabItem {
  readonly key: string
  readonly label: string
  readonly children: readonly DeclarativeNode[]
}

export interface DeclarativeTabsNode {
  readonly type: 'tabs'
  readonly id?: string
  readonly defaultTab?: string
  readonly items: readonly DeclarativeTabItem[]
}

export interface DeclarativeDividerNode {
  readonly type: 'divider'
  readonly id?: string
  readonly label?: string
}

export interface DeclarativeBadgeNode {
  readonly type: 'badge'
  readonly id?: string
  readonly label: string
  readonly tone?: DeclarativeTone
}

export interface DeclarativeEmptyNode {
  readonly type: 'empty'
  readonly id?: string
  readonly title: string
  readonly description?: string
}

export interface DeclarativeProjectPickerNode {
  readonly type: 'projectPicker'
  readonly id?: string
  readonly label?: string
  readonly action: string
  readonly selectedProjectId?: string | null
  readonly placeholder?: string
  readonly filterKinds?: readonly string[]
  readonly allowClear?: boolean
}

export interface DeclarativeProjectCardNode {
  readonly type: 'projectCard'
  readonly id?: string
  readonly projectId: string
  readonly title?: string
  readonly subtitle?: string
  readonly showPacks?: boolean
  readonly showPath?: boolean
  readonly action?: string
  readonly actionLabel?: string
}

export interface DeclarativeAssetGridNode {
  readonly type: 'assetGrid'
  readonly id?: string
  readonly projectId: string
  readonly categories?: readonly PluginProjectAssetCategory[]
  readonly selectedPath?: string | null
  readonly action?: string
  readonly columns?: number
  readonly showFilter?: boolean
  readonly showPreview?: boolean
  readonly maxItems?: number
}

export type DeclarativeNode =
  | DeclarativeColumnNode
  | DeclarativeRowNode
  | DeclarativeCardNode
  | DeclarativeAlertNode
  | DeclarativeStatNode
  | DeclarativeInfoRowsNode
  | DeclarativeProgressNode
  | DeclarativeTableNode
  | DeclarativeFormNode
  | DeclarativeButtonNode
  | DeclarativeLogTailNode
  | DeclarativeMediaPreviewNode
  | DeclarativeTabsNode
  | DeclarativeDividerNode
  | DeclarativeBadgeNode
  | DeclarativeEmptyNode
  | DeclarativeProjectPickerNode
  | DeclarativeProjectCardNode
  | DeclarativeAssetGridNode
