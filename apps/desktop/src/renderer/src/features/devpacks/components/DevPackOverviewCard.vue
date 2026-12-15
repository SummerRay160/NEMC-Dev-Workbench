<script setup lang="ts">
/**
 * 存储与启动设置：拆分为下载目录与清理、默认版本与启动参数、本地目录来源三张子卡片。
 */
import { computed, ref } from 'vue'
import { useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { NButton, NCard, NTag, NTooltip } from 'naive-ui'
import type { DevPackCleanupPreview, DevPacksOverview } from '../../../../../shared/dto/devpacks'
import CardTitle from '../../../components/base/CardTitle.vue'
import HelpTip from '../../../components/base/HelpTip.vue'
import InfoRow from '../../../components/base/InfoRow.vue'
import InfoRows from '../../../components/base/InfoRows.vue'
import MarqueeText from '../../../components/base/MarqueeText.vue'
import { useSettingsStore } from '../../../stores/settings.store'
import DevPackCleanupDialog from './DevPackCleanupDialog.vue'
import LaunchArgsField from './LaunchArgsField.vue'

const props = defineProps<{
  overview: DevPacksOverview
  busy: boolean
  downloading: boolean
  cleaning: boolean
  cleanupPreview: DevPackCleanupPreview | null
}>()
const emit = defineEmits<{
  removeDir: [path: string]
  resetDefault: []
  saveArgs: [args: string]
  openStudio: []
  chooseDownloadDir: []
  resetDownloadDir: []
  openDownloadDir: []
  previewCleanup: []
  confirmCleanup: [done: () => void]
}>()

const { t } = useI18n()
const router = useRouter()
const settingsStore = useSettingsStore()
const showCleanup = ref(false)

const current = computed(() => props.overview.defaultVersion)
const mcstudio = computed(() => props.overview.sources.find((s) => s.kind === 'mcstudio') ?? null)
const custom = computed(() => props.overview.sources.filter((s) => s.kind === 'custom'))
const devpackSettings = computed(
  () =>
    settingsStore.settings?.devpacks ?? {
      autoCheck: true,
      autoCleanup: false,
      keepCount: 3
    }
)
const keepCount = computed(() => props.cleanupPreview?.keepCount ?? devpackSettings.value.keepCount)
const candidates = computed(() => props.cleanupPreview?.candidates ?? [])
const cleanupDisabled = computed(
  () => props.downloading || props.busy || candidates.value.length === 0
)

function openCleanupDialog(): void {
  emit('previewCleanup')
  showCleanup.value = true
}

function handleConfirmCleanup(): void {
  emit('confirmCleanup', () => {
    showCleanup.value = false
  })
}
</script>

<template>
  <div class="sections">
    <NCard size="small">
      <template #header>
        <CardTitle
          :title="t('devpacks.overview.storageCardTitle')"
          :help="t('devpacks.overview.downloadDirHint')"
        />
      </template>
      <template #header-extra>
        <NTag size="small" :bordered="false">
          {{
            overview.downloadDir.custom
              ? t('devpacks.overview.downloadDirCustom')
              : t('devpacks.overview.downloadDirDefault')
          }}
        </NTag>
      </template>

      <div class="storage-body">
        <div class="path-box">
          <MarqueeText
            class="path-box__text"
            :text="overview.downloadDir.path"
            :title="overview.downloadDir.path"
          />
        </div>
        <div class="actions">
          <NButton size="small" :disabled="busy || downloading" @click="emit('chooseDownloadDir')">
            {{ t('devpacks.actions.changeDir') }}
          </NButton>
          <NButton
            v-if="overview.downloadDir.custom"
            size="small"
            :disabled="busy || downloading"
            @click="emit('resetDownloadDir')"
          >
            {{ t('devpacks.actions.resetDownloadDir') }}
          </NButton>
          <NButton size="small" @click="emit('openDownloadDir')">
            {{ t('devpacks.actions.openFolder') }}
          </NButton>
        </div>

        <div class="cleanup-row">
          <span class="summary">
            {{
              devpackSettings.autoCleanup
                ? t('devpacks.overview.cleanupAutoSummary', { keepCount })
                : t('devpacks.overview.cleanupManualSummary', { keepCount })
            }}
          </span>
          <div class="inline-actions">
            <NTooltip :disabled="candidates.length > 0">
              <template #trigger>
                <span class="trigger-wrap">
                  <NButton size="small" :disabled="cleanupDisabled" @click="openCleanupDialog">
                    {{ t('devpacks.actions.cleanup') }}
                  </NButton>
                </span>
              </template>
              {{ t('devpacks.overview.cleanupEmptyTooltip', { keepCount }) }}
            </NTooltip>
            <NButton
              text
              size="small"
              @click="void router.push({ name: 'settings', query: { tab: 'tools' } })"
            >
              {{ t('devpacks.actions.cleanupSettings') }}
            </NButton>
          </div>
        </div>
      </div>
    </NCard>

    <NCard size="small" :title="t('devpacks.overview.defaultCardTitle')">
      <InfoRows>
        <InfoRow
          :label="t('devpacks.overview.defaultVersion')"
          :hint="current && !current.explicit ? t('devpacks.overview.autoDesc') : undefined"
        >
          <template v-if="current">
            <span class="version">{{ current.version }}</span>
            <NButton
              v-if="current.explicit"
              text
              size="small"
              :disabled="busy"
              @click="emit('resetDefault')"
            >
              {{ t('devpacks.actions.resetDefault') }}
            </NButton>
            <NTag v-else size="small" :bordered="false">{{ t('devpacks.overview.auto') }}</NTag>
          </template>
          <span v-else class="muted">{{ t('devpacks.overview.noDefault') }}</span>
        </InfoRow>

        <InfoRow :label="t('devpacks.launchArgs.label')" :hint="t('devpacks.launchArgs.hint')">
          <LaunchArgsField
            :value="overview.launchArgs"
            :busy="busy"
            @save="emit('saveArgs', $event)"
          />
        </InfoRow>
      </InfoRows>
    </NCard>

    <NCard size="small" :title="t('devpacks.overview.sourcesCardTitle')">
      <div class="sources">
        <div class="source-block">
          <div class="source-block__head">
            <span class="source-block__label">{{ t('devpacks.overview.mcstudio') }}</span>
            <div class="inline-actions">
              <NTag v-if="mcstudio" size="small" :bordered="false">
                {{ t('devpacks.overview.mcstudioReadonly') }}
              </NTag>
              <NTag
                v-if="mcstudio && !mcstudio.present"
                size="small"
                type="warning"
                :bordered="false"
              >
                {{ t('devpacks.overview.notDownloaded') }}
              </NTag>
              <HelpTip
                v-if="mcstudio"
                :text="t(`devpacks.overview.detectedBy.${mcstudio.detectedBy}`)"
              />
            </div>
          </div>
          <div v-if="mcstudio" class="path-box">
            <MarqueeText class="path-box__text" :text="mcstudio.path" :title="mcstudio.path" />
          </div>
          <span v-else class="muted">{{ t('devpacks.overview.mcstudioMissing') }}</span>
          <div class="actions">
            <NButton size="small" :disabled="!overview.studioAvailable" @click="emit('openStudio')">
              {{ t('devpacks.actions.openStudio') }}
            </NButton>
          </div>
        </div>

        <div class="source-block source-block--divided">
          <div class="source-block__head">
            <span class="source-block__label">{{ t('devpacks.overview.userDirs') }}</span>
          </div>
          <ul v-if="custom.length" class="dirs">
            <li v-for="dir in custom" :key="dir.path" class="dir-item">
              <div class="path-box">
                <MarqueeText class="path-box__text" :text="dir.path" :title="dir.path" />
              </div>
              <div class="dir-item__footer">
                <NTag v-if="!dir.present" size="small" type="warning" :bordered="false">
                  {{ t('devpacks.overview.dirMissing') }}
                </NTag>
                <NButton size="small" :disabled="busy" @click="emit('removeDir', dir.path)">
                  {{ t('devpacks.actions.removeDir') }}
                </NButton>
              </div>
            </li>
          </ul>
          <span v-else class="muted">{{ t('devpacks.overview.noUserDirs') }}</span>
        </div>
      </div>
    </NCard>

    <DevPackCleanupDialog
      :show="showCleanup"
      :preview="cleanupPreview"
      :cleaning="cleaning"
      @close="showCleanup = false"
      @confirm="handleConfirmCleanup"
    />
  </div>
</template>

<style scoped>
.sections,
.storage-body,
.sources {
  display: grid;
  gap: var(--nw-sp-3);
  min-width: 0;
}

.sections {
  gap: var(--nw-sp-4);
}

.source-block {
  display: grid;
  gap: var(--nw-sp-2);
  min-width: 0;
}

.source-block--divided,
.cleanup-row {
  padding-top: var(--nw-sp-3);
  border-top: 1px solid var(--nw-border);
}

.source-block__head,
.cleanup-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--nw-sp-2);
  min-width: 0;
}

