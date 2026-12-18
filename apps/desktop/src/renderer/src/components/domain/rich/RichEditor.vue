<script setup lang="ts">
/**
 * 富文本编辑器：Quill 编辑区加网页端同款工具栏，默认跟随界面主题配色，可按需切至白底预览。
 * 图片只能通过 uploadImage 上传后插入；字数与网页端一致 (Quill 长度减 1)，没有上限时只显示字数。
 */
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { NButton, useMessage } from 'naive-ui'
import { RICH_PAPER } from '../../../theme/tokens'
import RichToolbar from './RichToolbar.vue'
import { createRichQuill, type PasteNotice, type RichQuill, type RichToolset } from './rich-quill'

const props = withDefaults(
  defineProps<{
    html: string
    limit?: number
    placeholder: string
    /** 上传一张图片，成功时返回地址。 */
    uploadImage: () => Promise<string | undefined>
    toolset?: RichToolset
    imageLimit?: number
    invalid?: boolean
    previewable?: boolean
    /** 弹窗里的短表单用较矮的编辑区。 */
    compact?: boolean
  }>(),
  {
    limit: undefined,
    toolset: 'full',
    imageLimit: undefined,
    invalid: false,
    previewable: false,
    compact: false
  }
)
const emit = defineEmits<{ 'update:html': [html: string]; preview: [] }>()
const { t } = useI18n()
const message = useMessage()
const host = ref<HTMLElement | null>(null)
const rich = shallowRef<RichQuill | null>(null)
const length = ref(0)
const images = ref(0)
const formats = ref<Record<string, unknown>>({})
const uploading = ref(false)
const paperMode = ref(false)
let emitted: string | null = null

const canImage = computed(() => props.imageLimit === undefined || images.value < props.imageLimit)
const imageHint = computed(() => t('rich.imageLimit', { limit: props.imageLimit ?? 0 }))
const countText = computed(() =>
  props.limit === undefined
    ? t('rich.length', { length: length.value })
    : t('rich.count', { length: length.value, limit: props.limit })
)
const paper = {
  '--rich-paper': RICH_PAPER.background,
  '--rich-ink': RICH_PAPER.text,
  '--rich-placeholder': RICH_PAPER.placeholder,
  '--rich-link': RICH_PAPER.link,
  '--rich-idle-ink': RICH_PAPER.idleText,
  '--rich-idle-placeholder': RICH_PAPER.idlePlaceholder,
  '--rich-idle-link': RICH_PAPER.idleLink
}

function measure(r: RichQuill): void {
  length.value = Math.max(r.quill.getLength() - 1, 0)
  images.value = r.quill
    .getContents()
    .ops.filter(
      (op) => typeof op.insert === 'object' && op.insert !== null && 'image' in op.insert
    ).length
}

function syncFormats(r: RichQuill): void {
  const range = r.quill.getSelection()
  formats.value = range ? r.quill.getFormat(range) : {}
}

onMounted(() => {
  if (!host.value) return
  const r = createRichQuill(host.value, {
    toolset: props.toolset,
    placeholder: props.placeholder,
    onPasteDropped: (notice: PasteNotice) => message.warning(t(`rich.pasteDropped.${notice}`))
  })
  r.load(props.html)
  r.quill.on('text-change', () => {
    measure(r)
    emitted = r.html()
    emit('update:html', emitted)
  })
  r.quill.on('editor-change', () => syncFormats(r))
  rich.value = r
  measure(r)
})

onBeforeUnmount(() => {
  rich.value = null
})

// 外部换了内容（例如打开另一篇攻略）时重新载入
watch(
  () => props.html,
  (html) => {
    const r = rich.value
    if (!r || html === emitted) return
    emitted = html
    r.load(html)
    measure(r)
  }
)

function format(name: string, value: unknown): void {
  rich.value?.quill.format(name, value, 'user')
}

function link(href: string | null): void {
  const quill = rich.value?.quill
  if (!quill) return
  const range = quill.getSelection(true)
  if (href === null) return void quill.formatText(range, 'link', false, 'user')
  if (range.length > 0) return void quill.formatText(range, 'link', href, 'user')
  quill.insertText(range.index, href, { link: href }, 'user')
  quill.setSelection(range.index + href.length, 0, 'silent')
}

async function insertImage(): Promise<void> {
  if (!canImage.value || uploading.value) return
  uploading.value = true
  try {
    const url = await props.uploadImage()
    const quill = rich.value?.quill
    if (!url || !quill) return
    const range = quill.getSelection(true)
    quill.insertEmbed(range.index, 'image', url, 'user')
    quill.setSelection(range.index + 1, 0, 'silent')
  } finally {
    uploading.value = false
  }
}
</script>

<template>
  <div
    class="rich"
    :class="{ 'is-invalid': invalid, 'is-compact': compact, 'is-paper': paperMode }"
    :style="paper"
  >
    <RichToolbar
      :toolset="toolset"
      :formats="formats"
      :can-image="canImage"
      :image-busy="uploading"
      :image-hint="imageHint"
      :previewable="previewable"
      @format="format"
      @link="link"
      @image="insertImage"
      @preview="emit('preview')"
    >
      <div class="rich__meta">
        <NButton size="tiny" quaternary @mousedown.prevent @click="paperMode = !paperMode">
          {{ paperMode ? t('rich.themeTone') : t('rich.paperTone') }}
        </NButton>
        <span class="rich__count" :class="{ 'is-over': limit !== undefined && length > limit }">
          {{ countText }}
        </span>
      </div>
    </RichToolbar>
    <div ref="host" class="rich__paper nw-rich-content" />
  </div>
</template>

<style scoped>
.rich {
  display: grid;
  width: 100%;
  overflow: hidden;
  border: 1px solid var(--nw-border-control);
  border-radius: var(--nw-radius-md);
  background: var(--nw-bg-panel);
  transition: border-color var(--nw-dur) var(--nw-ease);
}

.rich:focus-within {
  border-color: var(--nw-border-control-hover);
}

.rich.is-invalid {
  border-color: var(--nw-error);
}

.rich__meta {
  display: inline-flex;
  align-items: center;
  gap: var(--nw-sp-2);
}

.rich__count {
  font-size: var(--nw-fs-xs);
  color: var(--nw-text-3);
  font-variant-numeric: tabular-nums;
}

.rich__count.is-over {
  color: var(--nw-error);
}

/* 默认跟随界面主题配色；按需切换白底预览时使用游戏内纸面配色 */
.rich__paper {
  --ink: var(--rich-idle-ink);
  --hint: var(--rich-idle-placeholder);
  --rich-content-link: var(--rich-idle-link);
  min-height: 240px;
  background: var(--nw-bg-raised);
  color: var(--ink);
  transition:
    background-color var(--nw-dur) var(--nw-ease),
    color var(--nw-dur) var(--nw-ease);
}

.rich.is-paper .rich__paper {
  --ink: var(--rich-ink);
  --hint: var(--rich-placeholder);
  --rich-content-link: var(--rich-link);
  background: var(--rich-paper);
}

.rich__paper :deep(.ql-editor) {
  min-height: 240px;
  max-height: 520px;
  padding: var(--nw-sp-3) var(--nw-sp-4);
}

.rich.is-compact .rich__paper,
.rich.is-compact .rich__paper :deep(.ql-editor) {
  min-height: 112px;
  max-height: 280px;
}

.rich__paper :deep(.ql-editor.ql-blank::before) {
  left: var(--nw-sp-4);
  right: var(--nw-sp-4);
  color: var(--hint);
  font-style: normal;
}
</style>
