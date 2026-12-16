/** 模型与动作编辑器停靠布局子模式联动、视图属性装配与全局快捷键。 */
import { computed, ref, watch, type ComputedRef, type Ref } from 'vue'
import type { SceneDocument } from '@workbench/mc-model-anim-engine'
import type { EditorSubmode } from '../../../../../../../../shared/dto/studio-editor'
import type { ModelAnimDockPanelId, useModelAnimDockLayout } from '../../../../dock'
import { deleteSceneNodes, duplicateSceneNodes } from '../../components/outliner-ops'
import { dispatchModelAnimShortcut } from '../../model-anim-shortcuts'
import type { GizmoMode, GizmoSpace, PerTab3DState } from '../../rendering/types'
import type { useModelAnimContext } from '../session/use-model-anim-context'
import type { useModelAnimSession } from '../session/use-model-anim-session'
import type { useModelAnimViewport } from './use-model-anim-viewport'

type ModelAnimDockApi = ReturnType<typeof useModelAnimDockLayout>

function buildSlotFlexStyles(dock: ModelAnimDockApi) {
  return {
    leftTopStyle: computed(() => {
      const topCol = dock.layout.value.collapsed[dock.layout.value.slots.leftTop]
      const botCol = dock.layout.value.collapsed[dock.layout.value.slots.leftBottom]
      if (topCol) return { flex: '0 0 auto' }
      if (botCol) return { flex: '1 1 0%' }
      return { flex: `${dock.layout.value.leftTopRatio} 1 0%` }
    }),
    leftBottomStyle: computed(() => {
      const topCol = dock.layout.value.collapsed[dock.layout.value.slots.leftTop]
      const botCol = dock.layout.value.collapsed[dock.layout.value.slots.leftBottom]
      if (botCol) return { flex: '0 0 auto' }
      if (topCol) return { flex: '1 1 0%' }
      return { flex: `${1 - dock.layout.value.leftTopRatio} 1 0%` }
    }),
    bottomStyle: computed(() =>
      dock.layout.value.collapsed[dock.layout.value.slots.bottom]
        ? { height: 'auto' }
        : { height: `${dock.layout.value.bottomHeight}px` }
    )
  }
}

export function useModelAnimDockSync(opts: {
  readonly dock: ModelAnimDockApi
  readonly submode: Ref<EditorSubmode>
  readonly tabState: Ref<PerTab3DState>
  readonly updateTabState: (patch: Partial<PerTab3DState>) => void
}) {
  const { dock, submode, tabState, updateTabState } = opts
  const userToggledBottomInModel = ref(false)

  watch(
    submode,
    (mode) => {
      if (mode === 'animation') {
        dock.setRegionVisible('bottom', true)
        dock.setPanelCollapsed('timeline', false)
        const gm = tabState.value.gizmoMode
        if (gm === 'resize' || gm === 'stretch') updateTabState({ gizmoMode: 'rotate' })
        return
      }
      if (mode === 'model') {
        if (!userToggledBottomInModel.value) dock.setPanelCollapsed('timeline', true)
        if (tabState.value.gizmoMode === 'scale') updateTabState({ gizmoMode: 'resize' })
      }
    },
    { immediate: true }
  )

  return {
    handleToggleRegion(region: 'left' | 'bottom' | 'right'): void {
      dock.toggleRegion(region)
      if (region === 'bottom' && submode.value === 'model') userToggledBottomInModel.value = true
    },
    handleToggleCollapse(id: ModelAnimDockPanelId): void {
      dock.toggleCollapse(id)
      if (id === 'timeline' && submode.value === 'model') userToggledBottomInModel.value = true
    },
    handleResetLayout(): void {
      userToggledBottomInModel.value = false
      dock.resetLayout()
      if (submode.value === 'animation') {
        dock.setRegionVisible('bottom', true)
        dock.setPanelCollapsed('timeline', false)
      }
    },
    ...buildSlotFlexStyles(dock)
  }
}

interface KeyListenerOpts {
  readonly submode: Ref<EditorSubmode>
  readonly doc: Ref<SceneDocument | null>
  readonly canEditModel?: Ref<boolean>
  readonly tabState: Ref<PerTab3DState>
  readonly updateTabState: (patch: Partial<PerTab3DState>) => void
  readonly commitScene: (nextDoc: SceneDocument, selectedPath?: string | null) => Promise<void>
  readonly save: () => Promise<void>
  readonly undo: () => Promise<void>
  readonly redo: () => Promise<void>
  readonly focusSelection: () => void
  readonly cancelDrag: () => boolean
  readonly resetCentralPose?: () => void
}

