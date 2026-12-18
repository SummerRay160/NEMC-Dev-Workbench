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
        <span class="nav__icon"><Bell :size="17" /></span>
        <span class="nav__label">{{ t('nav.messages') }}</span>
        <NBadge
          v-if="badgeStore.badges.unreadMail"
          class="nav__badge nav__trail"
          :value="badgeStore.badges.unreadMail"
          :max="99"
        />
        <i
          v-if="badgeStore.badges.unreadMail"
          class="nav__corner-dot is-error"
          aria-hidden="true"
        />
      </RouterLink>

      <template v-for="group in NAV_GROUPS" :key="group.label">
        <div class="nav__group">
          <span class="nav__group-text">
            <span>{{ t(group.label) }}</span>
            <small v-if="group.web">{{ t('nav.webTag') }}</small>
          </span>
          <span class="nav__divider" aria-hidden="true" />
        </div>
        <RouterLink
          v-for="item in group.items.filter((i) => !i.hidden)"
          :key="item.name"
          :to="{ name: item.name }"
          class="nav__item"
          :class="{ 'is-active': active === item.name }"
          :aria-label="t(item.label)"
          v-on="flyoutHandlers(itemFlyout(item.name, item.label))"
        >
          <span class="nav__icon"><component :is="item.icon" :size="17" /></span>
          <span class="nav__label">{{ t(item.label) }}</span>
          <i v-if="dots[item.name]" class="nav__dot nav__trail" />
          <em
            v-else-if="hints[item.name]"
            class="nav__hint nav__trail"
            :class="`is-${hints[item.name]}`"
          >
            {{ t(`devpacks.hint.${hints[item.name]}`) }}
          </em>
          <i
            v-if="dots[item.name] || hints[item.name]"
            class="nav__corner-dot"
            :class="`is-${dots[item.name] ? 'error' : hintTone(item.name)}`"
            aria-hidden="true"
          />
        </RouterLink>
      </template>

      <template v-if="pluginsStore.sidebarPages.length > 0">
        <div class="nav__group">
          <span class="nav__group-text">
            <span>{{ t('nav.groups.plugins') }}</span>
          </span>
          <span class="nav__divider" aria-hidden="true" />
        </div>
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
          <span class="nav__icon">
            <PluginIcon
              :plugin-id="item.pluginId"
              :name="item.pluginName"
              :icon="item.icon"
              :size="17"
              :radius="collapsed ? 6 : 4"
            />
          </span>
          <span class="nav__label">{{ item.title }}</span>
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
        <span class="nav__icon"><Settings :size="17" /></span>
        <span class="nav__label">{{ t('nav.settings') }}</span>
      </RouterLink>
      <button
        type="button"
        class="nav__item nav__toggle"
        :aria-label="t(collapsed ? 'shell.expandNav' : 'shell.collapseNav')"
        :aria-expanded="!collapsed"
        @click="emit('toggle')"
        v-on="flyoutHandlers({ label: t('shell.expandNav'), meta: t('shell.collapseShortcut') })"
      >
        <span class="nav__icon">
          <component :is="collapsed ? PanelLeftOpen : PanelLeftClose" :size="17" />
        </span>
        <span class="nav__label">{{ t('shell.collapseNav') }}</span>
        <kbd class="nav__kbd nav__trail">{{ t('shell.collapseShortcut') }}</kbd>
      </button>
    </div>

    <SideNavFlyout :item="flyout" />
  </nav>
</template>

<style scoped src="./side-nav.css"></style>
