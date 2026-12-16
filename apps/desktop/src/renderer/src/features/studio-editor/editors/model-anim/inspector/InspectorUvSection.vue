<script setup lang="ts">
/** 方块 UV 与材质属性编辑区：Box UV 开关、六面快速切换胶囊、面 UV 四元组、旋转与贴图绑定。 */
import { computed, h } from 'vue'
import { useI18n } from 'vue-i18n'
import { NInputNumber, NSelect, NSwitch, type SelectOption } from 'naive-ui'
import type {
  CubeFaceDir,
  CubeFaceUv,
  CubeNode,
  SceneDocument,
  UvRotationAngle
} from '@workbench/mc-model-anim-engine'
import MarqueeText from '../../../../../components/base/MarqueeText.vue'

const props = withDefaults(
  defineProps<{
    readonly doc: SceneDocument
    readonly cube: CubeNode
    readonly selectedFaceDir: string | null
    readonly readonly?: boolean
  }>(),
  { readonly: false }
)

const emit = defineEmits<{
  patchCube: [patch: Partial<CubeNode>]
  selectFace: [faceDir: CubeFaceDir]
}>()

const { t } = useI18n()

const FACE_DIRS: readonly CubeFaceDir[] = ['north', 'south', 'east', 'west', 'up', 'down']
const UV_ROTATIONS: readonly UvRotationAngle[] = [0, 90, 180, 270]

const activeFace = computed<{ readonly dir: CubeFaceDir; readonly face: CubeFaceUv } | null>(() => {
  const dir = props.selectedFaceDir as CubeFaceDir | null
  if (!dir || !FACE_DIRS.includes(dir)) return null
  const face = props.cube.faces[dir]
  return face ? { dir, face } : null
})

const rotationOptions = computed<SelectOption[]>(() =>
  UV_ROTATIONS.map((deg) => ({ label: `${deg}°`, value: deg }))
)

const textureOptions = computed<SelectOption[]>(() =>
  props.doc.textures.map((tex) => ({ label: tex.name || tex.id, value: tex.id }))
)

function renderMarqueeLabel(option: SelectOption) {
  const text = String(option.label ?? '')
  return h(MarqueeText, { text, title: text })
}

function patchUvOffset(axis: 0 | 1, val: number | null): void {
  if (props.readonly) return
  const next: [number, number] = [props.cube.uvOffset[0], props.cube.uvOffset[1]]
  next[axis] = Number(val ?? 0)
  emit('patchCube', { uvOffset: next })
}

function patchActiveFace(patch: Partial<CubeFaceUv>): void {
  if (props.readonly || !activeFace.value) return
  const nextFaces = {
    ...props.cube.faces,
    [activeFace.value.dir]: { ...activeFace.value.face, ...patch }
  }
  emit('patchCube', { faces: nextFaces })
}

function patchFaceUvAt(idx: 0 | 1 | 2 | 3, val: number | null): void {
  if (!activeFace.value) return
  const cur = activeFace.value.face.uv
  const nextUv: [number, number, number, number] = [cur[0], cur[1], cur[2], cur[3]]
  nextUv[idx] = Number(val ?? 0)
  patchActiveFace({ uv: nextUv })
}
</script>

