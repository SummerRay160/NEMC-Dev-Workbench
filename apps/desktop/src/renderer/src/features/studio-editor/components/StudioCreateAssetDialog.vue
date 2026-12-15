<script setup lang="ts">
/** 新建资产二级向导弹窗：复用 AppDialog 与全局过渡动效，第 1 步选模板与查看说明，第 2 步命名创建。 */
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { NButton, NInput, NTag } from 'naive-ui'
import { Search } from 'lucide-vue-next'
import AppDialog from '../../../components/base/AppDialog.vue'
import MarqueeText from '../../../components/base/MarqueeText.vue'
import {
  CREATE_ASSET_CATEGORIES,
  CREATE_ASSET_ICONS,
  CREATE_ASSET_TEMPLATES,
  DEFAULT_ASSET_TEMPLATE,
  type CreateAssetCategory,
  type CreateAssetTemplateItem
} from './create-asset-templates'
import StudioCreateAssetStep2 from './StudioCreateAssetStep2.vue'

const props = defineProps<{
  readonly show: boolean
  readonly busy: boolean
  readonly canCreateUi: boolean
}>()

const emit = defineEmits<{
  'update:show': [value: boolean]
  submit: [
    payload: {
      readonly template: CreateAssetTemplateItem
      readonly fileName: string
      readonly namespace: string
    }
  ]
}>()

const { t } = useI18n()
const step = ref<1 | 2>(1)
const stepDir = ref<'next' | 'prev'>('next')
const activeCategory = ref<CreateAssetCategory>('featured')
const query = ref('')
const selectedId = ref<CreateAssetTemplateItem['id']>('ui_panel')
const fileName = ref('')
const namespace = ref('')
const nsEdited = ref(false)

watch(
  () => props.show,
  (open) => {
    if (!open) return
    step.value = 1
    stepDir.value = 'next'
    query.value = ''
    fileName.value = ''
    namespace.value = ''
    nsEdited.value = false
  }
)

watch(fileName, (val) => {
  if (!nsEdited.value) namespace.value = val.trim()
})

const filteredTemplates = computed(() => {
  const q = query.value.trim().toLowerCase()
  return CREATE_ASSET_TEMPLATES.filter((item) => {
    if (!q && !item.categories.includes(activeCategory.value)) return false
    if (!q) return true
    const hay = `${t(item.titleKey)} ${t(item.summaryKey)} ${t(item.descKey)}`.toLowerCase()
    return hay.includes(q)
  })
})

const activeTemplate = computed(
  () =>
    filteredTemplates.value.find((i) => i.id === selectedId.value) ??
    filteredTemplates.value[0] ??
    DEFAULT_ASSET_TEMPLATE
)

watch(filteredTemplates, (list) => {
  const first = list[0]
  if (first && !list.some((i) => i.id === selectedId.value)) {
    selectedId.value = first.id
  }
})

const canSubmit = computed(() => {
  if (!fileName.value.trim()) return false
  return !(activeTemplate.value.isUi && !props.canCreateUi)
})

function goStep(next: 1 | 2): void {
  stepDir.value = next > step.value ? 'next' : 'prev'
  step.value = next
}

function selectCategory(id: CreateAssetCategory): void {
  activeCategory.value = id
  query.value = ''
}

function updateNamespace(val: string): void {
  nsEdited.value = true
  namespace.value = val
}

function submit(): void {
  if (!canSubmit.value) return
  const clean = fileName.value.trim()
  emit('submit', {
    template: activeTemplate.value,
    fileName: clean,
    namespace: namespace.value.trim() || clean
  })
}
</script>

