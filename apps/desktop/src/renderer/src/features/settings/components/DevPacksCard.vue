<script setup lang="ts">
/** 设置 › 开发套件 › 开发包：自动检查更新、自动清理旧版本、保留数量与下载目录设置。 */
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { NAlert, NButton, NCard, NInputNumber, NSwitch, NTag } from 'naive-ui'
import CardTitle from '../../../components/base/CardTitle.vue'
import HelpTip from '../../../components/base/HelpTip.vue'
import InfoRow from '../../../components/base/InfoRow.vue'
import InfoRows from '../../../components/base/InfoRows.vue'
import { useRequest } from '../../../composables/use-request'
import { useDevPacksStore } from '../../../stores/devpacks.store'
import { useSettingsStore } from '../../../stores/settings.store'

const { t } = useI18n()
const router = useRouter()
const { run: call } = useRequest()
const devpacksStore = useDevPacksStore()
const settingsStore = useSettingsStore()
const busy = ref(false)

const devpackSettings = computed(
  () =>
    settingsStore.settings?.devpacks ?? {
      autoCheck: true,
      autoCleanup: false,
      keepCount: 3
    }
)
const overview = computed(() => devpacksStore.overview)
const supported = computed(() => overview.value?.supported ?? true)
const downloadDirPath = computed(() => overview.value?.downloadDir.path ?? null)
const isCustomDir = computed(() => overview.value?.downloadDir.custom ?? false)
const dirDisabled = computed(() => busy.value || devpacksStore.isDownloading || !supported.value)

function updateAutoCheck(value: boolean): void {
  void settingsStore.update({ devpacks: { autoCheck: value } })
}

function updateAutoCleanup(value: boolean): void {
  void settingsStore.update({ devpacks: { autoCleanup: value } })
}

function updateKeepCount(value: number | null): void {
  if (value === null) return
  const clamped = Math.min(20, Math.max(1, Math.round(value)))
  void settingsStore.update({ devpacks: { keepCount: clamped } })
}

async function chooseDownloadDir(): Promise<void> {
  busy.value = true
  try {
    await call(() => devpacksStore.chooseDownloadDir(), t('devpacks.messages.downloadDirChanged'))
  } finally {
    busy.value = false
  }
}

async function resetDownloadDir(): Promise<void> {
  busy.value = true
  try {
    await call(() => devpacksStore.resetDownloadDir(), t('devpacks.messages.downloadDirReset'))
  } finally {
    busy.value = false
  }
}

function openDownloadDir(): void {
  void call(() => devpacksStore.openDownloadDir())
}

async function checkUpdates(): Promise<void> {
  await call(() => devpacksStore.checkUpdates(), t('devpacks.messages.updatesChecked'))
}

onMounted(() => {
  if (!devpacksStore.overview) void devpacksStore.refresh()
})
</script>

<template>
  <NCard>
    <template #header>
      <CardTitle :title="t('settings.devpacks.title')" :help="t('settings.devpacks.help')" />
    </template>
    <template #header-extra>
      <NButton text size="small" @click="void router.push({ name: 'devpacks' })">
        {{ t('settings.devpacks.goToPage') }}
      </NButton>
    </template>

    <div class="body">
      <NAlert v-if="overview && !overview.supported" type="info" :show-icon="false">
        {{ t('settings.devpacks.unsupported') }}
      </NAlert>
      <InfoRows>
        <InfoRow :label="t('settings.devpacks.autoCheck')">
          <NSwitch
            size="small"
            :value="devpackSettings.autoCheck"
            :disabled="!supported"
            @update:value="updateAutoCheck"
          />
          <HelpTip :text="t('settings.devpacks.autoCheckHint')" />
        </InfoRow>

        <InfoRow :label="t('settings.devpacks.autoCleanup')">
          <NSwitch
            size="small"
            :value="devpackSettings.autoCleanup"
            :disabled="!supported"
            @update:value="updateAutoCleanup"
          />
          <HelpTip :text="t('settings.devpacks.autoCleanupHint')" />
        </InfoRow>

        <InfoRow :label="t('settings.devpacks.keepCount')">
          <NInputNumber
            size="small"
            class="keep-input"
            :min="1"
            :max="20"
            :step="1"
            :precision="0"
            :value="devpackSettings.keepCount"
            :disabled="!supported"
            @update:value="updateKeepCount"
          />
          <HelpTip :text="t('settings.devpacks.keepCountHint')" />
        </InfoRow>

        <InfoRow :label="t('settings.devpacks.downloadDir')" :path="downloadDirPath">
          <NTag v-if="downloadDirPath" size="small" :bordered="false">
            {{
              isCustomDir
                ? t('settings.devpacks.downloadDirCustom')
                : t('settings.devpacks.downloadDirDefault')
            }}
          </NTag>
        </InfoRow>
      </InfoRows>

      <div class="actions">
        <NButton
          size="small"
          :loading="devpacksStore.checkingUpdates"
          :disabled="!supported"
          @click="void checkUpdates()"
        >
          {{ t('devpacks.actions.checkUpdates') }}
        </NButton>
        <NButton size="small" :disabled="dirDisabled" @click="chooseDownloadDir">
          {{ t('settings.devpacks.changeDir') }}
        </NButton>
        <NButton v-if="isCustomDir" size="small" :disabled="dirDisabled" @click="resetDownloadDir">
          {{ t('settings.devpacks.resetDir') }}
        </NButton>
        <NButton size="small" :disabled="!supported" @click="openDownloadDir">
          {{ t('settings.devpacks.openDir') }}
        </NButton>
      </div>
    </div>
  </NCard>
</template>

<style scoped>
.body {
  display: grid;
  gap: var(--nw-sp-3);
}

.keep-input {
  width: 110px;
}

.actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--nw-sp-2);
}
</style>
