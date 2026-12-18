/** 手机版组件上架管理的视图模型；平台 HTML 已在主进程转成纯文本，图片地址已过滤。 */
import type {
  BillCreated,
  ItemPrice,
  ConflictNotify,
  ListingAccount,
  ListingDetail,
  ListingDiscount,
  ListingFilterStatus,
  ListingPriceRank,
  ListingPriceType,
  ListingQuery,
  ListingReviewInput,
  ListingRow,
  ListingSort,
  ListingSortKey,
  ListingStatus,
  LobbyConfig,
  LobbyEnv,
  MaintainItem,
  OnlineInput,
  OnlineOutcome,
  OpPlatform,
  Page,
  PerfServiceAction,
  PerfServiceInput,
  PlayPlanJoin,
  PriceChange,
  QueueCheck,
  SortKeyChange
} from '@workbench/nemc-api'

export type {
  BillCreated,
  ConflictNotify,
  ListingAccount,
  ListingDiscount,
  ListingFilterStatus,
  ListingPriceRank,
  ListingPriceType,
  ListingQuery,
  ListingReviewInput,
  ListingSort,
  ListingSortKey,
  ListingStatus,
  LobbyConfig,
  LobbyEnv,
  MaintainItem,
  OnlineInput,
  OnlineOutcome,
  OpPlatform,
  Page,
  PerfServiceAction,
  PerfServiceInput,
  PlayPlanJoin,
  PriceChange,
  QueueCheck,
  SortKeyChange
}

export type ListingRowView = Omit<ListingRow, 'platformOfflineReasonHtml'> & {
  /** 下架反馈（纯文本）。 */
  readonly platformOfflineReason: string
}

/** 运营配置中的文案；{{queue_length}}、{{queue_position}} 由界面替换。 */
export interface ListingTexts {
  readonly queueTooLong: string
  readonly queueCancel: string
  readonly perfServiceMonthly: number
}

export interface ListingContextView {
  readonly demo: boolean
  readonly account: ListingAccount
  /** 资源类别名称（mc_consts），键为 pri_type。 */
  readonly typeNames: Readonly<Record<number, string>>
  /** 机审队列提示；不显示时为空。 */
  readonly queueNotice: string
  readonly priceRankSwitch: boolean
  readonly texts: ListingTexts
}

/** 审核意见的确认按钮去向：定价说明、打包指南或修改建议（components.md §4.3.10）。 */
export type FeedbackGuide = 'pricing' | 'pack' | 'suggest'

export interface FeedbackView {
  readonly text: string
  readonly guide: FeedbackGuide
  /** 打包指南地址（运营配置）。 */
  readonly packGuideUrl: string
}

export interface PriceAdjustView {
  readonly price: ItemPrice
  /** 档位版：new_price_rank_switch 或账号 use_price_rank。 */
  readonly rankMode: boolean
  readonly ranks: readonly ListingPriceRank[]
  /** 有渠道价时左右两栏分别调整。 */
  readonly channel: boolean
  readonly tip: string
}

export interface PlayPlanCandidate {
  readonly id: string
  readonly name: string
  readonly type: number
}

export interface AgreementView {
  readonly text: string
  readonly updatedAt: number | null
}

export interface UploadedAttachment {
  readonly name: string
  readonly url: string
  readonly previewUrl: string
}

/** 详情页：名称表已解析，同时提供清洗后的富文本 HTML 与纯文本摘要，图片只保留允许显示的地址。 */
export type ListingDetailView = Omit<
  ListingDetail,
  'infoHtml' | 'proofImageUrl' | 'images' | 'bannerUrl' | 'videos'
> & {
  readonly info: string
  readonly infoHtml: string
  readonly proofImageUrl: string
  readonly images: readonly { readonly title: string; readonly url: string }[]
  readonly bannerUrl: string
  readonly videos: readonly { readonly url: string; readonly coverUrl: string }[]
  readonly names: {
    readonly type: string
    readonly subType: string
    readonly secondType: string
    readonly labels: readonly string[]
    readonly rarity: string
    readonly lobbyTags: readonly string[]
    readonly bodyType: string
  }
  /** 当前档位的序号（从 1 开始）与价格；没有档位时为 null。 */
  readonly rank: { readonly index: number; readonly price: number } | null
  readonly account: ListingAccount
  readonly priceRankSwitch: boolean
}

export type ListingPage = Page<ListingRowView>

/** 组件的图标、名称、类别与状态；取自组件详情，主进程按账号短时缓存。 */
export interface ItemBrief {
  readonly id: string
  readonly name: string
  /** 图标槽位的图片；没有或不可显示时为空。 */
  readonly iconUrl: string
  readonly typeName: string
  readonly status: ListingStatus
  readonly priceType: ListingPriceType
}

export interface ListingCountsRequest {
  readonly types: readonly number[]
  readonly statuses: readonly ListingFilterStatus[]
}

/** 不带筛选的组件总数，以及按单个类别、单个状态筛选时的数量；读取失败的项不出现。 */
export interface ListingCounts {
  readonly total: number
  readonly types: Readonly<Record<number, number>>
  readonly statuses: Readonly<Partial<Record<ListingFilterStatus, number>>>
}

/** 上架与资源管理外框的三级标签显示条件。 */
export interface ListingTabsView {
  /** 整合包标签：运营开关 collection_setting.resource_combine_pack_tab_show_switch 为 "1"。 */
  readonly combos: boolean
  /** 个性化皮肤标签：只对官方账号显示。 */
  readonly persona: boolean
}
