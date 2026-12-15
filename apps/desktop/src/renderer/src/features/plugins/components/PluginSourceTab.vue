<script setup lang="ts">
/** 安装来源页签：支持 GitHub 仓库直连、本地插件包导入与本地开发目录侧载。 */
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { FolderCode, GitBranch, PackagePlus } from 'lucide-vue-next'
import { NButton, NInput } from 'naive-ui'

defineProps<{
  busy: boolean
}>()

const emit = defineEmits<{
  inspectGithub: [repo: string, tag: string | undefined]
  pickArchive: []
  pickDevDir: []
}>()

const { t } = useI18n()
const repoInput = ref('')
const tagInput = ref('')

function submitGithub(): void {
  const repo = repoInput.value.trim()
  if (!repo) return
  const tag = tagInput.value.trim()
  emit('inspectGithub', repo, tag || undefined)
}
</script>

<template>
  <div class="sources-grid">
    <section class="source-card nw-rise" :style="{ '--i': 0 }">
      <div class="source-card__head">
        <span class="source-card__badge is-primary">
          <GitBranch :size="16" />
        </span>
        <h3 class="source-card__title">{{ t('plugins.sources.github.title') }}</h3>
      </div>
      <p class="source-card__desc">{{ t('plugins.sources.github.desc') }}</p>
      <div class="source-card__fields">
        <NInput
          v-model:value="repoInput"
          size="small"
          :placeholder="t('plugins.sources.github.repoPlaceholder')"
          @keydown.enter="submitGithub"
        />
        <NInput
          v-model:value="tagInput"
          size="small"
          :placeholder="t('plugins.sources.github.tagPlaceholder')"
          @keydown.enter="submitGithub"
        />
      </div>
      <div class="source-card__foot">
        <NButton
          type="primary"
          size="small"
          :loading="busy"
          :disabled="!repoInput.trim()"
          @click="submitGithub"
        >
          {{ t('plugins.sources.github.action') }}
        </NButton>
      </div>
    </section>

    <section class="source-card nw-rise" :style="{ '--i': 1 }">
      <div class="source-card__head">
        <span class="source-card__badge is-info">
          <PackagePlus :size="16" />
        </span>
        <h3 class="source-card__title">{{ t('plugins.sources.archive.title') }}</h3>
      </div>
      <p class="source-card__desc">{{ t('plugins.sources.archive.desc') }}</p>
      <div class="source-card__foot">
        <NButton size="small" :loading="busy" @click="emit('pickArchive')">
          {{ t('plugins.sources.archive.action') }}
        </NButton>
      </div>
    </section>

    <section class="source-card nw-rise" :style="{ '--i': 2 }">
      <div class="source-card__head">
        <span class="source-card__badge is-warning">
          <FolderCode :size="16" />
        </span>
        <h3 class="source-card__title">{{ t('plugins.sources.devDir.title') }}</h3>
      </div>
      <p class="source-card__desc">{{ t('plugins.sources.devDir.desc') }}</p>
      <div class="source-card__foot">
        <NButton size="small" :loading="busy" @click="emit('pickDevDir')">
          {{ t('plugins.sources.devDir.action') }}
        </NButton>
      </div>
    </section>
  </div>
</template>

<style scoped>
.sources-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
  gap: var(--nw-sp-3);
}

.source-card {
  display: flex;
  flex-direction: column;
  gap: var(--nw-sp-3);
  padding: var(--nw-sp-4);
  border: 1px solid var(--nw-border);
  border-radius: var(--nw-radius-lg);
  background: var(--nw-bg-raised);
  transition: border-color var(--nw-dur) var(--nw-ease);
}

.source-card:hover {
  border-color: var(--nw-border-strong);
}

.source-card__head {
  display: flex;
  align-items: center;
  gap: var(--nw-sp-2);
}

.source-card__badge {
  display: inline-grid;
  place-items: center;
  width: 32px;
  height: 32px;
  border-radius: var(--nw-radius-md);
  flex: none;
}

.source-card__badge.is-primary {
  color: var(--nw-primary-hover);
  background: var(--nw-primary-soft);
}

.source-card__badge.is-info {
  color: var(--nw-info);
  background: var(--nw-info-soft);
}

.source-card__badge.is-warning {
  color: var(--nw-warning);
  background: var(--nw-warning-soft);
}

.source-card__title {
  margin: 0;
  font-size: var(--nw-fs-sm);
  font-weight: 600;
  color: var(--nw-text);
}

.source-card__desc {
  margin: 0;
  font-size: var(--nw-fs-xs);
  line-height: 1.55;
  color: var(--nw-text-2);
}

.source-card__fields {
  display: grid;
  gap: var(--nw-sp-2);
}

.source-card__foot {
  margin-top: auto;
  padding-top: var(--nw-sp-2);
  display: flex;
  justify-content: flex-end;
}
</style>
