/** 模型与动作编辑器 Agent 协同、草稿提案、渲染器 RPC 与高语义工具 IPC 入参 zod schema。 */
import { z } from 'zod'

const idSchema = z.string().trim().min(1).max(128)
const pathSchema = z.string().trim().min(1).max(1024)
const vec3Schema = z.tuple([z.number().finite(), z.number().finite(), z.number().finite()])
const vec2Schema = z.tuple([z.number().finite(), z.number().finite()])
const animTargetSchema = z.enum(['draft', 'live'])

export const animDraftPreviewSchema = z.object({ tabId: idSchema }).strict()
export const animDraftApplySchema = z
  .object({
    tabId: idSchema,
    overwrite: z.boolean().optional(),
    notifyRenderer: z.boolean().optional()
  })
  .strict()
export const animDraftDiscardSchema = z
  .object({ tabId: idSchema, notifyRenderer: z.boolean().optional() })
  .strict()

export const animValidateSaveSchema = z
  .object({
    tabId: idSchema,
    targetPlatform: z.enum(['bedrock', 'geckolib4', 'player_animator', 'all']).optional(),
    confirmSave: z.boolean().optional(),
    includeDraft: z.boolean().optional(),
    overwrite: z.boolean().optional(),
    mcdkSaveId: z
      .string()
      .regex(/^s[0-9a-f]{10}$/)
      .optional()
  })
  .strict()

const previewModelStateSchema = z
  .object({
    kind: z.enum(['builtin', 'project', 'external']),
    variant: z.enum(['steve', 'alex']).optional(),
    filePath: pathSchema.nullable().optional(),
    relativePath: pathSchema.nullable().optional(),
    name: z.string().trim().min(1).max(128).nullable().optional(),
    contentHash: z
      .string()
      .trim()
      .regex(/^[a-f0-9]{16,64}$/i)
      .nullable()
      .optional(),
    rawText: z
      .string()
      .max(16 * 1024 * 1024)
      .nullable()
      .optional(),
    fileExt: z.enum(['.geo.json', '.bbmodel']).nullable().optional()
  })
  .strict()

const attachmentStateSchema = z
  .object({
    id: idSchema,
    filePath: pathSchema,
    targetBone: z.string().trim().min(1).max(128),
    offset: vec3Schema,
    rotationDeg: vec3Schema,
    scale: vec3Schema
  })
  .strict()

export const syncAnimMetaSchema = z
  .object({
    tabId: idSchema,
    previewModel: previewModelStateSchema.nullable().optional(),
    attachments: z.array(attachmentStateSchema).max(32).optional(),
    notifyRenderer: z.boolean().optional()
  })
  .strict()

export const rendererRpcReplySchema = z
  .object({
    requestId: idSchema,
    ok: z.boolean(),
    result: z.unknown().optional(),
    errorCode: z.string().trim().min(1).max(128).optional(),
    errorMessage: z.string().max(1024).optional()
  })
  .strict()

export const animSessionsSchema = z.object({ projectId: idSchema.optional() }).strict()

export const animOpenSchema = z
  .object({
    projectId: idSchema,
    filePath: pathSchema.optional(),
    animationPath: pathSchema.optional(),
    builtinVariant: z.enum(['steve', 'alex']).optional(),
    clipName: z.string().trim().min(1).max(128).optional(),
    focus: z.boolean().optional()
  })
  .strict()

export const animInspectSchema = z
  .object({
    tabId: idSchema,
    target: animTargetSchema.optional(),
    clipName: z.string().trim().min(1).max(128).optional(),
    timeSec: z.number().finite().min(0).max(3600).optional(),
    includeTracks: z.boolean().optional(),
    includeAllCubes: z.boolean().optional(),
    includeValidation: z.boolean().optional()
  })
  .strict()

export const animRenderSheetSchema = z
  .object({
    tabId: idSchema,
    target: z.enum(['live', 'draft', 'overlay']).optional(),
    clipName: z.string().trim().min(1).max(128).optional(),
    timestamps: z.array(z.number().finite().min(0).max(3600)).min(1).max(8).optional(),
    views: z
      .array(z.enum(['three_quarter', 'front', 'side', 'top']))
      .min(1)
      .max(4)
      .optional(),
    cellWidth: z.number().int().min(128).max(512).optional(),
    cellHeight: z.number().int().min(128).max(512).optional(),
    showGuides: z.boolean().optional()
  })
  .strict()

