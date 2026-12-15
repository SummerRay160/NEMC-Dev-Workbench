/**
 * 路由表：只汇总各功能的 routes，不在这里定义页面。
 * 打包后通过 file:// 加载，使用 hash 路由避免刷新时找不到文件。
 */
import { createRouter, createWebHashHistory } from 'vue-router'
import { accountsRoutes } from '../features/accounts'
import { analyticsRoutes } from '../features/analytics'
import { developerRoutes } from '../features/developer'
import { devdocsRoutes } from '../features/devdocs'
import { devpacksRoutes } from '../features/devpacks'
import { feedbackRoutes } from '../features/feedback'
import { homeRoutes } from '../features/home'
import { incentiveRoutes } from '../features/incentive'
import { incomeRoutes } from '../features/income'
import { listingRoutes } from '../features/listing'
import { logsRoutes } from '../features/logs'
import { messagesRoutes } from '../features/messages'
import { rankRoutes } from '../features/rank'
import { loginRoutes } from '../features/login'
import { marketingRoutes } from '../features/marketing'
import { mcpRoutes } from '../features/mcp'
import { pluginsRoutes } from '../features/plugins'
import { projectsRoutes } from '../features/projects'
import { settingsRoutes } from '../features/settings'
import { studioEditorRoutes } from '../features/studio-editor'

export const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    { path: '/', redirect: '/home' },
    ...homeRoutes,
    ...listingRoutes,
    ...analyticsRoutes,
    ...rankRoutes,
    ...incomeRoutes,
    ...incentiveRoutes,
    ...feedbackRoutes,
    ...messagesRoutes,
    ...developerRoutes,
    ...loginRoutes,
    ...accountsRoutes,
    ...marketingRoutes,
    ...settingsRoutes,
    ...devdocsRoutes,
    ...devpacksRoutes,
    ...mcpRoutes,
    ...pluginsRoutes,
    ...projectsRoutes,
    ...logsRoutes,
    ...studioEditorRoutes,
    { path: '/:pathMatch(.*)*', redirect: '/home' }
  ]
})
