/** 视口 DQS 姿态同步、构建键计算与姿态代次（poseEpoch）标记。 */
import type { Ref } from 'vue'
import type {
  RigPhysicsMeta,
  SceneDocument,
  SingleSegmentBendConfig,
  StanceBasePoseConfig
} from '@workbench/mc-model-anim-engine'
import * as THREE from 'three'
import type { AssembledSceneGraph } from '../../rendering'
import type {
  IkRigOverlayConfig,
  MotionTrailOverlayConfig,
  OnionSkinOverlayConfig
} from '../../viewport'
import { resolveEffectiveDeformationMode } from '../rig/rig-sidecar-codec'
import type {
  MovingGroundOverlayHook,
  ParticlePreviewOverlayHook,
  ViewportOverlayHooks
} from './viewport-overlay-runtime'

interface OverlayExtrasExtensions {
  readonly stanceBasePose?: Ref<StanceBasePoseConfig>
  readonly trailConfig?: Ref<MotionTrailOverlayConfig>
  readonly onionConfig?: Ref<OnionSkinOverlayConfig>
  readonly movingGround?: Ref<{
    readonly enabled: boolean
    readonly speed: number
    readonly angleDeg: number
  }>
  readonly rigMeta?: Ref<RigPhysicsMeta | null>
  readonly ikConfig?: Ref<IkRigOverlayConfig>
  readonly ikActiveHandleKey?: Ref<string | null>
  readonly ikPinnedChainIds?: Ref<ReadonlySet<string>>
  readonly ikClampedBones?: Ref<ReadonlySet<string>>
}

const DEFAULT_TRAIL: MotionTrailOverlayConfig = { enabled: false }
const DEFAULT_ONION: OnionSkinOverlayConfig = {
  enabled: false,
  preCount: 2,
  postCount: 2,
  frameStep: 1,
  wireframe: false,
  fps: 30
}
const DEFAULT_IK: IkRigOverlayConfig = {
  ikEnabled: false,
  showPoleVectors: true,
  showJointLimits: true
}

function buildIkOverlayExtras(ext: OverlayExtrasExtensions) {
  return {
    rigMeta: ext.rigMeta?.value ?? null,
    ikConfig: ext.ikConfig?.value ?? DEFAULT_IK,
    ikActiveHandleKey: ext.ikActiveHandleKey?.value ?? null,
    ikPinnedChainIds: ext.ikPinnedChainIds?.value,
    ikClampedBones: ext.ikClampedBones?.value
  }
}

/** 构造视口叠加层同步所需的配置与 IK 状态载荷。 */
export function buildViewportOverlayExtras(
  ext: OverlayExtrasExtensions | undefined,
  displayModeActive: boolean
) {
  if (!ext) {
    return {
      stanceBasePose: undefined,
      trailConfig: DEFAULT_TRAIL,
      onionConfig: DEFAULT_ONION,
      movingGround: undefined,
      displayModeActive,
      hideHelpers: false,
      rigMeta: null,
      ikConfig: DEFAULT_IK
    }
  }
  return {
    stanceBasePose: ext.stanceBasePose?.value,
    trailConfig: ext.trailConfig?.value ?? DEFAULT_TRAIL,
    onionConfig: ext.onionConfig?.value ?? DEFAULT_ONION,
    movingGround: ext.movingGround?.value,
    displayModeActive,
    hideHelpers: false,
    ...buildIkOverlayExtras(ext)
  }
}

/** 创建带标准 Minecraft 顶光与环境光的 Three.js 基础场景容器。 */
export function makeViewportBaseScene(): THREE.Scene {
  const scene = new THREE.Scene()
  const dir = new THREE.DirectionalLight(0xffffff, 0.55)
  dir.position.set(18, 36, 24)
  scene.add(new THREE.AmbientLight(0xffffff, 0.72), dir)
  return scene
}

