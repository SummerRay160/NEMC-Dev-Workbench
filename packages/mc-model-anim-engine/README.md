# @workbench/mc-model-anim-engine

跨版本纯 TypeScript Minecraft 模型与动作核心引擎，承载版本中立场景 IR、格式能力档案、纯 TS Molang 解析与求值、前向运动学、双端格式 Codec、平台无关几何构建、动画求值与骨架自动绑定。

## 核心模块

- `ir/`：场景节点、动画轨道、控制器状态机、骨骼角色与物理 Sidecar 元数据（`RigPhysicsMeta`、`RigSidecarDocument`、`SingleSegmentBendConfig`、`DeformationMode`、`TorsoSplitMode`、`StanceBasePoseConfig`、`VirtualTorsoExpansionMeta`）。
- `profile/`：8 种模型格式能力档案与查询接口。
- `molang/`：无 `eval` 的纯 TS Molang 词法、AST 求值与取反器。
- `math/`：向量矩阵、四元数/欧拉角、Bezier/Catmull-Rom 曲线、Box/Per-Face UV、枢轴补偿与场景前向运动学（`solveSceneForwardKinematics`、`compileFkHierarchy`、`solveSceneFkIntoBuffers`）。
- `codec/`：Bedrock `.geo.json`/`.animation.json`/`.entity.json`/`.animation_controllers.json`（含 JSONC Span 写回与 `resolveMinimalBedrockGeoVersion` 对含 Per-Face UV 的 `bedrock_old` 自动升版至 `1.12.0`）、`.bbmodel`、Java Block/Modded Entity/GeckoLib 4（含 `uv_rotation` 与 `displaySlots` 诊断）与 PlayerAnimationLib；`flat-rig-bake.ts`（`bakeHierarchicalClipToFlatSixBone`）支持将分层多段躯干与站姿基准偏移按枢轴补偿烘焙为平级 6 骨 Bedrock（`bedrock_6`）或含 `bend` 的 PAL（`pal`），统一输出 `'ZYX'` 多轴 `(pitch, yaw, roll)`，默认对 PAL 启用第一人称手臂位移隔离（`isolateFirstPersonArms`），并对分段躯干平级合并发射 `flat_bake_torso_step_diff` 非阻断近似差异诊断。
- `render-data/`：纯 TypedArray Cube、TextureMesh、蒙皮网格几何数据构建与纯 TS DQS 体素蒙皮管线：`dqs-skinning.ts`（`SkinnedVoxelMeshData`、`evaluateDqsSkinningCpu`、`blendFourSlotDualQuats`、`sortAndNormalizeVertexSkinWeights`，强制 4 槽降序主导骨排序与 `||qr_sum|| <= 1e-6` 零模长刚体兜底）、`skinned-voxel-geometry.ts`（`buildSubdividedSkinnedBoxData`：动态 `[yMin, yMax]`、旋转 Cube 主轴对齐、6–8 环焊接位置/权重与面法线/UV 拆分、Box/Per-Face/Flipbook 全保真映射及外衣层环 Y 平面对齐）与 `dqs-limb-and-torso.ts`（`buildSubdividedTorsoMesh`、`buildSubdividedLimbMesh`、枢轴对齐 Smoothstep/Bernstein 权重及手持挂件计划）。
- `animation/`：剪辑预编译求值、Clamped Bezier、Euler Filter（`unwrapEulerPair`、`unwrapEulerTrack`）、旧版 6 骨平级剪辑在双段/三段躯干骨架上的非破坏补偿（`applyLegacySixBoneCompensation` 与读取 `waistNode.origin` 的 `writeVirtualTorsoPoses`）、叠播（`stackAnimations`）、Interval/Tween/Additive 编辑算子、姿态运动学诊断（`diagnosePoseKinematics`）、导出兼容性诊断（`diagnoseClipExportCompatibility`）与状态机运行时。
- `rig/`：程序化标准玩家人偶、Auto-Rig 语义识别（`inferRigPhysicsMeta`）、Sidecar 校验与骨骼重载归一化（`validateRigSidecarDocument`、`validatePoseLibraryEntries`、`normalizeRigMeta`）、非破坏式单段肢体弯折与双轨躯干拆分扩展（`expandSingleSegmentBendRig`、`canSplitTorso`、`applyTorsoSplit`、`buildBendGeoDocument`、`torso-split-geom.ts`，支持 `two_seg_legacy` 与 `three_seg` 三段刚性脊柱盒、`[12, 16, 20, 24]` 参数化枢轴、阶梯 `inflate`、最高 `3.0 px` 自适应 `seamOverlap` 钳位至下段顶面、`isOuter` 保边封盖与 `1.000x` 等密度侧面 UV 延伸）、战斗姿态基准求解与合成逆减烘焙（`computeStancePoseFromDepth`、`composePoseWithStance`、`subtractStanceFromBoneDelta`、`bakeStancePoseToClip`）以及战斗帧窗口导出（`buildCombatFrameExport`）。
- `ik/`：Swing-Twist 关节限位（`joint-limits.ts`：`decomposeSwingTwist`、`clampRotationSwingTwist`、`clampEulerWithLimit`，求解迭代内纯四元数 Swing-Twist 与单轴铰链钳制无欧拉截断万向节翻转）、极向量参考空间与共线法平面连续性（`ik-pole-math.ts`：胸腰/骨盆局部极向量映射与 `0.02..0.45` 平滑过渡）、解析式 2-Bone IK 与单骨 Aim-IK（`two-bone-ik.ts`：`solveTwoBoneIk`、`solveSingleBoneAimIk`，支持 `prevBendDir` 连续法平面与残差/直腿门控铰链扭转对齐），以及预分配 `Float64Array` 零堆分配全身 FBIK 求解器（`fbik-solver.ts`、`fbik-leg-ik.ts`、`fbik-torso-follow.ts`、`fbik-spine-pass.ts`、`fbik-spine-recovery.ts`、`fbik-pose-controls.ts`：`createFbikRigContext` 固定含 `head` 在内的中轴扭转轴 `[0, 1, 0]` 与 `soleHalfDepths`/`pelvisBoneIndex` 缓存、`createFbikWorkspace`、`solveFullBodyIk` 解析双骨腿部 IK、站直初始 `initReach` 零弯膝零跳变基线、骨盆双腿可达域限位、无独立脚骨脚底旋转抬升补偿、Twist-Swing 解耦耦合脊柱步〔`0.88` 伸展死区、XZ 偏航优先、超 `0.96` 死区低权重前倾与无状态弹性回正至 `restLocalQuats`〕及单次胸椎联动的 `FbikLookAtConstraint` 头部注视约束）。
- `physics/`：与第三方物理库隔离的纯 TS 物理端口契约（`PhysicsWorldPort`）、抛物线弧顶逆向瞄准（`solveParabolicArcFromApex`、`solveParabolicArcFromTarget`）、父子/世界空间连续切换烘焙（`switchBoneTransformSpace`、`bakeBoneTransformSpaceRange`）与次级弹簧链模拟烘焙（`simulateSecondarySpringChain`、`bakeSecondaryChainToClip`）。
- `unbake/`：密集物理采样轨道的连续欧拉解缠、保留碰撞反弹尖峰的 RDP 抽稀与 Clamped Bezier 切线拟合（`unbakeSamplesToBoneTracks`）。

## 边界约定

- 仅允许依赖 `@workbench/shared`，严禁引入 `electron`、`three`、`vue`、`naive-ui`、`pinia`、Node 内置模块或应用层代码。
- 通过 `src/index.ts` 提供唯一公开出口，逻辑分支仅依据能力档案标志位，不硬编码特定平台路径。

## 测试

`pnpm --filter @workbench/mc-model-anim-engine test`
