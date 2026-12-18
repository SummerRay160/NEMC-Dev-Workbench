/** 侧栏折叠态悬浮提示与徽标状态辅助：集中管理 flyout 定位与菜单提示映射。 */
import { computed, ref, watch, type Ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useBadgesStore } from '../stores/badges.store'
import { useDevPacksStore } from '../stores/devpacks.store'
import type { SideNavFlyoutItem } from './SideNavFlyout.vue'

export type FlyoutContent = Omit<SideNavFlyoutItem, 'x' | 'y'>

const HINT_TONES: Readonly<Record<string, 'primary' | 'warning'>> = {
  update: 'primary',
  attention: 'warning'
}

export function useSideNavFlyout(collapsed: Ref<boolean>) {
  const { t } = useI18n()
  const badgeStore = useBadgesStore()
  const devpacks = useDevPacksStore()
  const flyout = ref<SideNavFlyoutItem | null>(null)

  const hints = computed<Record<string, string | null>>(() => ({ devpacks: devpacks.hint }))
  const dots = computed<Record<string, boolean>>(() => ({
    platformFeatures: badgeStore.badges.reviewActivity,
    analytics: badgeStore.badges.wishlistAnalysis
  }))

  const hintTone = (name: string): 'default' | 'primary' | 'warning' =>
    HINT_TONES[hints.value[name] ?? ''] ?? 'default'

  function showFlyout(event: MouseEvent | FocusEvent, content: FlyoutContent): void {
    if (!collapsed.value) return
    const target = event.currentTarget
    if (!(target instanceof HTMLElement)) return
    const rect = target.getBoundingClientRect()
    const navRect = target.closest('nav')?.getBoundingClientRect()
    const anchorRight = navRect ? navRect.right : rect.right
    flyout.value = { ...content, x: anchorRight + 8, y: rect.top + rect.height / 2 }
  }

  const hideFlyout = (): void => void (flyout.value = null)

  const flyoutHandlers = (content: FlyoutContent) => ({
    mouseenter: (event: MouseEvent) => showFlyout(event, content),
    focus: (event: FocusEvent) => showFlyout(event, content),
    mouseleave: hideFlyout,
    blur: hideFlyout
  })

  function itemFlyout(name: string, labelKey: string): FlyoutContent {
    const hint = hints.value[name]
    if (hint) return { label: t(labelKey), meta: t(`devpacks.hint.${hint}`), tone: hintTone(name) }
    return { label: t(labelKey) }
  }

  const messageFlyout = computed<FlyoutContent>(() => {
    const unread = badgeStore.badges.unreadMail
    return unread
      ? { label: t('nav.messages'), meta: t('shell.unreadCount', { n: unread }), tone: 'error' }
      : { label: t('nav.messages') }
  })

  watch(collapsed, hideFlyout)

  return {
    badgeStore,
    devpacks,
    flyout,
    hints,
    dots,
    hintTone,
    showFlyout,
    hideFlyout,
    flyoutHandlers,
    itemFlyout,
    messageFlyout
  }
}
