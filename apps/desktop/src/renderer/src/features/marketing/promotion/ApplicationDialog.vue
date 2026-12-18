<script setup lang="ts">
/**
 * 推广位申请与竞拍表单，字段与网页端一致（docs/internal/platform/features/promotion.md §3）。
 * 竞拍分两步：填写资源信息、出价竞拍。
 */
import { computed, ref, toRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import {
  NButton,
  NForm,
  NFormItem,
  NInput,
  NInputNumber,
  NSelect,
  NStep,
  NSteps,
  useMessage
} from 'naive-ui'
import type {
  PromotionContentCategory,
  PromotionOverview
} from '../../../../../shared/dto/marketing'
import ImageField from '../../../components/domain/ImageField.vue'
import RichEditor from '../../../components/domain/rich/RichEditor.vue'
import { useRequest } from '../../../composables/use-request'
import { formatDate } from '../../../lib/date-format'
import { periodOf } from './calendar-rules'
import { promotionApi } from './promotion-api'
import {
  isPush,
  PUSH_CONTENT_MAX,
  PUSH_TITLE_MAX,
  useApplicationForm,
  type ApplicationTarget
} from './use-application-form'
import AppDialog from '../../../components/base/AppDialog.vue'
import { templateForm, useTemplates } from './use-templates'

const props = defineProps<{
  target: ApplicationTarget | null
  overview: PromotionOverview
}>()
const emit = defineEmits<{ close: []; done: []; history: [positionId: string] }>()
const { t } = useI18n()
const message = useMessage()
const { run } = useRequest()
const uploadRichImage = async () =>
  (await run(() => promotionApi.uploadRichImage()))?.previewUrl || undefined

const auctionPosition = computed(() =>
  props.overview.positions.find((p) => p.id === props.target?.slot.auctionPositionId)
)
const bidRange = computed(() => {
  const p = auctionPosition.value
  return p && p.startingPrice !== null && p.endingPrice !== null
    ? { min: p.startingPrice, max: p.endingPrice }
    : null
})
const f = useApplicationForm(toRef(props, 'target'), {
  applyTip: computed(() => props.overview.applyTip),
  bidRange,
  onDone: () => emit('done')
})
const form = f.form
const step = ref(1)
const slot = computed(() => props.target?.slot)
const auction = computed(() => props.target?.mode === 'auction')
const push = computed(() => isPush(slot.value))
const image = computed(() => slot.value?.image ?? null)

const title = computed(() => {
  const s = slot.value
  if (!s) return ''
  const name = t(`marketing.promotion.titles.${s.key}`)
  return t(auction.value ? 'marketing.promotion.titleAuction' : 'marketing.promotion.titleApply', {
    name
  })
})
const period = computed(() => {
  const target = props.target
  if (!target) return ''
  const p = periodOf(target.slot.key, target.weekStart)
  return t('marketing.promotion.form.periodValue', {
    from: formatDate(p.from),
    to: formatDate(p.to)
  })
})
const categoryOptions = computed(() =>
  (slot.value?.categories ?? []).map((c) => ({
    label: t(`marketing.promotion.categories.${c}`),
    value: c
  }))
)
const itemOptions = computed(() => {
  const list = f.items.value.map((i) => ({
    label: i.rejectReason ? `${i.itemName} (${i.rejectReason})` : i.itemName,
    value: i.itemId,
    disabled: Boolean(i.rejectReason)
  }))
  // 修改申请时，原作品可能不在搜索结果里
  const kept = form.itemId && !list.some((o) => o.value === form.itemId)
  return kept ? [{ label: form.itemName, value: form.itemId, disabled: false }, ...list] : list
})
const bidInvalid = computed(() => {
  const range = bidRange.value
  return form.bid !== null && range !== null && (form.bid < range.min || form.bid > range.max)
})

const upload = (bytes: Uint8Array, fileName: string) => {
  const size = image.value
  return size
    ? run(() =>
        promotionApi.uploadImage({ bytes, fileName, width: size.width, height: size.height })
      )
    : Promise.resolve(undefined)
}
const pickItem = (id: string) => f.pickItem(f.items.value.find((i) => i.itemId === id))

const templates = useTemplates(toRef(props, 'target'))
const template = ref<string | null>(null)
const templateOptions = computed(() =>
  templates.usable.value.map((row) => {
    const slotName = props.overview.slots.some((s) => s.key === row.slot)
      ? t(`marketing.promotion.slots.${row.slot}`)
      : ''
    const parts = [row.itemName, slotName, formatDate(row.appliedAt)].filter(Boolean)
    return { label: parts.join(' · '), value: row.id }
  })
)

function applyTemplate(id: string | null): void {
  template.value = id
  const row = templates.usable.value.find((r) => r.id === id)
  const s = slot.value
  if (!row || !s) return
  Object.assign(
    form,
    templateForm(row, { slot: s, form: { ...form }, slots: props.overview.slots })
  )
  if (form.category) void f.search('')
  message.success(t('marketing.promotion.form.templateApplied'))
}
const next = () => f.checkFirst() && (step.value = 2)

watch(
  () => props.target,
  (value) => {
    step.value = 1
    template.value = null
    if (value) f.reset()
  }
)
</script>

<template>
  <AppDialog
    :show="target !== null"
    :title="title"
    size="lg"
    :mask-closable="false"
    @close="emit('close')"
  >
    <NSteps v-if="auction" :current="step" size="small" class="steps">
      <NStep :title="t('marketing.promotion.form.stepFill')" />
      <NStep :title="t('marketing.promotion.form.stepBid')" />
    </NSteps>
    <Transition name="nw-fade" mode="out-in">
      <NForm
        v-if="step === 1"
        key="fill"
        label-placement="left"
        label-width="160"
        size="small"
        :show-feedback="false"
        class="form"
      >
        <NFormItem v-if="templates.enabled.value" :label="t('marketing.promotion.form.template')">
          <NSelect
            :value="template"
            :options="templateOptions"
            :loading="templates.loading.value"
            :placeholder="
              templateOptions.length || templates.loading.value
                ? t('marketing.promotion.form.templatePlaceholder')
                : t('marketing.promotion.form.templateEmpty')
            "
            :disabled="!templateOptions.length"
            clearable
            filterable
            @update:value="applyTemplate"
          />
        </NFormItem>
        <NFormItem :label="t('marketing.promotion.form.period')">
          <div class="period">
            <span>{{ period }}</span>
            <NButton
              v-if="overview.tutorialUrl"
              size="small"
              @click="promotionApi.openExternal(overview.tutorialUrl)"
              >{{ t('marketing.common.rules') }}</NButton
            >
          </div>
        </NFormItem>
        <NFormItem :label="t('marketing.promotion.form.category')" required>
          <NSelect
            :value="form.category"
            :options="categoryOptions"
            :placeholder="t('marketing.promotion.form.categoryPlaceholder')"
            @update:value="(v: PromotionContentCategory) => f.pickCategory(v)"
          />
        </NFormItem>
        <NFormItem :label="t('marketing.promotion.form.item')" required>
          <div class="stack">
            <NSelect
              :value="form.itemId || null"
              :options="itemOptions"
              :loading="f.searching.value"
              :disabled="!form.category"
              :placeholder="t('marketing.promotion.form.itemPlaceholder')"
              filterable
              remote
              @search="f.search"
              @update:value="pickItem"
            />
          </div>
        </NFormItem>
        <template v-if="!push">
          <NFormItem :label="t('marketing.promotion.form.activity')" required>
            <RichEditor
              v-model:html="form.activity"
              compact
              :placeholder="t('marketing.promotion.form.inputPlaceholder')"
              :upload-image="uploadRichImage"
            />
          </NFormItem>
          <NFormItem :label="t('marketing.promotion.form.feature')" required>
            <RichEditor
              v-model:html="form.feature"
              compact
              :placeholder="t('marketing.promotion.form.inputPlaceholder')"
              :upload-image="uploadRichImage"
            />
          </NFormItem>
          <NFormItem :label="t('marketing.promotion.form.update')" required>
            <RichEditor
              v-model:html="form.update"
              compact
              :placeholder="t('marketing.promotion.form.inputPlaceholder')"
              :upload-image="uploadRichImage"
            />
          </NFormItem>
          <NFormItem :label="t('marketing.promotion.form.extra')">
            <NInput
              v-model:value="form.extra"
              type="textarea"
              :autosize="{ minRows: 2, maxRows: 5 }"
            />
          </NFormItem>
        </template>
        <template v-else>
          <NFormItem :label="t('marketing.promotion.form.pushTitle')" required>
            <NInput
              v-model:value="form.pushTitle"
              :maxlength="PUSH_TITLE_MAX"
              show-count
              :placeholder="t('marketing.promotion.form.inputPlaceholder')"
            />
          </NFormItem>
          <NFormItem :label="t('marketing.promotion.form.pushContent')" required>
            <NInput
              v-model:value="form.pushContent"
              type="textarea"
              :rows="4"
              :maxlength="PUSH_CONTENT_MAX"
              show-count
              :placeholder="t('marketing.promotion.form.inputPlaceholder')"
            />
          </NFormItem>
        </template>
        <NFormItem
          v-if="image"
          :label="t('marketing.promotion.form.upload', { name: f.imageLabel.value })"
          required
        >
          <ImageField
            v-model:url="form.imageUrl"
            v-model:name="form.imageName"
            :width="image.width"
            :height="image.height"
            :max-bytes="image.maxBytes"
            :upload="upload"
          />
        </NFormItem>
      </NForm>
      <div v-else key="bid" class="bid">
        <NForm label-placement="left" label-width="100" size="small">
          <NFormItem :label="t('marketing.promotion.form.period')" :show-feedback="false">
            <div class="period">
              <span>{{ period }}</span>
              <NButton
                size="small"
                @click="slot?.auctionPositionId && emit('history', slot.auctionPositionId)"
                >{{ t('marketing.promotion.actions.history') }}</NButton
              >
            </div>
          </NFormItem>
          <NFormItem
            :label="t('marketing.promotion.form.bid')"
            :validation-status="bidInvalid ? 'error' : undefined"
            :feedback="
              bidInvalid && bidRange ? t('marketing.promotion.form.bidRange', bidRange) : ''
            "
          >
            <NInputNumber
              v-model:value="form.bid"
              :precision="0"
              :min="0"
              :show-button="false"
              :placeholder="t('marketing.promotion.form.bidPlaceholder')"
              class="bid__input"
            />
          </NFormItem>
        </NForm>
        <div class="note">
          <p class="note__deposit">
            {{ t('marketing.promotion.form.depositPaid', { amount: overview.deposit.amount }) }}
          </p>
        </div>
      </div>
    </Transition>
    <template #action>
      <div class="actions">
        <NButton v-if="!auction" type="primary" :loading="f.submitting.value" @click="f.submit">{{
          t('marketing.common.submit')
        }}</NButton>
        <NButton v-else-if="step === 1" type="primary" @click="next">{{
          t('marketing.promotion.form.next')
        }}</NButton>
        <template v-else>
          <NButton @click="step = 1">{{ t('marketing.promotion.form.prev') }}</NButton>
          <NButton type="primary" :loading="f.submitting.value" @click="f.submit">{{
            t('marketing.promotion.form.confirmBid')
          }}</NButton>
        </template>
      </div>
    </template>
  </AppDialog>
</template>

<style scoped>
.steps {
  margin-bottom: var(--nw-sp-4);
}

.form {
  display: grid;
  gap: var(--nw-sp-3);
}

.period {
  display: flex;
  align-items: center;
  gap: var(--nw-sp-3);
  width: 100%;
}

.period .n-button {
  margin-left: auto;
}

.stack {
  display: grid;
  gap: var(--nw-sp-1);
  width: 100%;
}

.bid__input {
  width: 100%;
}

.note {
  margin-top: var(--nw-sp-2);
  padding: var(--nw-sp-3) var(--nw-sp-4);
  border-radius: var(--nw-radius-md);
  background: var(--nw-bg-panel);
}

.note h4 {
  margin: 0 0 var(--nw-sp-2);
}

.note p {
  margin: 0 0 var(--nw-sp-2);
  white-space: pre-wrap;
  color: var(--nw-text-2);
}

.note__deposit {
  font-weight: 600;
  color: var(--nw-warning) !important;
}

.actions {
  display: flex;
  justify-content: flex-end;
  gap: var(--nw-sp-2);
}
</style>
