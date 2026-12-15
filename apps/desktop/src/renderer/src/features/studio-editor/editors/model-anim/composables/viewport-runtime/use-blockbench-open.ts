/** 外部 Blockbench 打开逻辑：防重入锁、未保存二次确认、保存后校验与 IPC 调用。 */
import { ref, type Ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useConfirm } from '../../../../../../composables/use-confirm'
import { useRequest } from '../../../../../../composables/use-request'
import { studioEditorApi } from '../../../../studio-editor-api'

export interface UseBlockbenchOpenOptions {
  readonly projectId: () => string | null
  readonly filePath: () => string | null
  readonly dirty: () => boolean
  readonly save: () => Promise<void>
  readonly canOpen?: () => boolean
}

export interface UseBlockbenchOpenResult {
  readonly opening: Ref<boolean>
  readonly openInBlockbench: () => Promise<void>
}

export function useBlockbenchOpen(opts: UseBlockbenchOpenOptions): UseBlockbenchOpenResult {
  const { t } = useI18n()
  const confirm = useConfirm()
  const { run } = useRequest()
  const opening = ref(false)

  async function openInBlockbench(): Promise<void> {
    if (opening.value) return
    if (opts.canOpen && !opts.canOpen()) return
    const pid = opts.projectId()
    const fp = opts.filePath()
    if (!pid || !fp) return
    opening.value = true
    try {
      if (opts.dirty()) {
        const confirmed = await confirm({
          title: t('studioEditor.modelAnim.toolbar.openInBlockbenchDirtyTitle'),
          content: t('studioEditor.modelAnim.toolbar.openInBlockbenchDirtyContent'),
          positiveText: t('studioEditor.modelAnim.toolbar.openInBlockbenchDirtyConfirm'),
          tone: 'warning'
        })
        if (!confirmed) return
        await opts.save()
        if (opts.dirty()) return
      }
      await run(() => studioEditorApi.openInBlockbench(pid, fp))
    } finally {
      opening.value = false
    }
  }

  return { opening, openInBlockbench }
}
