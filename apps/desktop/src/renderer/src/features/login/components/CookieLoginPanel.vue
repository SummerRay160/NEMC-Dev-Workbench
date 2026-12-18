<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { NAlert, NButton, NCard, NFormItem, NInput, NTag } from 'naive-ui'
import { Check } from 'lucide-vue-next'
import {
  missingSessionCookies,
  parseCookieHeader,
  REQUIRED_SESSION_COOKIES
} from '@workbench/shared'
import { COOKIE_HEADER_MAX_LENGTH } from '../../../../../shared/dto/accounts'
import { useLogin } from '../composables/use-login'

const { t } = useI18n()
const { busy, withCookie } = useLogin()
const REQUIRED: readonly string[] = REQUIRED_SESSION_COOKIES
const INPUT_PROPS = { spellcheck: false, autocomplete: 'off' }

const text = ref('')
const parsed = computed(() => parseCookieHeader(text.value))
const names = computed(() => parsed.value.cookies.map((c) => c.name))
const missing = computed(() => (names.value.length ? missingSessionCookies(names.value) : []))
const canSubmit = computed(() => names.value.length > 0 && !missing.value.length && !busy.value)

async function submit(): Promise<void> {
  if (!canSubmit.value) return
  const header = text.value
  // 提交即清空，凭据不留在界面上
  text.value = ''
  await withCookie(header)
}
</script>

<template>
  <NCard :title="t('login.methods.cookie.title')">
    <div class="cookie">
      <NAlert type="warning" :show-icon="true">{{ t('login.cookie.warning') }}</NAlert>
      <NFormItem :label="t('login.cookie.label')" :feedback="t('login.cookie.help')">
        <NInput
          v-model:value="text"
          type="textarea"
          :placeholder="t('login.cookie.placeholder')"
          :autosize="{ minRows: 4, maxRows: 8 }"
          :maxlength="COOKIE_HEADER_MAX_LENGTH"
          :input-props="INPUT_PROPS"
        />
      </NFormItem>
      <NFormItem :label="t('login.cookie.recognized')" :show-feedback="false">
        <Transition name="nw-fade" mode="out-in">
          <div v-if="names.length" key="tags" class="cookie__names">
            <NTag
              v-for="name in names"
              :key="name"
              size="small"
              :bordered="false"
              :type="REQUIRED.includes(name) ? 'success' : 'default'"
              >{{ name }}</NTag
            >
            <NTag v-for="name in missing" :key="`missing-${name}`" size="small" type="error">{{
              t('login.cookie.missing', { name })
            }}</NTag>
            <span v-if="parsed.invalid" class="cookie__hint">{{
              t('login.cookie.skipped', { count: parsed.invalid })
            }}</span>
          </div>
          <span v-else key="empty" class="cookie__hint">{{ t('login.cookie.empty') }}</span>
        </Transition>
      </NFormItem>
    </div>
    <template #action>
      <NButton type="primary" :disabled="!canSubmit" :loading="busy" @click="submit">
        <template #icon><Check :size="16" /></template>
        {{ t('login.cookie.submit') }}
      </NButton>
    </template>
  </NCard>
</template>

<style scoped>
.cookie {
  display: grid;
  gap: var(--nw-sp-4);
}

.cookie__names {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--nw-sp-2);
}

.cookie__hint {
  font-size: var(--nw-fs-sm);
  color: var(--nw-text-3);
}
</style>