<template>
  <div class="ma-uv">
    <div class="field">
      <span class="field__label">{{ t('studioEditor.modelAnim.inspector.boxUv') }}</span>
      <NSwitch
        size="small"
        :disabled="readonly"
        :value="cube.boxUv"
        @update:value="(v) => !readonly && emit('patchCube', { boxUv: v })"
      />
    </div>

    <div class="field">
      <span class="field__label">{{ t('studioEditor.modelAnim.inspector.uvOffset') }}</span>
      <div class="field__pair">
        <NInputNumber
          size="small"
          :disabled="readonly"
          :show-button="false"
          :value="cube.uvOffset[0]"
          @update:value="(v) => patchUvOffset(0, v)"
        />
        <NInputNumber
          size="small"
          :disabled="readonly"
          :show-button="false"
          :value="cube.uvOffset[1]"
          @update:value="(v) => patchUvOffset(1, v)"
        />
      </div>
    </div>

    <div class="field">
      <span class="field__label">{{ t('studioEditor.modelAnim.inspector.mirrorUv') }}</span>
      <NSwitch
        size="small"
        :disabled="readonly"
        :value="cube.mirrorUv"
        @update:value="(v) => !readonly && emit('patchCube', { mirrorUv: v })"
      />
    </div>

    <template v-if="!cube.boxUv">
      <div class="ma-uv__faces">
        <button
          v-for="dir in FACE_DIRS"
          :key="dir"
          type="button"
          class="ma-uv__face-pill"
          :class="{
            'is-active': selectedFaceDir === dir,
            'is-disabled': cube.faces[dir]?.enabled === false
          }"
          @click="emit('selectFace', dir)"
        >
          {{ t(`studioEditor.modelAnim.inspector.faceDirs.${dir}`) }}
        </button>
      </div>

      <template v-if="activeFace">
        <div class="field field--tuple">
          <span class="field__label">
            {{ t('studioEditor.modelAnim.inspector.faceUvTitle', { face: activeFace.dir }) }}
          </span>
          <div class="ma-uv__uv4">
            <NInputNumber
              v-for="idx in [0, 1, 2, 3] as const"
              :key="idx"
              size="small"
              :disabled="readonly"
              :show-button="false"
              :value="activeFace.face.uv[idx] ?? 0"
              @update:value="(v) => patchFaceUvAt(idx, v)"
            />
          </div>
        </div>

        <div class="field">
          <span class="field__label">{{ t('studioEditor.modelAnim.inspector.uvRotation') }}</span>
          <NSelect
            size="small"
            :disabled="readonly"
            :value="activeFace.face.rotation ?? 0"
            :options="rotationOptions"
            @update:value="(v) => patchActiveFace({ rotation: Number(v) as UvRotationAngle })"
          />
        </div>

        <div class="field">
          <span class="field__label">{{ t('studioEditor.modelAnim.inspector.faceEnabled') }}</span>
          <NSwitch
            size="small"
            :disabled="readonly"
            :value="activeFace.face.enabled !== false"
            @update:value="(v) => patchActiveFace({ enabled: v })"
          />
        </div>

        <div class="field">
          <span class="field__label">{{ t('studioEditor.modelAnim.inspector.faceTexture') }}</span>
          <NSelect
            size="small"
            clearable
            :disabled="readonly"
            :value="activeFace.face.textureId"
            :options="textureOptions"
            :consistent-menu-width="false"
            :render-label="renderMarqueeLabel"
            @update:value="(v) => patchActiveFace({ textureId: v ? String(v) : null })"
          />
        </div>
      </template>

      <p v-else class="ma-uv__hint">
        {{ t('studioEditor.modelAnim.inspector.uvFaceSelectHint') }}
      </p>
    </template>
  </div>
</template>

<style scoped>
.ma-uv {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.ma-uv__faces {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 4px;
}
.ma-uv__face-pill {
  height: var(--nw-h-sm);
  padding: 0 6px;
  border: 1px solid var(--nw-border-control);
  border-radius: var(--nw-radius-sm);
  background: var(--nw-bg-raised);
  color: var(--nw-text-2);
  font-size: var(--nw-fs-xs);
  font-family: var(--nw-mono);
  cursor: pointer;
}
.ma-uv__face-pill:hover {
  border-color: var(--nw-border-control-hover);
  color: var(--nw-text);
}
.ma-uv__face-pill.is-active {
  border-color: var(--nw-primary);
  background: var(--nw-primary-soft);
  color: var(--nw-primary);
  font-weight: 600;
}
.ma-uv__face-pill.is-disabled {
  opacity: 0.48;
}
.ma-uv__uv4 {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 4px;
}
.ma-uv__hint {
  margin: 4px 0 0;
  font-size: var(--nw-fs-xs);
  color: var(--nw-text-3);
}
</style>
