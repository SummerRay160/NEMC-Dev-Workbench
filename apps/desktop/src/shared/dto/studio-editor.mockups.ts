/** 编辑器平台 HTML 视觉设计稿（Mockup）跨进程 DTO。 */

type EditorDesignMockupWarningCode =
  | 'blocked_external_url'
  | 'missing_pack_asset'
  | 'missing_control_ref'
  | 'sanitized_tag'
  | 'quota_exceeded'

export interface EditorDesignMockupWarning {
  readonly code: EditorDesignMockupWarningCode
  readonly detail: string
}

export interface EditorDesignMockupControlRef {
  readonly ref: string
  readonly width: number
  readonly height: number
  readonly naturalWidth?: number
  readonly naturalHeight?: number
  readonly ok: boolean
}

export interface EditorDesignMockupSummary {
  readonly id: string
  readonly tabId: string
  readonly variantId: string
  readonly title: string
  readonly width: number
  readonly height: number
  readonly notes: string
  readonly controlCount: number
  readonly packAssetCount: number
  readonly warningCount: number
  readonly createdAt: number
  readonly updatedAt: number
}

export interface EditorDesignMockup extends EditorDesignMockupSummary {
  readonly compiledHtml: string
  readonly previewPngBase64?: string
  readonly controls: readonly EditorDesignMockupControlRef[]
  readonly packAssets: readonly string[]
  readonly warnings: readonly EditorDesignMockupWarning[]
}

export interface EditorMockupChangedEvent {
  readonly tabId: string
  readonly mockups: readonly EditorDesignMockupSummary[]
  readonly latestId: string | null
}
