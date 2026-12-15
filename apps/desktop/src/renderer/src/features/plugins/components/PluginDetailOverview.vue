<script setup lang="ts">
/** 插件概览页签内容：展示插件元信息、可折叠命令列表、权限列表与 MCP 扩展工具。 */
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { Play } from 'lucide-vue-next'
import { NButton, NTag } from 'naive-ui'
import type { PluginDetail } from '../../../../../shared/dto/plugins'
import CollapsibleCard from '../../../components/base/CollapsibleCard.vue'
import InfoRow from '../../../components/base/InfoRow.vue'
import InfoRows from '../../../components/base/InfoRows.vue'

defineProps<{
  detail: PluginDetail
  busy: boolean
}>()

const emit = defineEmits<{
  runCommand: [commandId: string]
}>()

const { t } = useI18n()
const commandsOpen = ref(true)
const permissionsOpen = ref(true)
const mcpToolsOpen = ref(false)
</script>

<template>
  <div class="detail-overview">
    <InfoRows>
      <InfoRow :label="t('plugins.detail.id')" :path="detail.id" />
      <InfoRow :label="t('plugins.detail.tier')">
        {{ t(`plugins.tiers.${detail.tier}`) }}
      </InfoRow>
      <InfoRow :label="t('plugins.detail.sourceKind')">
        {{
          t(`plugins.sourceKind.${detail.sourceKind === 'dev-dir' ? 'devDir' : detail.sourceKind}`)
        }}
      </InfoRow>
      <InfoRow
        v-if="detail.devLinkPath"
        :label="t('plugins.detail.devPath')"
        :path="detail.devLinkPath"
      />
      <InfoRow :label="t('plugins.detail.memoryLimit')">
        {{ t('plugins.detail.memoryMb', { mb: detail.memoryLimitMb }) }}
      </InfoRow>
      <InfoRow v-if="detail.workerPid" :label="t('plugins.detail.workerPid')">
        {{ detail.workerPid }}
      </InfoRow>
      <InfoRow v-if="detail.previousVersion" :label="t('plugins.detail.previousVersion')">
        {{ detail.previousVersion }}
      </InfoRow>
    </InfoRows>

    <CollapsibleCard
      v-if="detail.commands.length > 0"
      v-model:open="commandsOpen"
      size="small"
      :title="t('plugins.detail.commands')"
    >
      <template #summary>{{ detail.commands.length }}</template>
      <div class="detail-chips">
        <NButton
          v-for="cmd in detail.commands"
          :key="cmd.id"
          size="small"
          :disabled="!detail.enabled || busy"
          @click="emit('runCommand', cmd.id)"
        >
          <template #icon><Play :size="13" /></template>
          {{ cmd.title }}
        </NButton>
      </div>
    </CollapsibleCard>

    <CollapsibleCard
      v-model:open="permissionsOpen"
      size="small"
      :title="t('plugins.detail.permissions')"
    >
      <template #summary>{{ detail.grantedPermissions.length }}</template>
      <div v-if="detail.grantedPermissions.length === 0" class="detail-muted">
        {{ t('plugins.install.noPermissions') }}
      </div>
      <div v-else class="detail-chips">
        <NTag v-for="perm in detail.grantedPermissions" :key="perm" size="small" :bordered="false">
          {{ perm }}
        </NTag>
      </div>
    </CollapsibleCard>

    <CollapsibleCard
      v-if="detail.mcpTools.length > 0"
      v-model:open="mcpToolsOpen"
      size="small"
      :title="t('plugins.detail.mcpTools')"
    >
      <template #summary>{{ detail.mcpTools.length }}</template>
      <div class="detail-chips">
        <NTag v-for="tool in detail.mcpTools" :key="tool.toolName" size="small" :bordered="false">
          {{ tool.toolName }} ({{ t(`mcp.permissions.${tool.permission}`) }})
        </NTag>
      </div>
    </CollapsibleCard>
  </div>
</template>

<style scoped>
.detail-overview {
  display: grid;
  gap: var(--nw-sp-3);
}

.detail-chips {
  display: flex;
  flex-wrap: wrap;
  gap: var(--nw-sp-2);
}

.detail-muted {
  font-size: var(--nw-fs-sm);
  color: var(--nw-text-3);
}
</style>
