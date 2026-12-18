<script setup lang="ts">
/** 常见问题（docs/internal/platform/features/feedback-messages.md §6.1）：分类折叠、关键词搜索与跳转、详情。 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { NButton } from 'naive-ui'
import { ChevronDown, ChevronRight, ChevronUp } from 'lucide-vue-next'
import AsyncReveal from '../../../components/base/AsyncReveal.vue'
import EmptyState from '../../../components/base/EmptyState.vue'
import SearchInput from '../../../components/base/SearchInput.vue'
import { useLoader } from '../../../composables/use-request'
import { collapseTransition } from '../../../lib/collapse-transition'
import { useFaqSearch } from '../composables/use-faq-search'
import { messagesApi } from '../messages-api'
import RichTextBlock from './RichTextBlock.vue'

const emit = defineEmits<{ feedback: [] }>()
const { t } = useI18n()
const faq = useLoader(() => messagesApi.faq())
const categories = computed(() => faq.data.value ?? [])
const s = useFaqSearch(categories)

const JUMP_KEYS: Readonly<Record<string, number>> = { Enter: 1, ArrowDown: 1, ArrowUp: -1 }
const isExpanded = (id: string): boolean => s.expanded.value.includes(id)

function toggleCategory(id: string): void {
  s.expanded.value = isExpanded(id)
    ? s.expanded.value.filter((item) => item !== id)
    : [...s.expanded.value, id]
}

function onKey(event: KeyboardEvent): void {
  const delta = JUMP_KEYS[event.key]
  if (!delta) return
  event.preventDefault()
  s.jump(delta)
}

// 在 setup 中开始读取，首帧即处于加载状态
void faq.load()
</script>

<template>
  <div class="faq">
    <div class="faq__search">
      <SearchInput
        v-model:value="s.keyword.value"
        size="small"
        :placeholder="t('community.support.faq.search')"
        @keydown="onKey"
      />
      <template v-if="s.keyword.value.trim()">
        <span class="faq__count">{{
          t('community.support.faq.hits', {
            current: s.matches.value.length ? s.cursor.value + 1 : 0,
            total: s.matches.value.length
          })
        }}</span>
        <NButton size="tiny" quaternary @click="s.jump(-1)"><ChevronUp :size="14" /></NButton>
        <NButton size="tiny" quaternary @click="s.jump(1)"><ChevronDown :size="14" /></NButton>
      </template>
    </div>
    <AsyncReveal :ready="!(faq.loading.value && !faq.data.value)">
      <EmptyState v-if="!categories.length" :title="t('community.support.faq.empty')" />
      <div v-else class="faq__body">
        <div class="faq__tree">
          <section v-for="c in categories" :key="c.id" class="faq__group">
            <button
              type="button"
              class="faq__group-head"
              :aria-expanded="isExpanded(c.id)"
              @click="toggleCategory(c.id)"
            >
              <ChevronRight
                :size="15"
                class="faq__chevron"
                :class="{ 'is-open': isExpanded(c.id) }"
              />
              <span>{{ c.name }}</span>
            </button>
            <Transition name="nw-collapse" v-bind="collapseTransition">
              <div v-if="isExpanded(c.id)" class="faq__group-body">
                <button
                  v-for="(q, i) in c.questions"
                  :key="q.id"
                  type="button"
                  class="faq__q nw-rise"
                  :class="{ 'is-active': q.id === s.selectedId.value }"
                  :style="{ '--i': i }"
                  @click="s.select(c.id, q.id)"
                >
                  {{ q.title }}
                </button>
              </div>
            </Transition>
          </section>
        </div>
        <div class="faq__detail">
          <Transition name="nw-page" mode="out-in">
            <article v-if="s.selected.value" :key="s.selected.value.id">
              <h3 class="faq__title">{{ s.selected.value.title }}</h3>
              <RichTextBlock
                :body="s.selected.value.body"
                :highlight="s.keyword.value"
                @link="messagesApi.openExternal"
              />
            </article>
            <EmptyState
              v-else
              key="welcome"
              :title="t('community.support.faq.welcome')"
              :description="t('community.support.faq.welcomeDesc')"
            />
          </Transition>
        </div>
      </div>
    </AsyncReveal>
    <div class="faq__footer">
      <NButton type="primary" @click="emit('feedback')">{{
        t('community.support.faq.other')
      }}</NButton>
    </div>
  </div>
</template>

<style scoped>
.faq {
  display: grid;
  gap: var(--nw-sp-3);
}

.faq__search {
  display: flex;
  align-items: center;
  gap: var(--nw-sp-2);
  max-width: 520px;
}

.faq__count {
  flex: none;
  font-size: var(--nw-fs-sm);
  color: var(--nw-text-3);
}

.faq__body {
  display: grid;
  grid-template-columns: minmax(220px, 300px) minmax(0, 1fr);
  gap: var(--nw-sp-4);
  min-height: 360px;
}

.faq__tree {
  align-self: start;
}

.faq__group + .faq__group {
  border-top: 1px solid var(--nw-border);
}

.faq__group-head {
  display: flex;
  align-items: center;
  gap: var(--nw-sp-2);
  width: 100%;
  padding: var(--nw-sp-2) 0;
  border: 0;
  background: transparent;
  color: var(--nw-text);
  font: inherit;
  font-weight: 500;
  text-align: left;
  cursor: pointer;
}

.faq__chevron {
  flex: none;
  color: var(--nw-text-3);
  transition: transform var(--nw-dur) var(--nw-ease);
}

.faq__chevron.is-open {
  transform: rotate(90deg);
}

.faq__group-body {
  padding: 0 0 var(--nw-sp-2) var(--nw-sp-3);
}

.faq__q {
  display: block;
  width: 100%;
  padding: var(--nw-sp-1) var(--nw-sp-2);
  border: 0;
  border-radius: var(--nw-radius-sm);
  background: transparent;
  color: var(--nw-text-2);
  font: inherit;
  text-align: left;
  cursor: pointer;
  transition:
    background-color var(--nw-dur) var(--nw-ease),
    color var(--nw-dur) var(--nw-ease);
}

.faq__q:hover {
  background: var(--nw-bg-raised);
  color: var(--nw-text);
}

.faq__q.is-active {
  background: var(--nw-primary-soft);
  color: var(--nw-text);
}

.faq__detail {
  padding: var(--nw-sp-4);
  border-radius: var(--nw-radius-md);
  background: var(--nw-bg-raised);
}

.faq__title {
  margin: 0 0 var(--nw-sp-3);
  font-size: var(--nw-fs-md);
  font-weight: 600;
}

.faq__footer {
  display: flex;
  justify-content: center;
}
</style>
