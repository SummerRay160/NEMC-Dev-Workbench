import type { RouteRecordRaw } from 'vue-router'
import { TOOL_ROUTES } from '../../../../shared/tool-routes'

const groupKey = 'nav.groups.tools'

export const pluginsRoutes: RouteRecordRaw[] = [
  {
    path: '/plugins/view/:pluginId/:viewId',
    name: 'pluginSidebarPage',
    component: () => import('./views/PluginSidebarPageView.vue'),
    meta: { titleKey: 'nav.plugins', groupKey }
  },
  {
    path: '/plugins/:pluginId?/:viewId?',
    name: 'plugins',
    component: () => import('./views/PluginsView.vue'),
    meta: { titleKey: 'nav.plugins', groupKey }
  },
  {
    path: `${TOOL_ROUTES.plugin}/:pluginId/:viewId`,
    name: 'pluginToolWindow',
    component: () => import('./views/PluginToolWindowView.vue'),
    meta: { titleKey: 'plugins.toolWindow.title', bare: true }
  }
]
