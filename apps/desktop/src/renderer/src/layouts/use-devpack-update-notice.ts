import { watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { useNotification } from 'naive-ui'
import type { DevPackDownloadProgress, DevPacksOverview } from '../../../shared/dto/devpacks'
import { useRequest } from '../composables/use-request'
import { isDownloadStageActive, useDevPacksStore } from '../stores/devpacks.store'
import { useUpdaterStore } from '../stores/updater.store'
import { showActionNotice } from './notice-actions'

/** 返回当前待提示下载的官方推荐正式版；本机已完整安装或正在下载时返回 null。 */
export function pendingOfficialUpdate(
  overview: DevPacksOverview | null,
  activeDownload: DevPackDownloadProgress | null
): string | null {
  if (!overview || !overview.supported) return null
  const latest = overview.officialLatest
  if (!latest) return null
  if (overview.versions.some((v) => v.version === latest && v.status === 'ok')) return null
  const dl = activeDownload ?? overview.activeDownload
  if (dl && isDownloadStageActive(dl.stage)) return null
  return latest
}

function resolveLaunchPath(
  overview: DevPacksOverview | null,
  progress: DevPackDownloadProgress
): string {
  const norm = progress.targetDir.toLowerCase()
  const matched = overview?.versions.find((v) => v.path.toLowerCase() === norm)
  return matched?.path ?? progress.targetDir
}

interface DoneNoticeDeps {
  readonly store: ReturnType<typeof useDevPacksStore>
  readonly notification: ReturnType<typeof useNotification>
  readonly router: ReturnType<typeof useRouter>
  readonly t: ReturnType<typeof useI18n>['t']
  readonly run: ReturnType<typeof useRequest>['run']
  readonly onDevPacksPage: () => boolean
}

function announceDownloaded(deps: DoneNoticeDeps, progress: DevPackDownloadProgress): void {
  if (deps.store.updatePromptOpen || deps.onDevPacksPage()) return
  const launchPath = resolveLaunchPath(deps.store.overview, progress)
  showActionNotice(deps.notification, {
    title: deps.t('devpacks.updateNotice.downloadedTitle', { version: progress.version }),
    content: deps.t('devpacks.updateNotice.downloadedBody', {
      filesTotal: progress.filesTotal,
      reusedFiles: progress.reusedFiles,
      downloadedFiles: progress.downloadedFiles
    }),
    actions: [
      [
        deps.t('devpacks.updateNotice.goToDevpacks'),
        () => void deps.router.push({ name: 'devpacks' }),
        false
      ],
      [
        deps.t('devpacks.updateNotice.launchNow'),
        () =>
          void deps.run(
            () => deps.store.launchVersion(launchPath),
            deps.t('devpacks.messages.launched', { version: progress.version })
          ),
        true
      ]
    ]
  })
}

/**
 * 全局的开发包更新提示：检测到新的官方推荐正式版时在主界面弹出更新窗口
 * （已跳过的版本在自动检查时不重复弹出，且不与应用更新日志弹窗叠层）；
 * 后台下载完成后，若弹窗已关闭且用户不在开发包页，则在右下角通知。
 */
export function useDevPackUpdateNotice(): void {
  const store = useDevPacksStore()
  const updater = useUpdaterStore()
  const notification = useNotification()
  const route = useRoute()
  const router = useRouter()
  const { t } = useI18n()
  const { run } = useRequest()
  let autoPrompted: string | null = null
  let deferred: { version: string; manual: boolean } | null = null

  const onDevPacksPage = (): boolean => route.name === 'devpacks'
  const doneDeps: DoneNoticeDeps = { store, notification, router, t, run, onDevPacksPage }

  function tryOpenPrompt(version: string, manual: boolean): void {
    if (onDevPacksPage()) return
    if (!manual && (store.skippedVersion === version || autoPrompted === version)) return
    if (updater.changelogOpen) {
      deferred = { version, manual }
      return
    }
    deferred = null
    if (!manual) autoPrompted = version
    store.openUpdatePrompt()
  }

  watch(
    () => store.overview,
    () => {
      const target = pendingOfficialUpdate(store.overview, store.activeDownload)
      if (!target) {
        deferred = null
        return
      }
      tryOpenPrompt(target, store.manualCheck)
    },
    { immediate: true }
  )

  watch(
    () => updater.changelogOpen,
    (open) => {
      if (open || !deferred) return
      const pending = deferred
      deferred = null
      const current = pendingOfficialUpdate(store.overview, store.activeDownload)
      if (current === pending.version) tryOpenPrompt(pending.version, pending.manual)
    }
  )

  watch(
    () => store.activeDownload,
    (next, previous) => {
      if (next?.stage === 'done' && previous && isDownloadStageActive(previous.stage)) {
        announceDownloaded(doneDeps, next)
      }
    }
  )
}
