<script setup lang="ts">
/** 新建或编辑测试存档卡片：支持仅创建/仅保存，或启动测试/保存并启动。 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { NButton, NCard } from 'naive-ui'
import { Play, ShieldCheck } from 'lucide-vue-next'
import type { DevPacksOverview } from '../../../../../../../shared/dto/devpacks'
import type { ProjectCard } from '../../../../../../../shared/dto/projects'
import type { TestForm } from '../../../composables/use-testing'
import TestSaveForm from './TestSaveForm.vue'

const props = defineProps<{
  devpacks: DevPacksOverview | null
  companions: readonly ProjectCard[]
  /** 正在执行的操作：save 仅创建/保存；new 启动/保存并启动；其他为 null。 */
  busy: string | null
  /** 项目根目录有 level.dat：世界来自地图，世界类型与种子不适用。 */
  mapProject: boolean
  /** 正在编辑已有存档；为 false 时为新建模式。 */
  editing: boolean
  /** 编辑的存档世界是否已创建。 */
  worldLocked: boolean
  prerequisiteCount: number
  /** 这个项目已有同名的测试存档。 */
  nameTaken: boolean
  /** 记录了但本机没有登记的前置（名称）。 */
  missing: readonly string[]
}>()
const form = defineModel<TestForm>({ required: true })
const autoPrereq = defineModel<boolean>('autoPrereq', { required: true })
const emit = defineEmits<{ saveOnly: []; launch: []; launchSafe: []; cancelEdit: [] }>()
const { t } = useI18n()

const canSubmit = computed(() => form.value.name.trim() !== '' && !props.nameTaken)
const working = computed(() => props.busy === 'save' || props.busy === 'new')
</script>

<template>
  <NCard
    size="small"
    :title="editing ? t('projects.testing.editTitle') : t('projects.testing.newTitle')"
  >
    <template v-if="editing" #header-extra>
      <NButton size="tiny" quaternary :disabled="working" @click="emit('cancelEdit')">
        {{ t('projects.testing.cancelEdit') }}
      </NButton>
    </template>
    <TestSaveForm
      v-model="form"
      v-model:auto-prereq="autoPrereq"
      :devpacks="devpacks"
      :companions="companions"
      :map-project="mapProject"
      :editing="editing"
      :world-locked="worldLocked"
      :name-taken="nameTaken"
      :show-prereq="!editing"
      :prerequisite-count="prerequisiteCount"
      :missing="missing"
    />
    <div class="foot">
      <span class="hint">
        {{ editing ? t('projects.testing.editingHint') : t('projects.testing.fixedIsolation') }}
      </span>
      <div class="actions">
        <NButton
          :disabled="!canSubmit || working"
          :loading="busy === 'save'"
          @click="emit('saveOnly')"
        >
          {{ editing ? t('projects.testing.saveOnly') : t('projects.testing.createOnly') }}
        </NButton>
        <NButton
          :disabled="!canSubmit || working"
          :loading="busy === 'new'"
          @click="emit('launchSafe')"
        >
          <template #icon><ShieldCheck :size="14" /></template>
          {{ t('projects.testing.safeLaunch') }}
        </NButton>
        <NButton
          type="primary"
          :disabled="!canSubmit || working"
          :loading="busy === 'new'"
          @click="emit('launch')"
        >
          <template #icon><Play :size="14" /></template>
          {{ editing ? t('projects.testing.saveAndLaunch') : t('projects.testing.launch') }}
        </NButton>
      </div>
    </div>
  </NCard>
</template>

<style scoped>
.foot {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--nw-sp-3);
  margin-top: var(--nw-sp-4);
}

.hint {
  flex: 1;
  min-width: 140px;
  color: var(--nw-text-3);
  font-size: var(--nw-fs-sm);
}

.actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--nw-sp-2);
  margin-left: auto;
}
</style>
