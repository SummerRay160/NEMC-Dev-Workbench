/** MCP 工具目录：按分组排列，设置页与 tools/list 都按这个顺序。 */
import { incomeOrders, incomeSettlements } from './data/income.tools'
import { statsPerformance, statsRefunds } from './data/stats-detail.tools'
import { statsRank, statsWishlist } from './data/stats-extra.tools'
import { statsByItem, statsDaily, statsItem, statsMonthly, statsOverview } from './data/stats.tools'
import type { McpTool } from './define'
import { docsRead, docsSearch, docsSearchText } from './docs.tools'
import {
  platformDiscountJoin,
  platformFlashSaleApply,
  platformPromotionSubmit,
  platformReviewActivityJoin
} from './platform/platform-marketing-write.tools'
import {
  platformBatchGifts,
  platformDiscounts,
  platformFlashSale,
  platformPromotionApplications,
  platformPromotionOverview,
  platformPromotionReport,
  platformRefundFeedback,
  platformReviewActivities
} from './platform/platform-marketing.tools'
import {
  platformApplyReview,
  platformEditorSave,
  platformGuideSave,
  platformOnline,
  platformSelfTest,
  platformUploadProjectPackage,
  platformUrgent
} from './platform/platform-publish.tools'
import {
  platformComboDetail,
  platformCombos,
  platformEditorItem,
  platformLobbies,
  platformLobbyGoods,
  platformPersonaDetail,
  platformPersonas
} from './platform/platform-resources.tools'
import {
  platformMarkMessagesRead,
  platformReplyComment,
  platformReplyFeedback
} from './platform/platform-write.tools'
import {
  platformComments,
  platformDeveloper,
  platformItemDetail,
  platformItems,
  platformMessages,
  platformPlayerFeedback,
  platformReviewFeedback
} from './platform/platform.tools'
import {
  projectSetCover,
  projectSetRemote,
  projectUpdateInfo,
  projectUpdatePacks
} from './projects/project-edit.tools'
import {
  projectBind,
  projectCreate,
  projectDelete,
  projectGitCommit,
  projectGitInit,
  projectGitPush,
  projectRemove,
  projectUnbind
} from './projects/project-lifecycle.tools'
import {
  projectPackAdd,
  projectPackListsSync,
  projectPackRemove,
  projectRescanPacks,
  projectUuidPlan,
  projectUuidRegenerate,
  projectWorldCreate,
  projectWorldUpdate
} from './projects/project-packs.tools'
import {
  projectAddDependency,
  projectDetail,
  projectRemoveDependency,
  projectsList
} from './projects/projects.tools'
import { projectReview, projectReviewResult } from './projects/review.tools'
import {
  studioAnimCheckpoint,
  studioAnimDraftOps,
  studioAnimEditTimeline,
  studioAnimInspect,
  studioAnimOpen,
  studioAnimPoseIk,
  studioAnimRenderSheet,
  studioAnimRigConfig,
  studioAnimSessions,
  studioAnimSimulatePhysics,
  studioAnimValidateSave
} from './studio-anim'
import { studioUiDesignAssets, studioUiDesignPreview } from './studio-ui/studio-ui-design.tools'
import {
  studioUiBatch,
  studioUiCheckpoint,
  studioUiMutate,
  studioUiSave,
  studioUiUndo
} from './studio-ui/studio-ui-edit.tools'
import {
  studioUiInspect,
  studioUiOpen,
  studioUiScreenshot,
  studioUiSessions
} from './studio-ui/studio-ui.tools'
import {
  testingExecute,
  testingJsonUi,
  testingLogs,
  testingPerfResult,
  testingPerfStart
} from './testing/debug.tools'
import {
  mcdkCli,
  testingMcdkCall,
  testingMcdkInput,
  testingScreenshot,
  testingWaitLog
} from './testing/mcdk.tools'
import {
  mcdkOptions,
  mcdkOptionsUpdate,
  testingCopy,
  testingDebugConfig,
  testingLogHistory,
  testingSave,
  testingWriteBack
} from './testing/saves-extra.tools'
import {
  testingDelete,
  testingLaunch,
  testingReload,
  testingRestore,
  testingSaves,
  testingSnapshot,
  testingStop
} from './testing/saves.tools'
import { storageOverview, workbenchStatus } from './workbench.tools'

export const MCP_TOOLS: readonly McpTool[] = [
  workbenchStatus,
  storageOverview,
  projectsList,
  projectDetail,
  projectCreate,
  projectUpdateInfo,
  projectUpdatePacks,
  projectPackAdd,
  projectPackRemove,
  projectRescanPacks,
  projectPackListsSync,
  projectWorldCreate,
  projectWorldUpdate,
  projectUuidPlan,
  projectUuidRegenerate,
  projectAddDependency,
  projectRemoveDependency,
  projectSetCover,
  projectBind,
  projectUnbind,
  projectGitInit,
  projectSetRemote,
  projectGitCommit,
  projectGitPush,
  projectReview,
  projectReviewResult,
  projectRemove,
  projectDelete,
  studioUiSessions,
  studioUiOpen,
  studioUiInspect,
  studioUiScreenshot,
  studioUiDesignAssets,
  studioUiDesignPreview,
  studioUiMutate,
  studioUiBatch,
  studioUiCheckpoint,
  studioUiUndo,
  studioUiSave,
  studioAnimSessions,
  studioAnimOpen,
  studioAnimInspect,
  studioAnimRenderSheet,
  studioAnimPoseIk,
  studioAnimSimulatePhysics,
  studioAnimEditTimeline,
  studioAnimRigConfig,
  studioAnimDraftOps,
  studioAnimCheckpoint,
  studioAnimValidateSave,
  testingSaves,
  testingSave,
  testingLaunch,
  testingStop,
  testingReload,
  testingLogs,
  testingWaitLog,
  testingLogHistory,
  testingExecute,
  testingJsonUi,
  testingScreenshot,
  testingMcdkInput,
  testingMcdkCall,
  testingPerfStart,
  testingPerfResult,
  testingSnapshot,
  testingRestore,
  testingCopy,
  testingWriteBack,
  testingDebugConfig,
  testingDelete,
  mcdkOptions,
  mcdkOptionsUpdate,
  mcdkCli,
  platformItems,
  platformItemDetail,
  platformEditorItem,
  platformReviewFeedback,
  platformPlayerFeedback,
  platformRefundFeedback,
  platformComments,
  platformMessages,
  platformDeveloper,
  platformCombos,
  platformComboDetail,
  platformLobbies,
  platformLobbyGoods,
  platformPersonas,
  platformPersonaDetail,
  platformPromotionOverview,
  platformPromotionApplications,
  platformPromotionReport,
  platformFlashSale,
  platformDiscounts,
  platformReviewActivities,
  platformBatchGifts,
  platformReplyFeedback,
  platformReplyComment,
  platformMarkMessagesRead,
  platformUploadProjectPackage,
  platformEditorSave,
  platformGuideSave,
  platformSelfTest,
  platformApplyReview,
  platformOnline,
  platformUrgent,
  platformPromotionSubmit,
  platformFlashSaleApply,
  platformDiscountJoin,
  platformReviewActivityJoin,
  statsOverview,
  statsDaily,
  statsByItem,
  statsMonthly,
  statsItem,
  statsRefunds,
  statsPerformance,
  statsRank,
  statsWishlist,
  incomeSettlements,
  incomeOrders,
  docsSearch,
  docsSearchText,
  docsRead
]

export {
  defineTool,
  descriptorOf,
  describeIssues,
  renderOutput,
  type McpTool,
  type ToolContext
} from './define'
