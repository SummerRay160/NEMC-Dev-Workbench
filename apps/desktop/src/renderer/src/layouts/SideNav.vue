<script setup lang="ts">
import { computed, onMounted, toRef, watch } from 'vue'
import { useRoute } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { NBadge } from 'naive-ui'
import { Bell, PanelLeftClose, PanelLeftOpen, Settings } from 'lucide-vue-next'
import PluginIcon from '../components/domain/PluginIcon.vue'
import { usePluginsStore } from '../stores/plugins.store'
import { isSidebarPluginActive, NAV_GROUPS, navOwner } from './nav'
import SideNavAccount from './SideNavAccount.vue'
import SideNavFlyout from './SideNavFlyout.vue'
import { useSideNavFlyout } from './use-side-nav-flyout'

const props = defineProps<{ collapsed: boolean }>()
const emit = defineEmits<{ toggle: [] }>()

const { t } = useI18n()
const route = useRoute()
const active = computed(() => navOwner(String(route.name ?? '')))
const iconSize = computed(() => (props.collapsed ? 20 : 16))
const pluginsStore = usePluginsStore()
const {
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
} = useSideNavFlyout(toRef(props, 'collapsed'))

onMounted(() => {
  badgeStore.start()
  pluginsStore.start()
  void devpacks.refresh()
})
// 离开消息页时刷新未读数
watch(
  active,
  (now, before) => before === 'messages' && now !== 'messages' && void badgeStore.refresh()
)
</script>

<template>
  <nav class="nav" :class="{ 'is-collapsed': collapsed }">
    <div class="nav__head">
      <SideNavAccount :collapsed="collapsed" @hover="showFlyout" @leave="hideFlyout" />
    </div>

    <div class="nav__scroll" @scroll="hideFlyout">
      <RouterLink
        :to="{ name: 'messages' }"
        class="nav__item nav__item--message"
        :class="{ 'is-active': active === 'messages' }"
        :aria-label="t('nav.messages')"
        v-on="flyoutHandlers(messageFlyout)"
      >
        <Bell :size="iconSize" />
        <span v-if="!collapsed">{{ t('nav.messages') }}</span>
        <NBadge
          v-if="!collapsed && badgeStore.badges.unreadMail"
          class="nav__badge"
          :value="badgeStore.badges.unreadMail"
          :max="99"
        />
        <i v-else-if="collapsed && badgeStore.badges.unreadMail" class="nav__corner-dot is-error" />
      </RouterLink>

      <template v-for="group in NAV_GROUPS" :key="group.label">
        <div v-if="!collapsed" class="nav__group">
          <span>{{ t(group.label) }}</span>
          <small v-if="group.web">{{ t('nav.webTag') }}</small>
        </div>
        <div v-else class="nav__divider" aria-hidden="true" />
        <RouterLink
          v-for="item in group.items.filter((i) => !i.hidden)"
          :key="item.name"
          :to="{ name: item.name }"
          class="nav__item"
          :class="{ 'is-active': active === item.name }"
          :aria-label="t(item.label)"
          v-on="flyoutHandlers(itemFlyout(item.name, item.label))"
        >
          <component :is="item.icon" :size="iconSize" />
          <span v-if="!collapsed">{{ t(item.label) }}</span>
          <template v-if="!collapsed">
            <i v-if="dots[item.name]" class="nav__dot" />
            <em v-else-if="hints[item.name]" class="nav__hint" :class="`is-${hints[item.name]}`">
              {{ t(`devpacks.hint.${hints[item.name]}`) }}
            </em>
          </template>
          <i
            v-else-if="dots[item.name] || hints[item.name]"
            class="nav__corner-dot"
            :class="`is-${dots[item.name] ? 'error' : hintTone(item.name)}`"
          />
        </RouterLink>
      </template>

      <template v-if="pluginsStore.sidebarPages.length > 0">
        <div v-if="!collapsed" class="nav__group">
          <span>{{ t('nav.groups.plugins') }}</span>
        </div>
        <div v-else class="nav__divider" aria-hidden="true" />
        <RouterLink
          v-for="item in pluginsStore.sidebarPages"
          :key="`${item.pluginId}:${item.viewId}`"
          :to="{
            name: 'pluginSidebarPage',
            params: { pluginId: item.pluginId, viewId: item.viewId }
          }"
          class="nav__item"
          :class="{ 'is-active': isSidebarPluginActive(route, item) }"
          :aria-label="item.title"
          v-on="flyoutHandlers({ label: item.title, meta: item.pluginName })"
        >
          <PluginIcon
            :plugin-id="item.pluginId"
            :name="item.pluginName"
            :icon="item.icon"
            :size="iconSize"
            :radius="collapsed ? 6 : 4"
          />
          <span v-if="!collapsed">{{ item.title }}</span>
        </RouterLink>
      </template>
    </div>

    <div class="nav__foot">
      <RouterLink
        :to="{ name: 'settings' }"
        class="nav__item"
        :class="{ 'is-active': active === 'settings' }"
        :aria-label="t('nav.settings')"
        v-on="flyoutHandlers({ label: t('nav.settings') })"
      >
        <Settings :size="iconSize" />
        <span v-if="!collapsed">{{ t('nav.settings') }}</span>
      </RouterLink>
      <button
        type="button"
        class="nav__item nav__toggle"
        :aria-label="t(collapsed ? 'shell.expandNav' : 'shell.collapseNav')"
        :aria-expanded="!collapsed"
        @click="emit('toggle')"
        v-on="flyoutHandlers({ label: t('shell.expandNav'), meta: t('shell.collapseShortcut') })"
      >
        <component :is="collapsed ? PanelLeftOpen : PanelLeftClose" :size="iconSize" />
        <span v-if="!collapsed">{{ t('shell.collapseNav') }}</span>
        <kbd v-if="!collapsed" class="nav__kbd">{{ t('shell.collapseShortcut') }}</kbd>
      </button>
    </div>

    <SideNavFlyout :item="flyout" />
  </nav>
