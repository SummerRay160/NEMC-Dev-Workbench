/** 编辑器 · 模型动作（FBIK 姿态控制、Rapier3D 物理烘焙、时间轴原子批量编辑与骨骼装配）。 */
import { z } from 'zod'
import { defineTool } from '../define'
import { animTabIdSchema } from './studio-anim.tools'

const targetSchema = z
  .enum(['draft', 'live'])
  .default('draft')
  .describe('操作目标：draft（默认，隔离草稿轨道）或 live（直接作用于实时画布）')

const vec3Schema = z.tuple([z.number().finite(), z.number().finite(), z.number().finite()])
const vec2Schema = z.tuple([z.number().finite(), z.number().finite()])

export const studioAnimPoseIk = defineTool({
  name: 'studio_anim_pose_ik',
  group: 'studio_anim',
  risk: 'local',
  title: 'FBIK 全身语义姿态控制',
  description:
    '基于角色语义的 FBIK 全身与局部姿态控制：支持骨盆（pelvis）位移/旋转、胸腔（chest：chest_move 带转 / aim 朝向）、头部注视（head）、四肢末端 IK（arm_l/arm_r/leg_l/leg_r）、一键双脚接地（groundFeet）、左右镜像与中心局部复位，默认写入 draft。rotationDeg 与 studio_anim_inspect.bones[].localRotDeg 同属编辑器内部右手系，落盘 Bedrock .animation.json 时自动执行旋转 (-rx, -ry, rz) 与位移 (-px, py, pz) 坐标转换。',
  input: {
    tabId: animTabIdSchema,
    target: targetSchema,
    clipName: z.string().trim().min(1).max(128).optional().describe('目标剪辑名'),
    timeSec: z.number().finite().min(0).max(3600).default(0).describe('K 帧时刻（秒），默认 0'),
    pelvis: z
      .object({
        positionOffset: vec3Schema.optional(),
        rotationDeg: vec3Schema.optional(),
        targetWorld: vec3Schema.optional()
      })
      .strict()
      .optional()
      .describe('骨盆位移/旋转约束'),
    chest: z
      .object({
        mode: z.enum(['chest_move', 'aim']),
        targetWorld: vec3Schema.optional(),
        rotationDeg: vec3Schema.optional(),
        stiffness: z.number().finite().min(0).max(1).optional()
      })
      .strict()
      .optional()
      .describe('胸腔联动或朝向约束'),
    head: z
      .object({
        lookAtWorld: vec3Schema.optional(),
        rotationDeg: vec3Schema.optional()
      })
      .strict()
      .optional()
      .describe('头部注视目标或局部欧拉角'),
    limbs: z
      .array(
        z
          .object({
            chain: z.enum(['arm_l', 'arm_r', 'leg_l', 'leg_r']),
            targetWorld: vec3Schema,
            poleDirection: vec3Schema.optional(),
            blend: z.number().finite().min(0).max(1).optional()
          })
          .strict()
      )
      .max(4)
      .optional()
      .describe('四肢末端 IK 目标列表'),
    groundFeet: z
      .boolean()
      .optional()
      .describe(
        '计算脚底最低 Y 并调整双腿与骨盆的最近公共祖先骨骼（如 root 或 pelvis）的 position.y 使双脚贴合 y=0 地面'
      ),
    lockTorso: z
      .boolean()
      .optional()
      .describe(
        '四肢 IK 求解时是否锁定躯干（body/waist）不参与肩部代偿，默认 true（保护分层动画结构）；传 false 允许躯干随伸展联动'
      ),
    mirror: z.enum(['left_to_right', 'right_to_left', 'swap']).optional().describe('左右姿态镜像'),
    resetLocal: z
      .enum(['all', 'upper_body', 'lower_body', 'limbs'])
      .optional()
      .describe('局部复位'),
    interpolation: z
      .enum(['linear', 'catmullrom', 'step', 'bezier'])
      .optional()
      .describe('插值方式')
  },
  run: async (args, { call }) => call('studio-editor:anim-pose-ik', args)
})