export const animPoseIkSchema = z
  .object({
    tabId: idSchema,
    target: animTargetSchema.optional(),
    clipName: z.string().trim().min(1).max(128).optional(),
    timeSec: z.number().finite().min(0).max(3600).optional(),
    pelvis: z
      .object({
        positionOffset: vec3Schema.optional(),
        rotationDeg: vec3Schema.optional(),
        targetWorld: vec3Schema.optional()
      })
      .strict()
      .optional(),
    chest: z
      .object({
        mode: z.enum(['chest_move', 'aim']),
        targetWorld: vec3Schema.optional(),
        rotationDeg: vec3Schema.optional(),
        stiffness: z.number().finite().min(0).max(1).optional()
      })
      .strict()
      .optional(),
    head: z
      .object({ lookAtWorld: vec3Schema.optional(), rotationDeg: vec3Schema.optional() })
      .strict()
      .optional(),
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
      .optional(),
    groundFeet: z.boolean().optional(),
    lockTorso: z.boolean().optional(),
    mirror: z.enum(['left_to_right', 'right_to_left', 'swap']).optional(),
    resetLocal: z.enum(['all', 'upper_body', 'lower_body', 'limbs']).optional(),
    interpolation: z.enum(['linear', 'catmullrom', 'step', 'bezier']).optional()
  })
  .strict()

export const animSimulatePhysicsSchema = z
  .object({
    tabId: idSchema,
    target: animTargetSchema.optional(),
    clipName: z.string().trim().min(1).max(128).optional(),
    mode: z.enum(['throw_catch', 'apex_aim', 'obb_bounce', 'secondary_spring', 'space_switch']),
    boneName: z.string().trim().min(1).max(128),
    startTimeSec: z.number().finite().min(0).max(3600).optional(),
    endTimeSec: z.number().finite().min(0).max(3600).optional(),
    startPos: vec3Schema.optional(),
    apexPos: vec3Schema.optional(),
    targetPos: vec3Schema.optional(),
    arcHeightOffset: z.number().finite().min(0.1).max(500).optional(),
    initialVelocity: vec3Schema.optional(),
    initialAngularVelDeg: vec3Schema.optional(),
    gravityY: z.number().finite().min(-5000).max(0).optional(),
    groundY: z.number().finite().min(-500).max(500).optional(),
    restitution: z.number().finite().min(0).max(1).optional(),
    friction: z.number().finite().min(0).max(2).optional(),
    springChainId: z.string().trim().min(1).max(64).optional(),
    spaceTarget: z.enum(['world', 'parent', 'bone']).optional(),
    spaceReferenceBone: z.string().trim().min(1).max(128).optional(),
    posTolerance: z.number().finite().min(0.001).max(10).optional(),
    rotToleranceDeg: z.number().finite().min(0.01).max(45).optional()
  })
  .strict()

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
    combatId: idSchema.optional(),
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

export const animEditTimelineSchema = z
  .object({
    tabId: idSchema,
    target: animTargetSchema.optional(),
    clipName: z.string().trim().min(1).max(128).optional(),
    label: z.string().trim().min(1).max(80).optional(),
    steps: z.array(timelineStepSchema).min(1).max(64)
  })
  .strict()

export const animRigConfigSchema = z
  .object({
    tabId: idSchema,
    target: animTargetSchema.optional(),
    action: z.enum([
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
    ]),
    previewVariant: z.enum(['steve', 'alex']).optional(),
    previewModelPath: pathSchema.optional(),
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
      .optional(),
    stancePatch: z
      .object({
        enabled: z.boolean().optional(),
        squatDepth: z.number().finite().min(0).max(1).optional(),
        armBend: z.number().finite().min(0).max(1).optional(),
        captureFromClipTimeSec: z.number().finite().min(0).max(3600).optional()
      })
      .strict()
      .optional(),
    propSpec: z
      .object({
        id: idSchema.optional(),
        filePath: pathSchema,
        targetBone: z.string().trim().min(1).max(128),
        offset: vec3Schema.optional(),
        rotationDeg: vec3Schema.optional(),
        scale: vec3Schema.optional()
      })
      .strict()
      .optional(),
    propId: idSchema.optional(),
    poseName: z.string().trim().min(1).max(128).optional(),
    poseScope: z.enum(['all', 'upper_body', 'lower_body']).optional(),
    clipName: z.string().trim().min(1).max(128).optional(),
    timeSec: z.number().finite().min(0).max(3600).optional()
  })
  .strict()