</template>

<style scoped>
.nav {
  --nav-px: 8px;
  min-height: 0;
  height: 100%;
  display: flex;
  flex-direction: column;
  padding: 10px 0;
  overflow: hidden;
  background: var(--nw-bg-base);
  border-right: 1px solid var(--nw-border);
}

.nav.is-collapsed {
  --nav-px: 10px;
}

.nav__head {
  flex: none;
  display: flex;
  justify-content: center;
  padding: 0 var(--nav-px) 4px;
}

/* 中间导航列表独立滚动：允许在有限幅度内轻度收缩（至 28px 下限），触底后不再被挤小而是平滑滚动 */
.nav__scroll {
  flex: 1 1 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 0 var(--nav-px) 6px;
  overflow-x: hidden;
  overflow-y: auto;
  scrollbar-width: thin;
  scrollbar-color: transparent transparent;
}

.nav__scroll:hover {
  scrollbar-color: var(--nw-border-strong) transparent;
}

.nav.is-collapsed .nav__scroll {
  align-items: center;
  gap: 4px;
}

.nav__group {
  flex: none;
  display: flex;
  justify-content: space-between;
  margin: 10px 10px 3px;
  font-size: var(--nw-fs-xs);
  font-weight: 600;
  color: var(--nw-text-3);
}

.nav__group small {
  font-weight: 400;
}

.nav__divider {
  width: 24px;
  height: 1px;
  margin: 5px 0;
  background: var(--nw-border);
  flex: none;
}

.nav__item {
  flex: 0 1 32px;
  position: relative;
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 28px;
  padding: 0 10px;
  border-radius: var(--nw-radius-md);
  color: var(--nw-text-2);
  text-decoration: none;
  white-space: nowrap;
  transition:
    background-color var(--nw-dur) var(--nw-ease),
    color var(--nw-dur) var(--nw-ease);
}