export const studioAnimSimulatePhysics = defineTool({
  name: 'studio_anim_simulate_physics',
  group: 'studio_anim',
  risk: 'local',
  title: '物理模拟与自动抽稀烘焙',
  description:
    '执行刚体抛接（throw_catch）、弧顶逆向瞄准（apex_aim）、OBB 碰撞弹跳滚停（obb_bounce）、次级弹簧链（secondary_spring）或父子空间切换烘焙（space_switch），自动抽稀降噪写入 draft 轨道并返回弧顶与碰撞弹跳时间戳。',
  input: {
    tabId: animTabIdSchema,
    target: targetSchema,
    clipName: z.string().trim().min(1).max(128).optional().describe('目标剪辑名'),
    mode: z
      .enum(['throw_catch', 'apex_aim', 'obb_bounce', 'secondary_spring', 'space_switch'])
      .describe('物理模式'),
    boneName: z
      .string()
      .trim()
      .min(1)
      .max(128)
      .describe('目标骨骼（刚体抛接/弹跳/空间切换）或弹簧链根骨骼'),
    startTimeSec: z.number().finite().min(0).max(3600).default(0).describe('起始时刻（秒）'),
    endTimeSec: z.number().finite().min(0).max(3600).optional().describe('结束时刻（秒）'),
    startPos: vec3Schema.optional().describe('起始位置'),
    apexPos: vec3Schema.optional().describe('弧顶位置（apex_aim 可选）'),
    targetPos: vec3Schema.optional().describe('落点目标位置'),
    arcHeightOffset: z.number().finite().min(0.1).max(500).optional().describe('相对弧高偏移'),
    initialVelocity: vec3Schema.optional().describe('初始线速度'),
    initialAngularVelDeg: vec3Schema.optional().describe('初始角速度（度/秒）'),
    gravityY: z.number().finite().min(-5000).max(0).optional().describe('重力加速度 Y'),
    groundY: z.number().finite().min(-500).max(500).optional().describe('地面高度 Y'),
    restitution: z.number().finite().min(0).max(1).optional().describe('弹性系数'),
    friction: z.number().finite().min(0).max(2).optional().describe('摩擦系数'),
    springChainId: z.string().trim().min(1).max(64).optional().describe('次级弹簧链 ID'),
    spaceTarget: z.enum(['world', 'parent', 'bone']).optional().describe('空间切换目标'),
    spaceReferenceBone: z.string().trim().min(1).max(128).optional().describe('参考骨骼名'),
    posTolerance: z.number().finite().min(0.001).max(10).optional().describe('位置抽稀误差阈值'),
    rotToleranceDeg: z.number().finite().min(0.01).max(45).optional().describe('旋转抽稀误差阈值')
  },
  run: async (args, { call }) => call('studio-editor:anim-simulate-physics', args)
})

const timelineStepSchema = z
  .object({
    op: z.enum([
      'set_keyframe',
      'delete_keyframe',
      'set_interpolation',
      'set_bezier_handles',
      'scale_speed',
      'mirror_pose',
      'euler_filter',
      'set_combat_window',
      'delete_combat_window',
      'set_effect_event',
      'delete_effect_event',
      'set_clip_meta'
    ]),
    boneName: z.string().trim().min(1).max(128).optional(),
    channel: z.enum(['rotation', 'position', 'scale']).optional(),
    timeSec: z.number().finite().min(0).max(3600).optional(),
    value: vec3Schema.optional(),
    preValue: vec3Schema.optional(),
    postValue: vec3Schema.optional(),
    interpolation: z.enum(['linear', 'catmullrom', 'step', 'bezier']).optional(),
    bezierIn: vec2Schema.optional(),
    bezierOut: vec2Schema.optional(),
    startTimeSec: z.number().finite().min(0).max(3600).optional(),
    endTimeSec: z.number().finite().min(0).max(3600).optional(),
    speedScale: z.number().finite().min(0.05).max(20).optional(),
    mirrorMode: z.enum(['left_to_right', 'right_to_left', 'swap']).optional(),
    combatId: z.string().trim().min(1).max(128).optional(),
    combatKind: z.enum(['windup', 'active', 'hitstop', 'cancel', 'recovery']).optional(),
    label: z.string().trim().min(1).max(128).optional(),
    effectKind: z.enum(['sound_effects', 'particle_effects', 'timeline_events']).optional(),
    effectName: z.string().trim().min(1).max(256).optional(),
    effectLocator: z.string().trim().min(1).max(128).optional(),
    effectPreEffectScript: z.string().max(1024).optional(),
    clipLengthSec: z.number().finite().min(0.01).max(3600).optional(),
    loopMode: z.enum(['loop', 'once', 'hold_on_last_frame']).optional(),
    overridePreviousAnimation: z.boolean().optional(),
    animTimeUpdate: z.string().max(1024).optional(),
    blendWeight: z.string().max(512).optional(),
    startDelay: z.string().max(512).optional(),
    loopDelay: z.string().max(512).optional(),
    extraFields: z.looseObject({}).optional()
  })
  .strict()

