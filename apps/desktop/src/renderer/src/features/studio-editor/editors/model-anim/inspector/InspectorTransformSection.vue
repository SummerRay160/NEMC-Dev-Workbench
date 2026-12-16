<script setup lang="ts">
/** 节点几何变换编辑区：覆盖 cube/group/locator/null_object/bounding_box/texture_mesh/mesh 全节点字段。 */
import { computed, h } from 'vue'
import { useI18n } from 'vue-i18n'
import { NInput, NInputNumber, NSelect, NSwitch, NTag, type SelectOption } from 'naive-ui'
import type {
  BoneGroupNode,
  CubeNode,
  LocatorNode,
  MeshNode,
  ModelFormatProfile,
  NullObjectNode,
  SceneDocument,
  SceneNode,
  TextureMeshNode,
  Vec3
} from '@workbench/mc-model-anim-engine'
import MarqueeText from '../../../../../components/base/MarqueeText.vue'
import Vec3Row from './Vec3Row.vue'

const props = withDefaults(
  defineProps<{
    readonly doc: SceneDocument
    readonly profile: ModelFormatProfile | null
    readonly node: SceneNode
    readonly readonly?: boolean
  }>(),
  { readonly: false }
)

const emit = defineEmits<{
  patchNode: [patch: Partial<SceneNode>]
}>()

function emitPatch(patch: Partial<SceneNode>): void {
  if (!props.readonly) emit('patchNode', patch)
}

const { t } = useI18n()

const showStretch = computed(() => {
  if (props.node.kind !== 'cube') return false
  if (props.profile?.stretchCubes !== false) return true
  const s = props.node.stretch
  return s[0] !== 1 || s[1] !== 1 || s[2] !== 1
})

const textureOptions = computed<SelectOption[]>(() =>
  props.doc.textures.map((tex) => ({ label: tex.name || tex.id, value: tex.id }))
)

const meshSummary = computed(() => {
  if (props.node.kind !== 'mesh') return null
  return {
    verts: Object.keys(props.node.vertices).length,
    faces: Object.keys(props.node.faces).length
  }
})

function renderMarqueeLabel(option: SelectOption) {
  const text = String(option.label ?? '')
  return h(MarqueeText, { text, title: text })
}
</script>

