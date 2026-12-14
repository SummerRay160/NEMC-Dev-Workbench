<script setup lang="ts">
/** Molang 变量沙箱与移动地面控制面板：自动生成布尔开关、数值滑块与速度角度调节。 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { NInputNumber, NSlider, NSwitch } from 'naive-ui'
import MarqueeText from '../../../../../components/base/MarqueeText.vue'
import type {
  MolangSandboxVarEntry,
  MovingGroundConfig
} from '../composables/use-controller-preview'

const props = withDefaults(
  defineProps<{
    readonly varEntries: readonly MolangSandboxVarEntry[]
    readonly movingGround: MovingGroundConfig
    readonly distanceMoved?: number
  }>(),
  { distanceMoved: 0 }
)

const emit = defineEmits<{
  'update:var': [name: string, value: number | boolean]
  'update:movingGround': [patch: Partial<MovingGroundConfig>]
}>()

const { t } = useI18n()

const distanceLabel = computed(() =>
  t('studioEditor.modelAnim.controller.movingGroundDistance', {
    dist: props.distanceMoved.toFixed(2)
  })
)

function formatNum(val: number | boolean): string {
  return typeof val === 'number' ? val.toFixed(2) : val ? '1' : '0'
}
</script>

<template>
  <div class="ms-panel">
    <div class="ms-panel__head">{{ t('studioEditor.modelAnim.controller.sandboxTitle') }}</div>

    <div v-if="varEntries.length > 0" class="ms-panel__vars">
      <template v-for="entry in varEntries" :key="entry.name">
        <div v-if="entry.kind === 'boolean'" class="ms-panel__bool-row">
          <MarqueeText class="ms-panel__var-name" :text="entry.name" :title="entry.name" />
          <NSwitch
            size="small"
            :value="Boolean(entry.value)"
            @update:value="(v) => emit('update:var', entry.name, v)"
          />
        </div>

        <div v-else class="ms-panel__num-row">
          <MarqueeText class="ms-panel__var-name" :text="entry.name" :title="entry.name" />
          <NSlider
            :value="typeof entry.value === 'number' ? entry.value : 0"
            :min="entry.min"
            :max="entry.max"
            :step="entry.step"
            @update:value="(v) => emit('update:var', entry.name, Number(v))"
          />
          <span class="ms-panel__readout">{{ formatNum(entry.value) }}</span>
        </div>
      </template>
    </div>

    <div v-else class="ms-panel__empty">
      {{ t('studioEditor.modelAnim.controller.sandboxEmpty') }}
    </div>

    <div class="ms-panel__ground">
      <div class="ms-panel__bool-row">
        <span class="ms-panel__head">{{
          t('studioEditor.modelAnim.controller.movingGroundTitle')
        }}</span>
        <NSwitch
          size="small"
          :value="movingGround.enabled"
          @update:value="(v) => emit('update:movingGround', { enabled: v })"
        />
      </div>

      <div class="ms-panel__num-row">
        <span class="ms-panel__ground-lbl">{{
          t('studioEditor.modelAnim.controller.movingGroundSpeed')
        }}</span>
        <NSlider
          :value="movingGround.speed"
          :min="0"
          :max="16"
          :step="0.1"
          :disabled="!movingGround.enabled"
          @update:value="(v) => emit('update:movingGround', { speed: Number(v) })"
        />
        <span class="ms-panel__readout">{{ movingGround.speed.toFixed(1) }}</span>
      </div>

      <div class="ms-panel__angle-row">
        <span class="ms-panel__ground-lbl">{{
          t('studioEditor.modelAnim.controller.movingGroundAngle')
        }}</span>
        <NInputNumber
          size="small"
          class="ms-panel__angle-num"
          :value="movingGround.angleDeg"
          :min="0"
          :max="360"
          :step="15"
          :disabled="!movingGround.enabled"
          @update:value="(v) => emit('update:movingGround', { angleDeg: Number(v ?? 0) })"
        />
        <span v-if="movingGround.enabled" class="ms-panel__dist">{{ distanceLabel }}</span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.ms-panel {
  padding: 6px 8px;
  background: var(--nw-bg-raised);
  border: 1px solid var(--nw-border);
  border-radius: var(--nw-radius-sm);
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: var(--nw-fs-xs);
  min-width: 0;
}
.ms-panel__head {
  font-size: var(--nw-fs-xs);
  font-weight: 600;
  color: var(--nw-text-2);
}
.ms-panel__vars {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.ms-panel__bool-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  min-height: var(--nw-h-sm);
  gap: 6px;
}
.ms-panel__num-row {
  display: grid;
  grid-template-columns: minmax(76px, 110px) minmax(0, 1fr) 44px;
  align-items: center;
  min-height: var(--nw-h-sm);
  gap: 6px;
}
.ms-panel__var-name {
  min-width: 0;
  font-family: var(--nw-mono);
  font-size: var(--nw-fs-xs);
  color: var(--nw-text);
}
.ms-panel__readout {
  font-family: var(--nw-mono);
  font-size: var(--nw-fs-xs);
  font-variant-numeric: tabular-nums;
  text-align: right;
  color: var(--nw-text-2);
}
.ms-panel__empty {
  color: var(--nw-text-3);
  font-size: var(--nw-fs-xs);
  padding: 4px 0;
}
.ms-panel__ground {
  border-top: 1px solid var(--nw-border);
  padding-top: 6px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.ms-panel__ground-lbl {
  font-size: var(--nw-fs-xs);
  color: var(--nw-text-2);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.ms-panel__angle-row {
  display: flex;
  align-items: center;
  gap: 6px;
  min-height: var(--nw-h-sm);
  flex-wrap: wrap;
}
.ms-panel__angle-num,
.ms-panel__angle-num :deep(.n-input-number-input) {
  font-variant-numeric: tabular-nums;
}
.ms-panel__angle-num {
  width: 88px;
}
.ms-panel__dist {
  margin-left: auto;
  font-family: var(--nw-mono);
  font-size: var(--nw-fs-xs);
  font-variant-numeric: tabular-nums;
  color: var(--nw-text-2);
}
</style>