export const studioAnimEditTimeline = defineTool({
  name: 'studio_anim_edit_timeline',
  group: 'studio_anim',
  risk: 'local',
  title: '原子批量编辑动作时间轴',
  description:
    '原子批量编辑时间轴（最多 64 步扁平操作，默认写入 draft）：增删关键帧、插值与贝塞尔手柄、倍速缩放、对称镜像、欧拉角滤波、战斗帧窗口、音效/粒子/脚本事件轨与剪辑元信息；任一步失败整体回滚。坐标系约定：rotation/position 的 value 使用编辑器内部右手系（与 studio_anim_inspect 返回的 localRotDeg/localPos 一致），保存为 Bedrock .animation.json 时自动转换为旋转 (-rx, -ry, rz) 与位移 (-px, py, pz)。',
  input: {
    tabId: animTabIdSchema,
    target: targetSchema,
    clipName: z.string().trim().min(1).max(128).optional().describe('目标剪辑名'),
    label: z.string().trim().min(1).max(80).optional().describe('草稿标签说明'),
    steps: z
      .array(timelineStepSchema)
      .min(1)
      .max(64)
      .describe('按顺序执行的扁平时间轴步骤（1~64 步）')
  },
  run: async (args, { call }) => call('studio-editor:anim-edit-timeline', args)
})

export const studioAnimRigConfig = defineTool({
  name: 'studio_anim_rig_config',
  group: 'studio_anim',
  risk: 'local',
  title: '骨骼装配与预览人偶配置',
  description:
    '管理骨骼装配、3 段 DQS 弯折、战斗姿态基准（stanceBasePose）、预览模型切换（steve/alex 或项目模型）、附着预览道具以及模型局部姿态库读写（list_poses/save_pose/apply_pose/delete_pose）。',
  input: {
    tabId: animTabIdSchema,
    target: targetSchema,
    action: z
      .enum([
        'get',
        'auto_rig',
        'set_dqs_bend',
        'set_stance_pose',
        'switch_preview_model',
        'attach_prop',
        'remove_prop',
        'list_poses',
        'save_pose',
        'apply_pose',
        'delete_pose'
      ])
      .describe('配置或姿态库操作'),
    previewVariant: z.enum(['steve', 'alex']).optional().describe('内置人偶变体'),
    previewModelPath: z.string().trim().min(1).max(1024).optional().describe('项目预览模型路径'),
    bendPatch: z
      .object({
        enabled: z.boolean().optional(),
        deformationMode: z.enum(['flexible_dqs', 'rigid_approx']).optional(),
        splitTorso: z.boolean().optional(),
        torsoSplitMode: z.enum(['two_seg_legacy', 'three_seg']).optional(),
        torsoSplitRatio: z.number().finite().min(0.3).max(0.7).optional(),
        dqsRingCount: z.number().int().min(6).max(8).optional()
      })
      .strict()
      .optional()
      .describe('DQS 弯折配置补丁'),
    stancePatch: z
      .object({
        enabled: z.boolean().optional(),
        squatDepth: z.number().finite().min(0).max(1).optional(),
        armBend: z.number().finite().min(0).max(1).optional(),
        captureFromClipTimeSec: z.number().finite().min(0).max(3600).optional()
      })
      .strict()
      .optional()
      .describe('战斗基准姿态补丁'),
    propSpec: z
      .object({
        id: z.string().trim().min(1).max(64).optional(),
        filePath: z.string().trim().min(1).max(1024),
        targetBone: z.string().trim().min(1).max(128),
        offset: vec3Schema.optional(),
        rotationDeg: vec3Schema.optional(),
        scale: vec3Schema.optional()
      })
      .strict()
      .optional()
      .describe('挂接预览道具规格'),
    propId: z.string().trim().min(1).max(64).optional().describe('要移除的道具 ID'),
    poseName: z.string().trim().min(1).max(128).optional().describe('姿态库条目名'),
    poseScope: z.enum(['all', 'upper_body', 'lower_body']).optional().describe('姿态作用范围'),
    clipName: z.string().trim().min(1).max(128).optional().describe('目标剪辑名'),
    timeSec: z.number().finite().min(0).max(3600).optional().describe('采样或应用时刻（秒）')
  },
  run: async (args, { call }) => call('studio-editor:anim-rig-config', args)
})