.nav.is-collapsed .nav__item {
  flex: 0 1 40px;
  width: 40px;
  min-height: 36px;
  padding: 0;
  justify-content: center;
  border-radius: var(--nw-radius-lg);
}

.nav__foot .nav__item {
  flex: none;
  height: 32px;
}

.nav.is-collapsed .nav__foot .nav__item {
  height: 40px;
}

.nav__toggle {
  width: 100%;
  border: 0;
  background: transparent;
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.nav__item:hover,
.nav__item.is-active {
  background: var(--nw-bg-raised);
  color: var(--nw-text);
}

.nav__item:active {
  background: var(--nw-bg-strong);
}

/* 选中指示条从中间展开，切换时有连续感 */
.nav__item::before {
  content: '';
  position: absolute;
  left: -8px;
  inset-block: 7px;
  width: 3px;
  border-radius: 0 3px 3px 0;
  background: var(--nw-primary);
  transform: scaleY(0);
  transition: transform var(--nw-dur) var(--nw-ease-out);
}

.nav.is-collapsed .nav__item::before {
  left: -12px;
  inset-block: 9px;
}

.nav__item.is-active::before {
  transform: scaleY(1);
}

.nav__item svg,
.nav__item :deep(.plugin-icon) {
  flex: none;
  transition:
    color var(--nw-dur) var(--nw-ease),
    transform var(--nw-dur-fast) var(--nw-ease);
}

.nav__item > span {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.nav__item:hover svg,
.nav__item:hover :deep(.plugin-icon) {
  transform: translateX(1px);
}

.nav.is-collapsed .nav__item:hover svg,
.nav.is-collapsed .nav__item:hover :deep(.plugin-icon) {
  transform: scale(1.08);
}

.nav__item.is-active svg {
  color: var(--nw-primary-hover);
}

.nav__badge,
.nav__dot,
.nav__hint,
.nav__kbd {
  margin-left: auto;
}

.nav__dot,
.nav__corner-dot {
  border-radius: 50%;
}

.nav__dot {
  width: 6px;
  height: 6px;
  background: var(--nw-error);
  animation: nw-rise var(--nw-dur-slow) var(--nw-ease-out) both;
}

.nav__corner-dot {
  position: absolute;
  inset: 7px 7px auto auto;
  width: 7px;
  height: 7px;
  background: var(--nw-text-3);
}

.nav__corner-dot.is-primary {
  background: var(--nw-primary-hover);
}

.nav__corner-dot.is-warning {
  background: var(--nw-warning);
}

.nav__corner-dot.is-error {
  background: var(--nw-error);
}

.nav__hint {
  padding: 0 6px;
  border-radius: var(--nw-radius-sm);
  font-size: var(--nw-fs-xs);
  font-style: normal;
  line-height: 18px;
  color: var(--nw-text-2);
  background: var(--nw-bg-strong);
  animation: nw-rise var(--nw-dur-slow) var(--nw-ease-out) both;
}

.nav__hint.is-update {
  color: var(--nw-primary-hover);
  background: var(--nw-primary-soft);
}

.nav__hint.is-attention {
  color: var(--nw-warning);
  background: var(--nw-warning-soft);
}

.nav__item--message {
  margin: 6px 0 2px;
  border: 1px solid var(--nw-border);
  background: var(--nw-bg-panel);
}

.nav__foot {
  flex: none;
  margin-top: auto;
  padding: 8px var(--nav-px) 0;
  border-top: 1px solid var(--nw-border);
  display: grid;
  gap: 2px;
}

.nav.is-collapsed .nav__foot {
  gap: 4px;
  justify-items: center;
}

.nav__kbd {
  padding: 1px 5px;
  border: 1px solid var(--nw-border-strong);
  border-radius: var(--nw-radius-sm);
  color: var(--nw-text-3);
  font: var(--nw-fs-xs) var(--nw-mono);
}
</style>
