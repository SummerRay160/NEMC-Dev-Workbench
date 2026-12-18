import { createApp } from 'vue'
import { createPinia } from 'pinia'
import App from './app/App.vue'
import { router } from './app/router'
import { vNwReflow } from './composables/reflow-motion'
import { i18n } from './i18n'
import { useSettingsStore } from './stores/settings.store'
import './theme/global.css'

const pinia = createPinia()
const app = createApp(App).use(pinia).use(router).use(i18n).directive('nw-reflow', vNwReflow)

// 先读设置再挂载：首帧就是保存的主题与语言，不会先闪一下默认主题（主题变量由 App.vue 写入）
void useSettingsStore(pinia)
  .load()
  .finally(() => app.mount('#app'))