<template>
  <fieldset :disabled="readonly" class="ma-tf-fs">
    <div class="ma-tf" :class="{ 'is-readonly': readonly }">
      <div class="field">
        <span class="field__label">{{ t('studioEditor.modelAnim.inspector.name') }}</span>
        <NInput
          size="small"
          :disabled="readonly"
          :value="node.name"
          @update:value="(v) => emitPatch({ name: v })"
        />
      </div>

      <template v-if="node.kind === 'group'">
        <Vec3Row
          :label="t('studioEditor.modelAnim.inspector.origin')"
          :value="node.origin"
          @update:value="(v: Vec3) => emitPatch({ origin: v } as Partial<BoneGroupNode>)"
        />
        <Vec3Row
          :label="t('studioEditor.modelAnim.inspector.rotation')"
          :value="node.rotation"
          :step="5"
          @update:value="(v: Vec3) => emitPatch({ rotation: v } as Partial<BoneGroupNode>)"
        />
        <div class="field">
          <span class="field__label">{{
            t('studioEditor.modelAnim.inspector.bedrockBinding')
          }}</span>
          <NInput
            size="small"
            :disabled="readonly"
            :value="node.bedrockBinding ?? ''"
            @update:value="
              (v) => emitPatch({ bedrockBinding: v || undefined } as Partial<BoneGroupNode>)
            "
          />
        </div>
        <div class="field">
          <span class="field__label">{{ t('studioEditor.modelAnim.inspector.inflate') }}</span>
          <NInputNumber
            size="small"
            :disabled="readonly"
            :value="node.inflate ?? 0"
            :step="0.25"
            @update:value="(v) => emitPatch({ inflate: Number(v ?? 0) } as Partial<BoneGroupNode>)"
          />
        </div>
      </template>

      <template v-else-if="node.kind === 'cube'">
        <Vec3Row
          :label="t('studioEditor.modelAnim.inspector.from')"
          :value="node.from"
          @update:value="(v: Vec3) => emitPatch({ from: v } as Partial<CubeNode>)"
        />
        <Vec3Row
          :label="t('studioEditor.modelAnim.inspector.to')"
          :value="node.to"
          @update:value="(v: Vec3) => emitPatch({ to: v } as Partial<CubeNode>)"
        />
        <Vec3Row
          :label="t('studioEditor.modelAnim.inspector.origin')"
          :value="node.origin"
          @update:value="(v: Vec3) => emitPatch({ origin: v } as Partial<CubeNode>)"
        />
        <Vec3Row
          :label="t('studioEditor.modelAnim.inspector.rotation')"
          :value="node.rotation"
          :step="5"
          @update:value="(v: Vec3) => emitPatch({ rotation: v } as Partial<CubeNode>)"
        />
        <Vec3Row
          v-if="showStretch"
          :label="t('studioEditor.modelAnim.inspector.stretch')"
          :value="node.stretch"
          :step="0.05"
          @update:value="(v: Vec3) => emitPatch({ stretch: v } as Partial<CubeNode>)"
        />
        <div class="field">
          <span class="field__label">{{ t('studioEditor.modelAnim.inspector.inflate') }}</span>
          <NInputNumber
            size="small"
            :disabled="readonly"
            :value="node.inflate"
            :step="0.25"
            @update:value="(v) => emitPatch({ inflate: Number(v ?? 0) } as Partial<CubeNode>)"
          />
        </div>
        <div v-if="profile?.rotateCubes" class="field">
          <span class="field__label">{{ t('studioEditor.modelAnim.inspector.rescale') }}</span>
          <NSwitch
            size="small"
            :disabled="readonly"
            :value="Boolean(node.rescale)"
            @update:value="(v) => emitPatch({ rescale: v } as Partial<CubeNode>)"
          />
        </div>
      </template>

      <template v-else-if="node.kind === 'locator'">
        <Vec3Row
          :label="t('studioEditor.modelAnim.inspector.position')"
          :value="node.position"
          @update:value="(v: Vec3) => emitPatch({ position: v } as Partial<LocatorNode>)"
        />
        <Vec3Row
          :label="t('studioEditor.modelAnim.inspector.rotation')"
          :value="node.rotation"
          :step="5"
          @update:value="(v: Vec3) => emitPatch({ rotation: v } as Partial<LocatorNode>)"
        />
        <div class="field">
          <span class="field__label">{{ t('studioEditor.modelAnim.inspector.ignoreScale') }}</span>
          <NSwitch
            size="small"
            :disabled="readonly"
            :value="node.ignoreInheritedScale"
            @update:value="(v) => emitPatch({ ignoreInheritedScale: v } as Partial<LocatorNode>)"
          />
        </div>
      </template>

      <template v-else-if="node.kind === 'null_object'">
        <Vec3Row
          :label="t('studioEditor.modelAnim.inspector.position')"
          :value="node.position"
          @update:value="(v: Vec3) => emitPatch({ position: v } as Partial<NullObjectNode>)"
        />
        <div class="field">
          <span class="field__label">{{ t('studioEditor.modelAnim.inspector.ikTarget') }}</span>
          <NInput
            size="small"
            :disabled="readonly"
            :value="node.ikTarget ?? ''"
            @update:value="
              (v) => emitPatch({ ikTarget: v || undefined } as Partial<NullObjectNode>)
            "
          />
        </div>
      </template>

      <template v-else-if="node.kind === 'bounding_box'">
        <Vec3Row
          :label="t('studioEditor.modelAnim.inspector.from')"
          :value="node.from"
          @update:value="(v: Vec3) => emitPatch({ from: v } as Partial<SceneNode>)"
        />
        <Vec3Row
          :label="t('studioEditor.modelAnim.inspector.to')"
          :value="node.to"
          @update:value="(v: Vec3) => emitPatch({ to: v } as Partial<SceneNode>)"
        />
      </template>

      <template v-else-if="node.kind === 'texture_mesh'">
        <Vec3Row
          :label="t('studioEditor.modelAnim.inspector.position')"
          :value="node.position"
          @update:value="(v: Vec3) => emitPatch({ position: v } as Partial<TextureMeshNode>)"
        />
        <Vec3Row
          :label="t('studioEditor.modelAnim.inspector.rotation')"
          :value="node.rotation"
          :step="5"
          @update:value="(v: Vec3) => emitPatch({ rotation: v } as Partial<TextureMeshNode>)"
        />
        <Vec3Row
          :label="t('studioEditor.modelAnim.inspector.scale')"
          :value="node.scale"
          :step="0.05"
          @update:value="(v: Vec3) => emitPatch({ scale: v } as Partial<TextureMeshNode>)"
        />
        <Vec3Row
          :label="t('studioEditor.modelAnim.inspector.localPivot')"
          :value="node.localPivot"
          @update:value="(v: Vec3) => emitPatch({ localPivot: v } as Partial<TextureMeshNode>)"
        />
        <div class="field">
          <span class="field__label">{{ t('studioEditor.modelAnim.inspector.texture') }}</span>
          <NSelect
            size="small"
            :disabled="readonly"
            :value="node.textureId || null"
            :options="textureOptions"
            :consistent-menu-width="false"
            :render-label="renderMarqueeLabel"
            @update:value="
              (v) => emitPatch({ textureId: String(v ?? '') } as Partial<TextureMeshNode>)
            "
          />
        </div>
      </template>

      <template v-else-if="node.kind === 'mesh'">
        <Vec3Row
          :label="t('studioEditor.modelAnim.inspector.origin')"
          :value="node.origin"
          @update:value="(v: Vec3) => emitPatch({ origin: v } as Partial<MeshNode>)"
        />
        <Vec3Row
          :label="t('studioEditor.modelAnim.inspector.rotation')"
          :value="node.rotation"
          :step="5"
          @update:value="(v: Vec3) => emitPatch({ rotation: v } as Partial<MeshNode>)"
        />
        <div v-if="meshSummary" class="field">
          <span class="field__label">{{ t('studioEditor.modelAnim.inspector.meshStats') }}</span>
          <div>
            <NTag size="small" :bordered="false">
              {{
                t('studioEditor.modelAnim.inspector.meshCounts', {
                  v: meshSummary.verts,
                  f: meshSummary.faces
                })
              }}
            </NTag>
          </div>
        </div>
      </template>
    </div>
  </fieldset>
</template>

<style scoped>
.ma-tf-fs {
  border: none;
  margin: 0;
  padding: 0;
  min-width: 0;
}
.ma-tf {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.ma-tf.is-readonly {
  opacity: 0.78;
}
</style>