<template>
  <AppDialog
    :show="show"
    size="lg"
    :title="t('studioEditor.createWizard.title')"
    :mask-closable="false"
    @close="emit('update:show', false)"
  >
    <div class="wizard__steps">
      <span class="step-pill" :class="{ 'step-pill--active': step === 1 }">
        {{ t('studioEditor.createWizard.stepSelect') }}
      </span>
      <span class="step-pill__line" :class="{ 'step-pill__line--done': step === 2 }" />
      <span class="step-pill" :class="{ 'step-pill--active': step === 2 }">
        {{ t('studioEditor.createWizard.stepConfig') }}
      </span>
    </div>

    <Transition :name="stepDir === 'next' ? 'nw-step-next' : 'nw-step-prev'" mode="out-in">
      <div v-if="step === 1" key="step1" class="wizard__select">
        <NInput
          v-model:value="query"
          size="small"
          clearable
          :placeholder="t('studioEditor.createWizard.search')"
        >
          <template #prefix><Search :size="14" /></template>
        </NInput>

        <div class="wizard__grid">
          <aside class="wizard__cats">
            <button
              v-for="cat in CREATE_ASSET_CATEGORIES"
              :key="cat.id"
              type="button"
              class="cat-btn"
              :class="{ 'cat-btn--active': activeCategory === cat.id && !query.trim() }"
              @click="selectCategory(cat.id)"
            >
              {{ t(cat.labelKey) }}
            </button>
          </aside>

          <Transition name="nw-reveal" mode="out-in">
            <div :key="`${activeCategory}:${query}`" class="wizard__list">
              <button
                v-for="(item, idx) in filteredTemplates"
                :key="item.id"
                type="button"
                class="tpl-card nw-rise"
                :style="{ '--i': idx }"
                :class="{ 'tpl-card--active': activeTemplate.id === item.id }"
                @click="selectedId = item.id"
                @dblclick="goStep(2)"
              >
                <component :is="CREATE_ASSET_ICONS[item.icon]" :size="18" class="tpl-card__ico" />
                <div class="tpl-card__body">
                  <MarqueeText class="tpl-card__title" :text="t(item.titleKey)" />
                  <MarqueeText class="tpl-card__sub" :text="t(item.summaryKey)" />
                </div>
              </button>
              <p v-if="filteredTemplates.length === 0" class="wizard__empty">
                {{ t('studioEditor.createWizard.empty') }}
              </p>
            </div>
          </Transition>

          <Transition name="nw-reveal" mode="out-in">
            <section :key="activeTemplate.id" class="wizard__detail">
              <div class="detail__head">
                <h4>{{ t(activeTemplate.titleKey) }}</h4>
                <NTag size="small" :bordered="false">{{ activeTemplate.ext }}</NTag>
              </div>
              <p class="detail__desc">{{ t(activeTemplate.descKey) }}</p>
              <div class="detail__meta">
                <span>{{ t('studioEditor.createWizard.outputHint') }}</span>
                <code>{{ activeTemplate.dirHint }}</code>
              </div>
            </section>
          </Transition>
        </div>
      </div>

      <StudioCreateAssetStep2
        v-else
        key="step2"
        :template="activeTemplate"
        :icon="CREATE_ASSET_ICONS[activeTemplate.icon]"
        :file-name="fileName"
        :namespace="namespace"
        @update:file-name="(v) => (fileName = v)"
        @update:namespace="updateNamespace"
        @submit="submit"
      />
    </Transition>

    <template #action>
      <div class="wizard__footer">
        <NButton v-if="step === 2" size="small" @click="goStep(1)">
          {{ t('studioEditor.createWizard.prev') }}
        </NButton>
        <div class="wizard__spacer" />
        <NButton size="small" @click="emit('update:show', false)">
          {{ t('studioEditor.createWizard.cancel') }}
        </NButton>
        <NButton
          v-if="step === 1"
          size="small"
          type="primary"
          :disabled="filteredTemplates.length === 0"
          @click="goStep(2)"
        >
          {{ t('studioEditor.createWizard.next') }}
        </NButton>
        <NButton
          v-else
          size="small"
          type="primary"
          :loading="busy"
          :disabled="!canSubmit"
          @click="submit"
        >
          {{ t('studioEditor.createWizard.create') }}
        </NButton>
      </div>
    </template>
  </AppDialog>
</template>

