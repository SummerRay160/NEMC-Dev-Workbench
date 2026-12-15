import { defineConfig } from 'electron-vite'
import vue from '@vitejs/plugin-vue'
import { readFileSync } from 'node:fs'
import { licenseCollector } from './scripts/license-collector'

// 随仓库提交的公开配置（不是机密，例如 GitHub OAuth App 的 client ID）；同名环境变量优先（docs/dev/github-oauth.md）
const appConfig = JSON.parse(readFileSync(new URL('./app.config.json', import.meta.url), 'utf8'))
const githubClientId: string =
  process.env['MAIN_VITE_GITHUB_CLIENT_ID'] ?? appConfig.github?.clientId ?? ''

// 依赖外置规则：package.json 的 dependencies 会被外置并打入安装包；
// 其余（含 @workbench/* 工作区包、Vue、Naive UI）都写在 devDependencies，由 Vite 打包。
export default defineConfig({
  main: {
    // electron 由运行时提供、不在模块图中，单独计入许可清单。
    plugins: [licenseCollector({ include: ['electron'] })],
    build: {
      minify: true,
      rollupOptions: {
        input: {
          index: 'src/main/index.ts',
          'editor-worker': 'src/main/workers/editor-worker.ts',
          'devpacks-worker': 'src/main/workers/devpacks-worker.ts',
          'plugin-host-worker': 'src/main/workers/plugin-host-worker.ts'
        }
      }
    },
    define: {
      __NW_GITHUB_CLIENT_ID__: JSON.stringify(githubClientId)
    },
    resolve: {
      // turndown 的 ES 版在运行时 require 解析器（domino），打包时改用 CommonJS 版，让解析器一起打进主进程
      alias: [{ find: /^turndown$/, replacement: 'turndown/lib/turndown.cjs.js' }]
    }
  },
  preload: {},
  renderer: {
    plugins: [vue(), licenseCollector()],
    define: {
      // vue-i18n 编译期开关：只用 Composition API，不启用旧版 API 与生产 devtools。
      __VUE_I18N_FULL_INSTALL__: false,
      __VUE_I18N_LEGACY_API__: false,
      __INTLIFY_PROD_DEVTOOLS__: false
    }
  }
})