/** 创建视口动态地面与粒子预览叠层钩子。 */
export function createViewportOverlayHooks(
  mg: {
    readonly mesh: THREE.Object3D
    step(o: {
      enabled: boolean
      speed: number
      angleDeg: number
      dtSec: number
      playing: boolean
    }): void
    dispose(): void
  },
  pp: {
    triggerBurst(o: { position: readonly [number, number, number] }): void
    step(dt: number): void
    dispose(): void
  }
): ViewportOverlayHooks {
  const movingGround: MovingGroundOverlayHook = {
    root: mg.mesh,
    sync: (o) => mg.step({ ...o, dtSec: o.dt }),
    dispose: () => mg.dispose()
  }
  const particlePreview: ParticlePreviewOverlayHook = {
    triggerBurst: (o) => pp.triggerBurst({ position: o.position ?? [0, 0, 0] }),
    step: (dt) => pp.step(dt),
    dispose: () => pp.dispose()
  }
  return { movingGround, particlePreview }
}

/** 提取影响 DQS 细分网格构建的结构键值。 */
export function resolveDqsBuildKey(
  bendConfig: SingleSegmentBendConfig | undefined,
  sourceDoc: SceneDocument | null | undefined
): string {
  if (!bendConfig?.enabled || !sourceDoc) return 'off'
  if (resolveEffectiveDeformationMode(bendConfig) !== 'flexible_dqs') return 'rigid'
  const rings = bendConfig.dqsRingCount ?? 7
  const splitTorso = bendConfig.splitTorso ? '1' : '0'
  const torsoMode = bendConfig.torsoSplitMode ?? 'two_seg_legacy'
  return `dqs:${rings}:${splitTorso}:${torsoMode}:${bendConfig.splitRatio ?? 0.5}:${bendConfig.torsoSplitRatio ?? 0.5}`
}

/** 解析当前正在生效的 DQS 源文档引用（非柔性模式下返回 null 以维持增量修补）。 */
export function resolveActiveDqsSourceDoc(
  bendConfig: SingleSegmentBendConfig | undefined,
  sourceDoc: SceneDocument | null | undefined
): SceneDocument | null {
  if (!bendConfig?.enabled || !sourceDoc) return null
  return resolveEffectiveDeformationMode(bendConfig) === 'flexible_dqs' ? sourceDoc : null
}

/** 递增并返回场景图上的单调姿态代次计数。 */
export function bumpGraphPoseEpoch(graph: AssembledSceneGraph | null): number {
  if (!graph) return 0
  const prev =
    typeof graph.root.userData?.currentPoseEpoch === 'number'
      ? (graph.root.userData.currentPoseEpoch as number)
      : 0
  const next = prev + 1
  graph.root.userData.currentPoseEpoch = next
  return next
}

/** 读取场景图当前的姿态代次计数。 */
export function readGraphPoseEpoch(graph: AssembledSceneGraph | null, fallbackEpoch = 0): number {
  const cur = graph?.root.userData?.currentPoseEpoch
  return typeof cur === 'number' ? cur : fallbackEpoch
}

/** 刷新场景图姿态并更新 Gizmo 目标位置（用于骨骼拖拽预览）。 */
export function syncGizmoTargetToObject(
  gizmo: {
    setTarget(
      worldPos: readonly [number, number, number],
      target: THREE.Object3D | null,
      parentBone?: THREE.Object3D | null
    ): void
  },
  obj: THREE.Object3D | undefined,
  parentObj: THREE.Object3D | undefined
): void {
  if (!obj) return
  obj.updateMatrixWorld(true)
  const worldPos = new THREE.Vector3()
  obj.getWorldPosition(worldPos)
  gizmo.setTarget([worldPos.x, worldPos.y, worldPos.z], obj, parentObj ?? null)
}

/** 同步主图与第一人称手部图的全部 DQS 骨骼对偶四元数姿态块并更新姿态代次。 */
export function syncRuntimeDqsPoses(rt: {
  readonly graph: AssembledSceneGraph | null
  readonly fpGraph: AssembledSceneGraph | null
  readonly poseEpoch: number
}): void {
  if (rt.graph) {
    rt.graph.root.userData.currentPoseEpoch = Math.max(
      rt.poseEpoch,
      readGraphPoseEpoch(rt.graph, rt.poseEpoch)
    )
    rt.graph.dqsController?.syncPoses()
  }
  if (rt.fpGraph) {
    rt.fpGraph.root.userData.currentPoseEpoch = Math.max(
      rt.poseEpoch,
      readGraphPoseEpoch(rt.fpGraph, rt.poseEpoch)
    )
    rt.fpGraph.dqsController?.syncPoses()
  }
}