<style scoped>
.wizard__steps {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: var(--nw-sp-3);
}
.step-pill {
  font-size: var(--nw-fs-xs);
  color: var(--nw-text-3);
  padding: 2px 10px;
  border-radius: 999px;
  background: var(--nw-bg-raised);
  white-space: nowrap;
  transition:
    background-color var(--nw-dur) var(--nw-ease),
    color var(--nw-dur) var(--nw-ease);
}
.step-pill--active {
  color: var(--nw-text);
  background: color-mix(in srgb, var(--nw-primary) 24%, var(--nw-bg-raised));
  font-weight: 600;
}
.step-pill__line {
  flex: 1;
  height: 1px;
  background: var(--nw-border);
  transition: background-color var(--nw-dur) var(--nw-ease);
}
.step-pill__line--done {
  background: color-mix(in srgb, var(--nw-primary) 55%, var(--nw-border));
}
.wizard__select,
.wizard__list,
.tpl-card__body,
.wizard__detail,
.detail__meta {
  display: flex;
  flex-direction: column;
}
.wizard__select {
  gap: var(--nw-sp-3);
}
.wizard__grid {
  display: grid;
  grid-template-columns: 104px minmax(0, 1.15fr) minmax(0, 1fr);
  gap: var(--nw-sp-3);
  min-height: 280px;
}
.wizard__cats {
  display: flex;
  flex-direction: column;
  gap: 4px;
  border-right: 1px solid var(--nw-border);
  padding-right: var(--nw-sp-2);
}
.cat-btn,
.tpl-card {
  border-radius: var(--nw-radius-sm);
  text-align: left;
  cursor: pointer;
  transition:
    border-color var(--nw-dur-fast) var(--nw-ease),
    background-color var(--nw-dur-fast) var(--nw-ease),
    color var(--nw-dur-fast) var(--nw-ease),
    transform var(--nw-dur-fast) var(--nw-ease);
}
.cat-btn {
  border: 0;
  background: transparent;
  color: var(--nw-text-2);
  font-size: var(--nw-fs-xs);
  padding: 7px 10px;
  white-space: nowrap;
}
.cat-btn:hover {
  background: var(--nw-bg-raised);
  color: var(--nw-text);
}
.cat-btn:active {
  transform: scale(0.98);
}
.cat-btn--active {
  background: color-mix(in srgb, var(--nw-primary) 16%, transparent);
  color: var(--nw-primary);
  font-weight: 600;
}
.wizard__list {
  gap: 6px;
  overflow-y: auto;
}
.tpl-card {
  border: 1px solid var(--nw-border);
  background: var(--nw-bg-raised);
  padding: 10px 12px;
  display: flex;
  align-items: center;
  gap: 10px;
  color: var(--nw-text);
}
.tpl-card:hover {
  border-color: var(--nw-border-strong);
  transform: translateY(-1px);
}
.tpl-card:active {
  transform: scale(0.99);
}
.tpl-card--active {
  border-color: var(--nw-primary);
  background: color-mix(in srgb, var(--nw-primary) 12%, var(--nw-bg-raised));
}
.tpl-card__ico {
  color: var(--nw-primary);
  flex-shrink: 0;
}
.tpl-card__body {
  gap: 2px;
  min-width: 0;
  flex: 1;
}
.tpl-card__title {
  font-size: var(--nw-fs-sm);
  font-weight: 600;
}
.tpl-card__sub {
  font-size: var(--nw-fs-xs);
  color: var(--nw-text-3);
}
.wizard__detail {
  border-left: 1px solid var(--nw-border);
  padding-left: var(--nw-sp-3);
  gap: 10px;
}
.detail__head,
.wizard__footer {
  display: flex;
  align-items: center;
  gap: 8px;
}
.detail__head {
  justify-content: space-between;
}
.detail__head h4 {
  margin: 0;
  font-size: var(--nw-fs-sm);
}
.detail__desc {
  margin: 0;
  font-size: var(--nw-fs-xs);
  color: var(--nw-text-2);
  line-height: 1.6;
}
.detail__meta {
  margin-top: auto;
  gap: 4px;
  font-size: var(--nw-fs-xs);
  color: var(--nw-text-3);
}
.detail__meta code {
  font-family: var(--nw-mono);
  color: var(--nw-text-2);
  background: var(--nw-bg-raised);
  padding: 4px 8px;
  border-radius: var(--nw-radius-sm);
}
.wizard__empty {
  margin: 24px 0;
  text-align: center;
  font-size: var(--nw-fs-xs);
  color: var(--nw-text-3);
}
.wizard__spacer {
  flex: 1;
}
</style>
