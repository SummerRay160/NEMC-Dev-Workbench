import { h, type VNode } from 'vue'
import { NButton, NSpace, type useNotification } from 'naive-ui'

/** 通知里的操作按钮：[文字, 点击后做什么, 是否主按钮]；点任一按钮都会先关闭这条通知。 */
type NoticeAction = readonly [string, () => void, boolean]

interface ActionNoticeOptions {
  readonly title: string
  readonly content: string
  readonly actions: readonly NoticeAction[]
}

function renderNoticeActions(items: readonly NoticeAction[], close: () => void): () => VNode {
  return () =>
    h(NSpace, { size: 8, justify: 'end' }, () =>
      items.map(([label, act, primary]) =>
        h(
          NButton,
          {
            size: 'small',
            type: primary ? 'primary' : 'default',
            onClick: () => {
              close()
              act()
            }
          },
          () => label
        )
      )
    )
}

/** 创建带操作按钮的右下角通知。 */
export function showActionNotice(
  notification: Pick<ReturnType<typeof useNotification>, 'create'>,
  options: ActionNoticeOptions
): void {
  const notice = notification.create({ title: options.title, content: options.content })
  notice.action = renderNoticeActions(options.actions, () => notice.destroy())
}
