<script setup lang="ts">
/** 游戏中心近期推荐：只能推荐电脑版网络游戏，新服填写特色情况，近期活动/更新填写更新内容。 */
import { computed, reactive, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { NButton, NForm, NFormItem, NInput, NSelect, useDialog, useMessage } from 'naive-ui'
import type {
  HotItemInput,
  PromotionApplicationView,
  PromotionContentItem,
  PromotionOverview
} from '../../../../../shared/dto/marketing'
import RichEditor from '../../../components/domain/rich/RichEditor.vue'
import { richEmpty } from '../../../components/domain/rich/rich-length'
import { useRequest } from '../../../composables/use-request'
import { formatDate } from '../../../lib/date-format'
import { periodOf } from './calendar-rules'
import { promotionApi } from './promotion-api'
import AppDialog from '../../../components/base/AppDialog.vue'

export interface HotItemTarget {
  weekStart: number
  editing?: PromotionApplicationView
}

const props = defineProps<{ target: HotItemTarget | null; overview: PromotionOverview }>()
const emit = defineEmits<{ close: []; done: [] }>()
const { t } = useI18n()
const dialog = useDialog()
const message = useMessage()
const { run } = useRequest()
const uploadRichImage = async () =>
  (await run(() => promotionApi.uploadRichImage()))?.previewUrl || undefined

const form = reactive({
  kind: null as HotItemInput['kind'] | null,
  itemId: '',
  itemName: '',
  feature: '',
  update: '',
  extra: ''
})
const EMPTY = { kind: null, itemId: '', itemName: '', feature: '', update: '', extra: '' }
// 新服申请的 position_id 为 12，近期活动/更新为 13
const fromRow = (row: PromotionApplicationView) => ({
  kind: row.positionId === '12' ? ('newGame' as const) : ('activity' as const),
  itemId: row.itemId,
  itemName: row.itemName,
  feature: row.featureHtml,
  update: row.updateHtml,
  extra: row.extra
})
const items = ref<PromotionContentItem[]>([])
const searching = ref(false)
const submitting = ref(false)
const kindOptions = computed(() => [
  { label: t('marketing.promotion.hotItem.newGame'), value: 'newGame' },
  { label: t('marketing.promotion.hotItem.activity'), value: 'activity' }
])
const itemOptions = computed(() => {
  const list = items.value.map((i) => ({
    label: i.rejectReason ? `${i.itemName} (${i.rejectReason})` : i.itemName,
    value: i.itemId,
    disabled: Boolean(i.rejectReason)
  }))
  const kept = form.itemId && !list.some((o) => o.value === form.itemId)
  return kept ? [{ label: form.itemName, value: form.itemId, disabled: false }, ...list] : list
})
const period = computed(() => {
  if (!props.target) return ''
  const p = periodOf('hotItem', props.target.weekStart)
  return t('marketing.promotion.form.periodValue', {
    from: formatDate(p.from),
    to: formatDate(p.to)
  })
})

async function search(keyword: string): Promise<void> {
  searching.value = true
  const query = { category: 'multi' as const, keyword, specialPromotion: true, start: 0, span: 10 }
  const page = await run(() => promotionApi.searchContent(query))
  searching.value = false
  items.value = page ? [...page.items] : []
}

function pickItem(id: string): void {
  const item = items.value.find((i) => i.itemId === id)
  if (item && !item.rejectReason)
    Object.assign(form, { itemId: item.itemId, itemName: item.itemName })
}

function pickKind(kind: HotItemInput['kind']): void {
  Object.assign(form, { kind, itemId: '', itemName: '' })
  void search('')
}

function checkError(): string | null {
  if (!form.kind) return 'marketing.promotion.form.incomplete'
  if (!form.itemId) return 'marketing.promotion.hotItem.needItem'
  return richEmpty(form.kind === 'newGame' ? form.feature : form.update)
    ? 'marketing.promotion.form.incomplete'
    : null
}

async function send(input: HotItemInput, repeatConfirmed: boolean): Promise<void> {
  const id = props.target?.editing?.id
  if (id) {
    if ((await run(() => promotionApi.updateHotItem(id, input))) === undefined) return
  } else {
    const outcome = await run(() => promotionApi.submitHotItem(input, repeatConfirmed))
    if (!outcome) return
    if (outcome.repeatWarning) {
      dialog.warning({
        title: t('marketing.promotion.repeatTitle'),
        content: t('marketing.promotion.repeat'),
        positiveText: t('marketing.common.confirm'),
        negativeText: t('common.cancel'),
        onPositiveClick: () => send(input, true)
      })
      return
    }
  }
  message.success(t('marketing.promotion.form.submitted'))
  emit('done')
}

async function submit(): Promise<void> {
  const error = checkError()
  if (error) return void message.error(t(error))
  const target = props.target
  if (!target || !form.kind) return
  submitting.value = true
  try {
    const input = {
      kind: form.kind,
      weekStart: target.weekStart,
      itemId: form.itemId,
      feature: '',
      update: '',
      extra: form.extra.trim()
    }
    await send(
      {
        ...input,
        ...(form.kind === 'newGame' ? { feature: form.feature } : { update: form.update })
      },
      false
    )
  } finally {
    submitting.value = false
  }
}

watch(
  () => props.target,
  (value) => {
    const row = value?.editing
    Object.assign(form, row ? fromRow(row) : EMPTY)
    items.value = []
    if (row) void search('')
  }
)
</script>

<template>
  <AppDialog
    :show="target !== null"
    :title="t('marketing.promotion.titleApply', { name: t('marketing.promotion.titles.hotItem') })"
    size="lg"
    :mask-closable="false"
    @close="emit('close')"
  >
    <NForm
      label-placement="left"
      label-width="160"
      size="small"
      :show-feedback="false"
      class="form"
    >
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
          :value="form.kind"
          :options="kindOptions"
          :placeholder="t('marketing.promotion.form.categoryPlaceholder')"
          @update:value="pickKind"
        />
      </NFormItem>
      <NFormItem :label="t('marketing.promotion.form.item')" required>
        <NSelect
          :value="form.itemId || null"
          :options="itemOptions"
          :loading="searching"
          :placeholder="t('marketing.promotion.hotItem.itemPlaceholder')"
          filterable
          remote
          @search="search"
          @update:value="pickItem"
        />
      </NFormItem>
      <NFormItem
        v-if="form.kind"
        :label="
          t(
            form.kind === 'newGame'
              ? 'marketing.promotion.hotItem.feature'
              : 'marketing.promotion.hotItem.update'
          )
        "
        required
      >
        <RichEditor
          v-if="form.kind === 'newGame'"
          v-model:html="form.feature"
          compact
          :placeholder="t('marketing.promotion.form.inputPlaceholder')"
          :upload-image="uploadRichImage"
        />
        <RichEditor
          v-else
          v-model:html="form.update"
          compact
          :placeholder="t('marketing.promotion.hotItem.updatePlaceholder')"
          :upload-image="uploadRichImage"
        />
      </NFormItem>
      <NFormItem :label="t('marketing.promotion.form.extra')">
        <NInput v-model:value="form.extra" type="textarea" :autosize="{ minRows: 2, maxRows: 5 }" />
      </NFormItem>
    </NForm>
    <template #action>
      <div class="actions">
        <NButton type="primary" :loading="submitting" @click="submit">{{
          t('marketing.common.submit')
        }}</NButton>
      </div>
    </template>
  </AppDialog>
</template>

<style scoped>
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

.actions {
  display: flex;
  justify-content: flex-end;
}
</style>
