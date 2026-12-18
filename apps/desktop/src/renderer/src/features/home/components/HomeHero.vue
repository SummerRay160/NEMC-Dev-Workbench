<script setup lang="ts">
/** 首页顶部：头像、问候、等级与会话状态，右侧三个可点击的计数（在售、审核中、未读消息）。 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { NAvatar } from 'naive-ui'
import type { AccountView } from '../../../../../shared/dto/accounts'
import SessionStateTag from '../../../components/domain/SessionStateTag.vue'

export interface HeroCounter {
  readonly key: string
  readonly label: string
  readonly value: number | null
  readonly tone: string
}

const props = defineProps<{ account: AccountView | null; counters: readonly HeroCounter[] }>()
const emit = defineEmits<{ open: [key: string] }>()
const { t, locale } = useI18n()

const greeting = computed(() => {
  const h = new Date().getHours()
  const part = h < 11 ? 'morning' : h < 13 ? 'noon' : h < 18 ? 'afternoon' : 'evening'
  return t(`home.greeting.${part}`, { name: props.account?.name ?? '' })
})
const today = computed(() =>
  new Intl.DateTimeFormat(locale.value, { dateStyle: 'full' }).format(new Date())
)
</script>

<template>
  <section class="hero nw-grid-fade nw-rise">
    <div class="hero__who">
      <img v-if="account?.avatarUrl" :src="account.avatarUrl" alt="" class="hero__avatar" />
      <NAvatar v-else :size="56" class="hero__avatar">{{ account?.name.slice(0, 1) }}</NAvatar>
      <div class="hero__text">
        <h1 class="nw-silk-text">{{ greeting }}</h1>
        <div class="hero__meta">
          <span v-if="account?.developerLevel" class="hero__level">{{
            account.developerLevel
          }}</span>
          <SessionStateTag :session="account?.session ?? null" size="small" />
          <span>{{ today }}</span>
        </div>
      </div>
    </div>
    <div class="hero__counters">
      <button
        v-for="(c, i) in counters"
        :key="c.key"
        type="button"
        class="hero__counter nw-rise"
        :style="{ '--i': i + 1, '--tone': `var(--nw-${c.tone})` }"
        @click="emit('open', c.key)"
      >
        <b>{{ c.value ?? '—' }}</b>
        <span><i />{{ c.label }}</span>
      </button>
    </div>
  </section>
</template>

<style scoped>
.hero {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--nw-sp-5);
  padding: var(--nw-sp-5) var(--nw-sp-6);
  border: 1px solid var(--nw-border);
  border-radius: var(--nw-radius-lg);
  background:
    radial-gradient(460px 180px at 0% 0%, var(--nw-aurora-1), transparent 72%),
    radial-gradient(380px 180px at 100% 100%, var(--nw-aurora-2), transparent 74%),
    var(--nw-bg-raised);
}

.hero__who {
  position: relative;
  z-index: 1;
  display: flex;
  align-items: center;
  gap: var(--nw-sp-4);
  min-width: 0;
}

.hero__avatar {
  flex: none;
  width: 56px;
  height: 56px;
  border-radius: var(--nw-radius-lg);
  object-fit: cover;
  box-shadow: 0 0 0 2px var(--nw-primary-soft);
}

.hero__text {
  display: grid;
  gap: var(--nw-sp-2);
  min-width: 0;
}

.hero__text h1 {
  margin: 0;
  font-size: var(--nw-fs-xl);
  font-weight: 600;
}

.hero__meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--nw-sp-3);
  font-size: var(--nw-fs-sm);
  color: var(--nw-text-2);
}

.hero__level {
  color: var(--nw-primary-hover);
}

.hero__counters {
  position: relative;
  z-index: 1;
  display: flex;
  align-items: stretch;
}

/* 数字条：大号等宽数字，竖线分隔，悬停时整格浮起一层底色 */
.hero__counter {
  display: grid;
  justify-items: center;
  align-content: center;
  gap: var(--nw-sp-1);
  min-width: 96px;
  padding: var(--nw-sp-2) var(--nw-sp-4);
  border: 0;
  border-radius: var(--nw-radius-md);
  background: transparent;
  color: var(--nw-text-2);
  font: inherit;
  font-size: var(--nw-fs-sm);
  cursor: pointer;
  transition: background-color var(--nw-dur) var(--nw-ease);
}

.hero__counter + .hero__counter {
  position: relative;
}

.hero__counter + .hero__counter::before {
  content: '';
  position: absolute;
  left: 0;
  top: 20%;
  bottom: 20%;
  width: 1px;
  background: var(--nw-border-strong);
}

.hero__counter:hover {
  background: color-mix(in srgb, var(--nw-bg-strong) 55%, transparent);
}

.hero__counter b {
  font-family: var(--nw-mono);
  font-size: var(--nw-fs-display);
  font-weight: 600;
  line-height: 1.1;
  color: var(--nw-text);
  transition: color var(--nw-dur) var(--nw-ease);
}

.hero__counter:hover b {
  color: var(--tone);
}

.hero__counter span {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.hero__counter i {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--tone);
}
</style>
