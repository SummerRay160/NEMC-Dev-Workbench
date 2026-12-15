import { onMounted, watch } from 'vue'
import { useRoute } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { useNotification } from 'naive-ui'
import { useRequest } from '../composables/use-request'
import { useUpdaterStore } from '../stores/updater.store'
import { showActionNotice } from './notice-actions'

/**
 * 全局的更新提示：检查到新版本时直接在主界面弹出更新日志窗口（已跳过的版本在自动检查时不重复弹出）；
 * 后台下载完成后，若更新日志窗口已关闭则在右下角通知重启安装。
 */
export function useUpdateNotice(): void {
  const store = useUpdaterStore()
  const notification = useNotification()
  const route = useRoute()
  const { t } = useI18n()
  const { run } = useRequest()
  let autoPrompted: string | null = null

  const onAbout = () => route.name === 'settings' && route.query['tab'] === 'about'

  function announceDownloaded(version: string): void {
    if (store.changelogOpen || onAbout()) return
    showActionNotice(notification, {
      title: t('settings.updates.notice.downloadedTitle', { version }),
      content: t('settings.updates.notice.downloadedBody'),
      actions: [
        [t('settings.updates.notice.later'), () => undefined, false],
        [t('settings.updates.restart'), () => void run(store.install), true]
      ]
    })
  }

  watch(
    () => store.status,
    (next, previous) => {
      if (next?.state === 'available' && previous?.state !== 'available') {
        if (store.manual) {
          store.openChangelog()
        } else if (store.skippedVersion !== next.version && autoPrompted !== next.version) {
          autoPrompted = next.version
          store.openChangelog()
        }
      }
      if (next?.state === 'downloaded' && previous?.state === 'downloading') {
        announceDownloaded(next.version)
      }
    }
  )
  onMounted(() => void store.load())
}
