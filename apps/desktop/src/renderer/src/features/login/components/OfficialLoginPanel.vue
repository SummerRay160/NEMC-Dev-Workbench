<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { NAlert, NButton, NCard, NStep, NSteps } from 'naive-ui'
import { ExternalLink, X } from 'lucide-vue-next'
import { useLogin } from '../composables/use-login'

const { t } = useI18n()
const { stage, official, cancel } = useLogin()

const STEPS = ['open', 'signIn', 'verify', 'done'] as const
const CURRENT = { idle: 1, waiting: 2, verifying: 3 } as const
const current = computed(() => CURRENT[stage.value])
const status = computed(() => (stage.value === 'idle' ? 'wait' : 'process'))
</script>

<template>
  <NCard :title="t('login.methods.official.title')">
    <div class="official">
      <NSteps :current="current" :status="status" size="small">
        <NStep
          v-for="step in STEPS"
          :key="step"
          :title="t(`login.official.steps.${step}`)"
          :description="t(`login.official.steps.${step}Desc`)"
        />
      </NSteps>
      <NAlert type="info" :show-icon="true">{{ t('login.official.notice') }}</NAlert>
    </div>
    <template #action>
      <Transition name="nw-fade" mode="out-in">
        <NButton v-if="stage === 'idle'" key="start" type="primary" @click="official">
          <template #icon><ExternalLink :size="16" /></template>
          {{ t('login.official.start') }}
        </NButton>
        <NButton v-else key="cancel" @click="cancel">
          <template #icon><X :size="16" /></template>
          {{ t('login.official.cancel') }}
        </NButton>
      </Transition>
    </template>
  </NCard>
</template>

<style scoped>
.official {
  display: grid;
  gap: var(--nw-sp-5);
}
</style>
