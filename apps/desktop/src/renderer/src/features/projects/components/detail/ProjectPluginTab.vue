<script setup lang="ts">
/** 项目详情内的插件扩展标签页宿主：通过统一视图宿主挂载声明式或沙箱视图并传入当前项目上下文。 */
import type { PluginTrustLevel } from '@workbench/plugin-contract'
import type { PluginInstallSourceKind } from '../../../../../../shared/dto/plugins'
import { PluginViewHost } from '../../../../domains/plugins'

defineProps<{
  readonly projectId: string
  readonly pluginId: string
  readonly viewId: string
  readonly pluginName: string
  readonly trustLevel: PluginTrustLevel
  readonly sourceKind: PluginInstallSourceKind
}>()
</script>

<template>
  <PluginViewHost
    class="project-plugin-tab"
    :plugin-id="pluginId"
    :view-id="viewId"
    :project-id="projectId"
    :plugin-name="pluginName"
    :trust-level="trustLevel"
    :source-kind="sourceKind"
    :show-open-window="true"
  />
</template>

<style scoped>
.project-plugin-tab {
  min-height: 420px;
}
</style>
