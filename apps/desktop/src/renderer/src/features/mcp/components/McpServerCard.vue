<script setup lang="ts">
/** MCP 服务：标题行的状态与开关，地址（复制配置）、端口、访问令牌（只能复制配置或更换，不显示），以及连接过的 Agent。 */
import { computed, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import {
  NAlert,
  NButton,
  NCard,
  NDropdown,
  NInputNumber,
  NSwitch,
  NTab,
  NTabs,
  NTag
} from 'naive-ui'
import { ChevronDown } from 'lucide-vue-next'
import type { McpClientView, McpExposureMode, McpTransport } from '../../../../../shared/dto/mcp'
import AsyncReveal from '../../../components/base/AsyncReveal.vue'
import CardTitle from '../../../components/base/CardTitle.vue'
import InfoRow from '../../../components/base/InfoRow.vue'
import InfoRows from '../../../components/base/InfoRows.vue'
import StatusDot from '../../../components/base/StatusDot.vue'
import { useRequest } from '../../../composables/use-request'
import { formatDateTimeMin } from '../../../lib/date-format'
import type { useMcpServer } from '../composables/use-mcp'

const TONES = { running: 'success', stopped: 'default', error: 'error' } as const

const { t } = useI18n()
const { failureText } = useRequest()
/** 服务状态由页面持有（最近的调用卡片也用它）。 */
const props = defineProps<{ server: ReturnType<typeof useMcpServer> }>()
const mcp = props.server
/** 端口或令牌变了：已写入的 Agent 配置需要更新。 */
const emit = defineEmits<{ 'config-changed': [] }>()
const changed = (ok: boolean) => ok && emit('config-changed')
const o = computed(() => mcp.overview.value)
const port = ref<number | null>(null)
watch(o, (next) => (port.value = next?.port ?? port.value), { immediate: true })
const portChanged = computed(
  () => o.value !== null && port.value !== null && port.value !== o.value.port
)
const errorText = computed(() => (o.value?.error ? failureText(o.value.error) : null))

/** HTTP 给大多数 Agent；stdio 给只支持本地命令的 Agent（启动工作台自带的桥）。 */
const copyOptions = computed(() =>
  (['http', 'stdio'] as const).map((key) => ({ key, label: t(`mcp.server.copyAs.${key}`) }))
)
const copy = (key: string | number) => mcp.copyConfig(key as McpTransport)

const clientName = (c: McpClientView) =>
  c.name ? `${c.name}${c.version ? ` ${c.version}` : ''}` : t('mcp.server.unnamed')

onMounted(mcp.load)
</script>

<template>
  <NCard class="mcp-server nw-grid-fade">
    <template #header>
      <CardTitle :title="t('mcp.server.title')" :help="t('mcp.server.help')" />
    </template>
    <template #header-extra>
      <div v-if="o" class="head-extra">
        <Transition name="nw-fade" mode="out-in">
          <NTag :key="o.state" size="small" :bordered="false" :type="TONES[o.state]">
            <span class="state">
              <StatusDot
                :tone="o.state === 'running' ? 'success' : o.state === 'error' ? 'error' : 'muted'"
                :pulse="o.state === 'running'"
              />
              {{ t(`mcp.server.states.${o.state}`) }}
            </span>
          </NTag>
        </Transition>
        <NSwitch
          :value="o.enabled"
          :loading="mcp.busy.value"
          :aria-label="t('mcp.server.enable')"
          @update:value="mcp.setEnabled"
        />
      </div>
    </template>
    <AsyncReveal :ready="o !== null">
      <div v-if="o" class="body">
        <Transition name="nw-fade">
          <NAlert v-if="errorText" type="error" :show-icon="false">{{ errorText }}</NAlert>
        </Transition>
        <InfoRows>
          <InfoRow :label="t('mcp.server.url')">
            <span class="mono">{{ o.url }}</span>
            <NDropdown trigger="click" :options="copyOptions" @select="copy">
              <NButton size="tiny" secondary type="primary">
                {{ t('mcp.server.copy') }}
                <template #icon><ChevronDown :size="13" /></template>
              </NButton>
            </NDropdown>
          </InfoRow>
          <InfoRow :label="t('mcp.server.port')">
            <NInputNumber
              v-model:value="port"
              size="tiny"
              :min="1024"
              :max="49151"
              :show-button="false"
              class="port"
            />
            <NButton
              size="tiny"
              :disabled="!portChanged || mcp.busy.value"
              @click="port !== null && mcp.setPort(port).then(changed)"
            >
              {{ t('mcp.server.applyPort') }}
            </NButton>
          </InfoRow>
          <InfoRow :label="t('mcp.server.token')" :hint="t('mcp.server.tokenHint')">
            <span>{{ t('mcp.server.tokenSaved') }}</span>
            <NButton size="tiny" quaternary @click="mcp.rotateToken().then(changed)">
              {{ t('mcp.server.rotate') }}
            </NButton>
          </InfoRow>
          <InfoRow :label="t('mcp.server.exposureMode')" :hint="t('mcp.server.exposureModeHint')">
            <NTabs
              type="segment"
              size="small"
              :value="o.exposureMode"
              @update:value="(v) => mcp.setExposureMode(String(v) as McpExposureMode)"
            >
              <NTab name="compact" :disabled="mcp.busy.value">
                {{ t('mcp.server.exposureModes.compact') }}
              </NTab>
              <NTab name="full" :disabled="mcp.busy.value">
                {{ t('mcp.server.exposureModes.full') }}
              </NTab>
            </NTabs>
          </InfoRow>
          <InfoRow :label="t('mcp.server.clients')">
            <span v-if="!o.clients.length">{{ t('mcp.server.noClients') }}</span>
            <TransitionGroup v-else tag="ul" name="nw-fade" class="clients">
              <li v-for="c in o.clients" :key="c.id" class="client">
                <StatusDot :tone="c.connected ? 'success' : 'muted'" :pulse="c.connected" />
                <span class="client__name">{{ clientName(c) }}</span>
                <span class="client__meta">
                  {{ t('mcp.server.calls', { n: c.calls }) }} ·
                  {{
                    c.connected
                      ? t('mcp.server.connected')
                      : t('mcp.server.idle', { time: formatDateTimeMin(c.lastSeen) })
                  }}
                </span>
              </li>
            </TransitionGroup>
          </InfoRow>
        </InfoRows>
      </div>
    </AsyncReveal>
  </NCard>
</template>

<style scoped>
.head-extra {
  display: flex;
  align-items: center;
  gap: var(--nw-sp-3);
}

.body {
  display: grid;
  gap: var(--nw-sp-3);
}

.state {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.mono {
  font-family: var(--nw-mono);
  color: var(--nw-text);
}

.port {
  width: 96px;
}

.clients {
  display: grid;
  gap: 4px;
  flex: 1;
  min-width: 0;
  margin: 0;
  padding: 0;
  list-style: none;
}

.client {
  display: flex;
  align-items: center;
  gap: var(--nw-sp-2);
  min-width: 0;
}

.client__name {
  overflow: hidden;
  color: var(--nw-text);
  white-space: nowrap;
  text-overflow: ellipsis;
}

.client__meta {
  margin-left: auto;
  color: var(--nw-text-3);
  white-space: nowrap;
}
</style>
