<script setup lang="ts">
/** 设计稿审查弹窗的右侧可收起信息侧栏：设计说明、嵌入控件列表、贴图清单与安全净化告警。 */
import { useI18n } from 'vue-i18n'
import { AlertTriangle, Box, CheckCircle2, Image as ImageIcon, XCircle } from 'lucide-vue-next'
import { NTag } from 'naive-ui'
import type { EditorDesignMockup } from '../../../../../../shared/dto/studio-editor'

defineProps<{ readonly mockup: EditorDesignMockup }>()
const emit = defineEmits<{ selectControl: [refOrPath: string] }>()
const { t } = useI18n()
</script>

<template>
  <aside class="info-side">
    <section v-if="mockup.notes" class="info-sec">
      <h4 class="info-sec__head">{{ t('studioEditor.agentChat.mockupInfoNotes') }}</h4>
      <p class="info-sec__notes">{{ mockup.notes }}</p>
    </section>

    <section class="info-sec">
      <h4 class="info-sec__head">
        <Box :size="12" />
        <span>{{
          t('studioEditor.agentChat.mockupInfoControls', { n: mockup.controls.length })
        }}</span>
      </h4>
      <div v-if="mockup.controls.length === 0" class="info-sec__empty">
        {{ t('studioEditor.agentChat.mockupInfoEmpty') }}
      </div>
      <ul v-else class="info-list">
        <li v-for="(c, i) in mockup.controls" :key="`${c.ref}-${i}`" class="info-item">
          <button type="button" class="info-item__btn" @click="emit('selectControl', c.ref)">
            <CheckCircle2 v-if="c.ok" :size="12" class="icon-ok" />
            <XCircle v-else :size="12" class="icon-err" />
            <span class="info-item__code">{{ c.ref }}</span>
            <span class="info-item__dim">{{ `${c.width}×${c.height}` }}</span>
          </button>
        </li>
      </ul>
    </section>

    <section class="info-sec">
      <h4 class="info-sec__head">
        <ImageIcon :size="12" />
        <span>{{
          t('studioEditor.agentChat.mockupInfoAssets', { n: mockup.packAssets.length })
        }}</span>
      </h4>
      <div v-if="mockup.packAssets.length === 0" class="info-sec__empty">
        {{ t('studioEditor.agentChat.mockupInfoEmpty') }}
      </div>
      <ul v-else class="info-list">
        <li v-for="asset in mockup.packAssets" :key="asset" class="info-item info-item--static">
          <span class="info-item__code">{{ asset }}</span>
        </li>
      </ul>
    </section>

    <section v-if="mockup.warnings.length > 0" class="info-sec">
      <h4 class="info-sec__head info-sec__head--warn">
        <AlertTriangle :size="12" />
        <span>{{
          t('studioEditor.agentChat.mockupInfoWarnings', { n: mockup.warnings.length })
        }}</span>
      </h4>
      <ul class="info-list">
        <li v-for="(w, i) in mockup.warnings" :key="i" class="warn-item">
          <NTag size="small" type="warning" :bordered="false">{{ w.code }}</NTag>
          <span class="warn-item__detail">{{ w.detail }}</span>
        </li>
      </ul>
    </section>
  </aside>
</template>

<style scoped>
.info-side {
  width: 272px;
  flex: 0 0 272px;
  min-width: 0;
  max-width: 272px;
  box-sizing: border-box;
  max-height: 500px;
  overflow-x: hidden;
  overflow-y: auto;
  padding: 10px;
  border: 1px solid var(--nw-border);
  border-radius: var(--nw-radius-md);
  background: var(--nw-bg-panel);
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  align-content: start;
  gap: 12px;
}

.info-sec {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 6px;
  min-width: 0;
  max-width: 100%;
}

.info-sec__head {
  margin: 0;
  display: flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
  font-size: var(--nw-fs-xs);
  font-weight: 600;
  color: var(--nw-text-2);
}

.info-sec__head--warn {
  color: var(--nw-warning);
}

.info-sec__notes {
  margin: 0;
  min-width: 0;
  max-width: 100%;
  font-size: var(--nw-fs-xs);
  line-height: 1.5;
  color: var(--nw-text);
  overflow-wrap: anywhere;
  word-break: break-word;
  white-space: pre-wrap;
}

.info-sec__empty {
  font-size: var(--nw-fs-xs);
  color: var(--nw-text-3);
}

.info-list {
  margin: 0;
  padding: 0;
  list-style: none;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 4px;
  min-width: 0;
  max-width: 100%;
}

.info-item {
  min-width: 0;
  max-width: 100%;
  overflow: hidden;
}

.info-item--static {
  padding: 4px 6px;
  border-radius: var(--nw-radius-sm);
  background: var(--nw-bg-base);
  box-sizing: border-box;
}

.info-item__btn {
  width: 100%;
  max-width: 100%;
  box-sizing: border-box;
  display: flex;
  align-items: flex-start;
  gap: 5px;
  padding: 5px 6px;
  border: none;
  border-radius: var(--nw-radius-sm);
  background: var(--nw-bg-base);
  color: var(--nw-text);
  cursor: pointer;
  text-align: left;
  min-width: 0;
  overflow: hidden;
  transition: background-color var(--nw-dur-fast) var(--nw-ease);
}

.info-item__btn:hover {
  background: var(--nw-bg-strong);
}

.info-item__code {
  display: block;
  flex: 1 1 0;
  min-width: 0;
  max-width: 100%;
  font-family: var(--nw-mono);
  font-size: var(--nw-fs-xs);
  line-height: 1.45;
  overflow-wrap: anywhere;
  word-break: break-all;
}

.info-item__dim {
  flex: none;
  font-family: var(--nw-mono);
  font-size: var(--nw-fs-xs);
  color: var(--nw-text-3);
}

.icon-ok {
  flex: none;
  margin-top: 2px;
  color: var(--nw-success);
}

.icon-err {
  flex: none;
  margin-top: 2px;
  color: var(--nw-error);
}

.warn-item {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 3px;
  padding: 5px 6px;
  border-radius: var(--nw-radius-sm);
  border: 1px solid color-mix(in srgb, var(--nw-warning) 35%, var(--nw-border));
  background: color-mix(in srgb, var(--nw-warning) 8%, var(--nw-bg-base));
  min-width: 0;
  max-width: 100%;
  box-sizing: border-box;
  overflow: hidden;
}

.warn-item__detail {
  display: block;
  min-width: 0;
  max-width: 100%;
  font-family: var(--nw-mono);
  font-size: var(--nw-fs-xs);
  line-height: 1.45;
  color: var(--nw-text-2);
  overflow-wrap: anywhere;
  word-break: break-all;
}
</style>