.source-block__label {
  font-size: var(--nw-fs-sm);
  font-weight: 500;
  color: var(--nw-text-2);
}

.path-box {
  display: flex;
  align-items: center;
  min-width: 0;
  padding: var(--nw-sp-2) var(--nw-sp-3);
  border: 1px solid var(--nw-border);
  border-radius: var(--nw-radius-sm);
  background: var(--nw-bg-panel);
}

.path-box__text {
  flex: 1 1 auto;
  min-width: 0;
  font-family: var(--nw-mono);
  font-size: var(--nw-fs-sm);
  color: var(--nw-text-2);
}

.actions,
.dir-item__footer,
.inline-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--nw-sp-2);
  min-width: 0;
}

.version {
  font-family: var(--nw-mono);
  font-weight: 600;
  color: var(--nw-text);
}

.summary {
  color: var(--nw-text-2);
  font-size: var(--nw-fs-sm);
}

.trigger-wrap {
  display: inline-flex;
}

.muted {
  color: var(--nw-text-3);
  font-size: var(--nw-fs-sm);
}

.dirs {
  display: grid;
  gap: var(--nw-sp-2);
  min-width: 0;
  margin: 0;
  padding: 0;
  list-style: none;
}

.dir-item {
  display: grid;
  gap: var(--nw-sp-2);
  min-width: 0;
}
</style>