function buildSelectionOps(opts: KeyListenerOpts) {
  const duplicateSelected = (): void => {
    if (opts.submode.value !== 'model') return
    if (opts.canEditModel && !opts.canEditModel.value) return
    const d = opts.doc.value
    const sel = opts.tabState.value.selectedNodeIds
    if (!d || sel.length === 0) return
    const res = duplicateSceneNodes(d, sel)
    if (res.duplicatedIds.length === 0) return
    opts.updateTabState({ selectedNodeIds: res.duplicatedIds, selectedFaceDir: null })
    void opts.commitScene(res.doc, res.duplicatedIds[0] ?? null)
  }
  const deleteSelected = (): void => {
    if (opts.submode.value !== 'model') return
    if (opts.canEditModel && !opts.canEditModel.value) return
    const d = opts.doc.value
    const sel = opts.tabState.value.selectedNodeIds
    if (!d || sel.length === 0) return
    const next = deleteSceneNodes(d, sel)
    if (next === d) return
    opts.updateTabState({ selectedNodeIds: [], selectedFaceDir: null })
    void opts.commitScene(next, null)
  }
  return { duplicateSelected, deleteSelected }
}

export function createModelAnimKeyListener(opts: KeyListenerOpts) {
  const { duplicateSelected, deleteSelected } = buildSelectionOps(opts)
  return (e: KeyboardEvent): void => {
    if (opts.submode.value === 'texture_inspector') return
    dispatchModelAnimShortcut(e, {
      submode: () => opts.submode.value,
      gizmoSpace: () => opts.tabState.value.gizmoSpace,
      hasSelection: () => opts.tabState.value.selectedNodeIds.length > 0,
      save: opts.save,
      undo: opts.undo,
      redo: opts.redo,
      duplicateSelected,
      deleteSelected,
      focusSelection: opts.focusSelection,
      setGizmoMode: (mode: GizmoMode) => opts.updateTabState({ gizmoMode: mode }),
      setGizmoSpace: (space: GizmoSpace) => opts.updateTabState({ gizmoSpace: space }),
      togglePlay: () =>
        opts.updateTabState({
          timeline: {
            ...opts.tabState.value.timeline,
            playing: !opts.tabState.value.timeline.playing
          }
        }),
      cancelDrag: opts.cancelDrag,
      clearSelection: () => opts.updateTabState({ selectedNodeIds: [], selectedFaceDir: null }),
      resetCentralPose: opts.resetCentralPose
    })
  }
}

function resolveRigSourceKey(
  s: ReturnType<typeof useModelAnimContext>['previewRig']['rigSource']['value']
): string {
  if (s.kind === 'builtin') return 'sourceBuiltin'
  if (s.kind === 'external') return 'sourceExternal'
  if (s.kind !== 'project') return ''
  return s.assetKind === 'entity' || s.assetKind === 'attachable' ? 'sourceEntity' : 'sourceProject'
}

export function useModelAnimViewBindings<TOverlay extends Record<string, unknown>>(opts: {
  readonly session: ReturnType<typeof useModelAnimSession>
  readonly ctx: ReturnType<typeof useModelAnimContext>
  readonly vp: ReturnType<typeof useModelAnimViewport>
  readonly actionBarOverlayProps: ComputedRef<TOverlay>
  readonly canOpenBlockbench: ComputedRef<boolean>
  readonly openingBlockbench: Ref<boolean>
  readonly t: (key: string, params?: Record<string, unknown>) => string
}) {
  const { session, ctx, vp, t } = opts
  const hasActiveClip = computed(() => ctx.effectiveClips.value.length > 0)
  const statusRigLabel = computed(() => {
    const key = resolveRigSourceKey(ctx.previewRig.rigSource.value)
    return key ? t(`studioEditor.modelAnim.previewRig.${key}`) : ''
  })
  const statusBoneMatch = computed(() => {
    const bm = ctx.boneMatch.value
    if (!ctx.hasModel.value || !hasActiveClip.value || bm.totalTrackBones === 0) return ''
    return t('studioEditor.modelAnim.previewRig.diagMatched', {
      matched: bm.matchedCount,
      total: bm.totalTrackBones
    })
  })
  const actionBarProps = computed(() => ({
    ...opts.actionBarOverlayProps.value,
    submode: session.submode.value,
    canSwitch3d: ctx.canSwitch3d.value,
    canUndo: ctx.canUndo.value,
    canRedo: ctx.canRedo.value,
    dirty: ctx.dirty.value,
    externalChanged: session.externalChanged.value,
    recording: vp.recording.value,
    tabState: vp.tabState.value,
    profile: ctx.effectiveProfile.value,
    boxSelectActive: vp.boxSelectActive.value,
    canOpenBlockbench: opts.canOpenBlockbench.value,
    openingBlockbench: opts.openingBlockbench.value,
    showPreviewRigPicker: ctx.showPreviewRigPicker.value,
    previewRig: ctx.previewRig,
    hasActiveClip: hasActiveClip.value
  }))
  const viewportCanvasProps = computed(() => ({
    hasModel: ctx.hasModel.value,
    canPickPreviewRig: ctx.showPreviewRigPicker.value,
    rigLoading: ctx.previewRig.loadingRig.value,
    tabState: vp.tabState.value,
    slots: vp.slots.value,
    activeViewportIndex: vp.activeViewportIndex.value,
    marqueeBox: vp.marqueeBox.value,
    contextLost: vp.contextLost.value,
    outOfBoundsCount: vp.outOfBoundsIds.value.length
  }))
  return { statusRigLabel, statusBoneMatch, actionBarProps, viewportCanvasProps }
}
