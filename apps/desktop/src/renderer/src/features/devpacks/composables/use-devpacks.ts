import { computed, ref, type Ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useMessage } from 'naive-ui'
import type { Result } from '@workbench/shared'
import type {
  DevPackDownloadProgress,
  DevPacksOverview,
  DevPackTrack,
  DevPackVersion
} from '../../../../../shared/dto/devpacks'
import { formatBytes } from '../../../components/base/format-bytes'
import { useConfirm, type Confirm } from '../../../composables/use-confirm'
import { useRequest } from '../../../composables/use-request'
import { useDevPacksStore } from '../../../stores/devpacks.store'
import { devpacksApi } from '../devpacks-api'

interface ActionDeps {
  store: ReturnType<typeof useDevPacksStore>
  call: ReturnType<typeof useRequest>['run']
  confirm: Confirm
  message: ReturnType<typeof useMessage>
  t: ReturnType<typeof useI18n>['t']
  loading: Ref<boolean>
  launching: Ref<string | null>
  cancellingDownload: Ref<boolean>
  cleaning: Ref<boolean>
}

function createDirectoryActions(
  deps: ActionDeps,
  apply: (fn: () => Promise<Result<DevPacksOverview>>, success?: string) => Promise<void>
) {
  const { store, call, t } = deps
  return {
    rescan: () => apply(store.refresh),
    chooseDownloadDir: () =>
      apply(() => store.chooseDownloadDir(), t('devpacks.messages.downloadDirChanged')),
    resetDownloadDir: () =>
      apply(() => store.resetDownloadDir(), t('devpacks.messages.downloadDirReset')),
    openDownloadDir: () => void call(() => store.openDownloadDir()),
    addDir: () => apply(devpacksApi.addDir),
    removeDir: (path: string) =>
      apply(() => devpacksApi.removeDir(path), t('devpacks.messages.dirRemoved')),
    setDefault: ({ version, path }: DevPackVersion) =>
      apply(
        () => devpacksApi.setDefault({ version, path }),
        t('devpacks.messages.defaultSet', { version })
      ),
    resetDefault: () =>
      apply(() => devpacksApi.setDefault(null), t('devpacks.messages.defaultReset')),
    openFolder: ({ path }: DevPackVersion) => void call(() => devpacksApi.openFolder(path)),
    openStudio: () => void call(devpacksApi.openStudio, t('devpacks.messages.studioOpened')),
    saveLaunchArgs: (args: string) =>
      apply(() => devpacksApi.setLaunchArgs(args), t('devpacks.messages.argsSaved'))
  }
}

function createTransferActions(deps: ActionDeps) {
  const { store, call, t, cancellingDownload } = deps
  const download = (version: string, track: DevPackTrack) =>
    call(() => store.startDownload(version, track))

  return {
    checkUpdates: () => call(() => store.checkUpdates(), t('devpacks.messages.updatesChecked')),
    download: (version: string, track: DevPackTrack) => void download(version, track),
    retryDownload: (progress: DevPackDownloadProgress) =>
      void download(progress.version, progress.track),
    dismissDownload: () => store.dismissDownload(),
    refreshCleanupPreview: () => call(() => store.refreshCleanupPreview()),
    async cancelDownload(): Promise<void> {
      cancellingDownload.value = true
      try {
        await call(() => store.cancelDownload())
      } finally {
        cancellingDownload.value = false
      }
    }
  }
}

function createLifecycleActions(
  deps: ActionDeps,
  apply: (fn: () => Promise<Result<DevPacksOverview>>, success?: string) => Promise<void>
) {
  const { store, call, confirm, message, t, launching, cleaning } = deps
  return {
    async runCleanup(): Promise<boolean> {
      cleaning.value = true
      try {
        const result = await call(() => store.runCleanup())
        if (!result) return false
        if (result.deleted.length > 0) {
          message.success(
            t('devpacks.messages.cleanupDone', {
              count: result.deleted.length,
              size: formatBytes(result.freedBytes)
            })
          )
        } else {
          message.info(t('devpacks.messages.cleanupEmpty'))
        }
        return true
      } finally {
        cleaning.value = false
      }
    },
    async deleteVersion(version: DevPackVersion): Promise<void> {
      const content = version.isDefault
        ? t('devpacks.deleteConfirm.contentDefault', { version: version.version })
        : t('devpacks.deleteConfirm.content', { version: version.version })
      const ok = await confirm({
        title: t('devpacks.deleteConfirm.title'),
        content,
        positiveText: t('devpacks.actions.confirmDelete'),
        tone: 'warning'
      })
      if (!ok) return
      await apply(
        () => store.deleteVersion(version.path),
        t('devpacks.messages.versionDeleted', { version: version.version })
      )
    },
    async launch({ path, version }: DevPackVersion): Promise<void> {
      launching.value = path
      try {
        await call(() => devpacksApi.launch(path), t('devpacks.messages.launched', { version }))
      } finally {
        launching.value = null
      }
    }
  }
}

/** 开发包概览与目录、默认版本、下载与清理操作；状态驻留于 devpacks store。 */
export function useDevPacks() {
  const store = useDevPacksStore()
  const { run: call } = useRequest()
  const confirm = useConfirm()
  const message = useMessage()
  const { t } = useI18n()
  const loading = ref(false)
  const launching = ref<string | null>(null)
  const cancellingDownload = ref(false)
  const cleaning = ref(false)

  async function apply(fn: () => Promise<Result<DevPacksOverview>>, success?: string) {
    loading.value = true
    try {
      const next = await call(fn, success)
      if (next) store.set(next)
    } finally {
      loading.value = false
    }
  }

  const deps: ActionDeps = {
    store,
    call,
    confirm,
    message,
    t,
    loading,
    launching,
    cancellingDownload,
    cleaning
  }

  return {
    overview: computed(() => store.overview),
    activeDownload: computed(() => store.activeDownload),
    isDownloading: computed(() => store.isDownloading),
    checkingUpdates: computed(() => store.checkingUpdates),
    cleanupPreview: computed(() => store.cleanupPreview),
    loading,
    cancellingDownload,
    cleaning,
    launching,
    sizeOf: (path: string): number | null => store.sizes[path] ?? null,
    ...createDirectoryActions(deps, apply),
    ...createTransferActions(deps),
    ...createLifecycleActions(deps, apply)
  }
}
