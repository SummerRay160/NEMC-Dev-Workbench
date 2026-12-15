<script setup lang="ts">
/** ACP 工具执行权限内联确认卡片：严格防溢出、参数定高滚动、支持文件位置点击跳转。 */
import { useI18n } from 'vue-i18n'
import { ExternalLink, ShieldAlert } from 'lucide-vue-next'
import { NButton, NTag, NTooltip } from 'naive-ui'
import type { AgentChatPermissionRequest } from '../../../../../../shared/dto/agent-chat'

defineProps<{ readonly perm: AgentChatPermissionRequest }>()
const emit = defineEmits<{
  answer: [requestId: string, optionId: string | null]
  openFile: [filePath: string, line?: number]
}>()
const { t } = useI18n()
</script>

<template>
  <section class="perm">
    <header class="perm__head">
      <ShieldAlert :size="14" class="perm__icon" />
      <span class="perm__title">{{ t('studioEditor.agentChat.permissionTitle') }}</span>
      <NTag size="small" :bordered="false" type="warning">{{ perm.kind }}</NTag>
    </header>
    <div class="perm__name">{{ perm.title }}</div>
    <div v-if="perm.locations && perm.locations.length > 0" class="perm__locs">
      <NTooltip v-for="(loc, idx) in perm.locations" :key="idx" placement="top">
        <template #trigger>
          <button
            type="button"
            class="perm__loc"
            :aria-label="loc.path"
            @click="emit('openFile', loc.path, loc.line)"
          >
            <ExternalLink :size="11" />
            <span class="perm__loc-text">{{ loc.path }}{{ loc.line ? `:${loc.line}` : '' }}</span>
          </button>
        </template>
        {{ loc.path }}{{ loc.line ? `:${loc.line}` : '' }}
      </NTooltip>
    </div>
    <pre v-if="perm.detail" class="perm__detail">{{ perm.detail }}</pre>
    <div class="perm__actions">
      <NButton
        v-for="opt in perm.options"
        :key="opt.optionId"
        size="small"
        :type="opt.kind.includes('allow') ? 'primary' : 'default'"
        secondary
        @click="emit('answer', perm.requestId, opt.optionId)"
      >
        {{ opt.name }}
      </NButton>
      <NButton size="small" quaternary @click="emit('answer', perm.requestId, null)">
        {{ t('studioEditor.agentChat.permissionCancel') }}
      </NButton>
    </div>
  </section>
</template>

<style scoped>
.perm {
  flex-shrink: 0;
  min-width: 0;
  max-width: 100%;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 6px;
  padding: var(--nw-sp-2) var(--nw-sp-3);
  border: 1px solid color-mix(in srgb, var(--nw-warning) 48%, var(--nw-border));
  border-left: 3px solid var(--nw-warning);
  border-radius: var(--nw-radius-md);
  background: var(--nw-bg-raised);
  overflow: hidden;
}

.perm__head {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: var(--nw-fs-xs);
  font-weight: 600;
}

.perm__icon {
  flex: none;
  color: var(--nw-warning);
}

.perm__name {
  min-width: 0;
  font-size: var(--nw-fs-sm);
  color: var(--nw-text);
  overflow-wrap: anywhere;
  word-break: break-word;
}

.perm__locs {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  min-width: 0;
}

.perm__loc {
  max-width: 100%;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 6px;
  border: 1px solid var(--nw-border);
  border-radius: var(--nw-radius-sm);
  background: var(--nw-bg-base);
  color: var(--nw-link);
  font-family: var(--nw-mono);
  font-size: var(--nw-fs-xs);
  cursor: pointer;
  transition: background-color var(--nw-dur-fast) var(--nw-ease);
}

.perm__loc:hover {
  background: var(--nw-bg-strong);
}

.perm__loc-text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.perm__detail {
  margin: 0;
  padding: 6px 8px;
  max-height: 130px;
  overflow: auto;
  border-radius: var(--nw-radius-sm);
  background: var(--nw-bg-base);
  border: 1px solid var(--nw-border);
  font-family: var(--nw-mono);
  font-size: var(--nw-fs-xs);
  line-height: 1.45;
  color: var(--nw-text-2);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  word-break: break-word;
}

.perm__actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--nw-sp-1);
}
</style>
