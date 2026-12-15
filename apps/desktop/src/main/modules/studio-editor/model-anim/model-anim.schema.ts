/** 模型、动作与纹理编辑器 IPC 入参 zod 校验 schema。 */
import { z } from 'zod'

const idSchema = z.string().trim().min(1).max(128)
const pathSchema = z.string().trim().min(1).max(1024)
const MAX_TEXTURE_BYTES = 32 * 1024 * 1024
const MAX_MODEL_TEXT_BYTES = 16 * 1024 * 1024
const FORBIDDEN_RECORD_KEYS = new Set(['__proto__', 'constructor', 'prototype'])
const bytesSchema = z.instanceof(Uint8Array).refine((b) => b.byteLength <= MAX_TEXTURE_BYTES)

export const modelLoadSchema = z.object({ tabId: idSchema }).strict()
export const modelCommitSchema = z
  .object({
    tabId: idSchema,
    nextText: z.string().max(MAX_MODEL_TEXT_BYTES),
    selectedPath: pathSchema.nullable().optional(),
    label: z.string().trim().max(80).optional(),
    notifyRenderer: z.boolean().optional()
  })
  .strict()
export const modelHistorySchema = z
  .object({
    tabId: idSchema,
    dir: z.enum(['undo', 'redo']),
    notifyRenderer: z.boolean().optional()
  })
  .strict()
export const assetSearchTexturesSchema = z
  .object({
    projectId: idSchema,
    query: z.string().trim().max(120).optional(),
    includeBasePacks: z.boolean().optional(),
    limit: z.number().int().min(1).max(500).optional(),
    nameHints: z.array(z.string().trim().min(1).max(120)).max(32).optional()
  })
  .strict()
export const assetTexturePreviewsSchema = z
  .object({
    projectId: idSchema,
    filePaths: z.array(pathSchema).max(32)
  })
  .strict()
export const textureInspectSchema = z.object({ tabId: idSchema }).strict()
export const textureCommitSchema = z
  .object({
    tabId: idSchema,
    bytes: bytesSchema.optional(),
    sidecarText: z.string().max(MAX_MODEL_TEXT_BYTES).optional(),
    selectedPath: pathSchema.nullable().optional(),
    notifyRenderer: z.boolean().optional()
  })
  .strict()
export const textureHistorySchema = z
  .object({
    tabId: idSchema,
    dir: z.enum(['undo', 'redo']),
    notifyRenderer: z.boolean().optional()
  })
  .strict()
export const textureSavePngSchema = z
  .object({
    tabId: idSchema,
    pngBytes: bytesSchema.optional(),
    sidecarText: z.string().max(MAX_MODEL_TEXT_BYTES).optional()
  })
  .strict()
export const textureBindToTabSchema = z
  .object({
    sourceTabId: idSchema.optional(),
    targetTabId: idSchema,
    textureRef: z.string().trim().min(1).max(260),
    targetNodePath: pathSchema.optional(),
    targetFace: z.string().trim().min(1).max(64).optional()
  })
  .strict()
export const vanillaPlayerAssetsSchema = z.object({ projectId: idSchema }).strict()
export const readProjectTextSchema = z
  .object({ projectId: idSchema, filePath: pathSchema })
  .strict()

const combatFrameItemSchema = z
  .object({
    id: idSchema,
    kind: z.enum(['windup', 'active', 'hitstop', 'cancel', 'recovery']),
    startTime: z.number().finite().min(0).max(3600),
    endTime: z.number().finite().min(0).max(3600),
    label: z.string().trim().min(1).max(128)
  })
  .strict()

export const combatFramesExportSchema = z
  .object({
    tabId: idSchema,
    clipName: z.string().trim().min(1).max(128),
    clipLengthSec: z.number().finite().min(0).max(3600),
    target: z.enum(['modsdk_python', 'java_arpg']),
    outputRelativePath: pathSchema,
    frames: z.array(combatFrameItemSchema).max(256)
  })
  .strict()

export const readProjectAudioSchema = z
  .object({ projectId: idSchema, filePath: pathSchema })
  .strict()
export const listProjectAudioSchema = z.object({ projectId: idSchema }).strict()
export const importProjectAudioSchema = z
  .object({
    projectId: idSchema,
    windowId: idSchema.optional(),
    targetSubDir: z.string().trim().min(1).max(256).optional(),
    soundEventName: z
      .string()
      .trim()
      .min(1)
      .max(128)
      .regex(/^[a-z0-9_.:-]+$/i)
      .refine((v) => !FORBIDDEN_RECORD_KEYS.has(v), 'forbidden key')
      .optional()
  })
  .strict()

export const listPreviewRigCandidatesSchema = z.object({ projectId: idSchema }).strict()
export const loadPreviewRigSchema = z.object({ projectId: idSchema, filePath: pathSchema }).strict()
export const pickExternalPreviewModelSchema = z.object({ windowId: idSchema }).strict()
export const createAnimationFileSchema = z
  .object({
    projectId: idSchema,
    packRoot: pathSchema,
    fileName: z.string().trim().min(1).max(128),
    clipName: z.string().trim().min(1).max(128).optional()
  })
  .strict()
export const saveAnimationFileSchema = z
  .object({
    projectId: idSchema,
    filePath: pathSchema,
    text: z.string().max(MAX_MODEL_TEXT_BYTES),
    hostTabId: idSchema.optional()
  })
  .strict()

const mountedAnimSnapshotSchema = z
  .object({
    filePath: pathSchema,
    relativePath: pathSchema,
    savedText: z.string().max(MAX_MODEL_TEXT_BYTES),
    currentText: z.string().max(MAX_MODEL_TEXT_BYTES)
  })
  .strict()

export const syncMountedAnimSchema = z
  .object({
    tabId: idSchema,
    mountedAnim: mountedAnimSnapshotSchema.nullable()
  })
  .strict()

const vec3Schema = z.tuple([z.number().finite(), z.number().finite(), z.number().finite()])

const rigBoneRoleSchema = z.enum([
  'root',
  'pelvis',
  'spine',
  'chest',
  'head',
  'arm_l',
  'forearm_l',
  'hand_l',
  'arm_r',
  'forearm_r',
  'hand_r',
  'thigh_l',
  'shin_l',
  'foot_l',
  'thigh_r',
  'shin_r',
  'foot_r',
  'tail',
  'cape',
  'weapon',
  'custom'
])

const rigIkChainSchema = z
  .object({
    id: idSchema,
    name: z.string().trim().min(1).max(128),
    bones: z.array(z.string().min(1).max(128)).min(1).max(32),
    effector: z.string().min(1).max(128),
    poleVector: vec3Schema.optional()
  })
  .strict()

const rigJointLimitSchema = z
  .object({
    min: vec3Schema,
    max: vec3Schema,
    stiffness: z.number().finite().min(0).max(1).optional()
  })
  .strict()

const rigMassOverrideSchema = z
  .object({
    density: z.number().finite().min(0).optional(),
    mass: z.number().finite().min(0).optional()
  })
  .strict()

const safeRecordKeySchema = (maxLen = 128) =>
  z
    .string()
    .min(1)
    .max(maxLen)
    .refine((k) => !FORBIDDEN_RECORD_KEYS.has(k), 'forbidden record key')

function safeRecord<T extends z.ZodTypeAny>(valueSchema: T, maxKeyLen = 128) {
  return z
    .unknown()
    .refine(
      (val) => {
        if (typeof val !== 'object' || val === null || Array.isArray(val)) return true
        return Object.getOwnPropertyNames(val).every((key) => !FORBIDDEN_RECORD_KEYS.has(key))
      },
      { message: 'forbidden record key' }
    )
    .pipe(z.record(safeRecordKeySchema(maxKeyLen), valueSchema))
}

const positiveNumberSchema = z.number().finite().positive()
const positiveVec3Schema = z.tuple([
  positiveNumberSchema,
  positiveNumberSchema,
  positiveNumberSchema
])

const rigPhysicsColliderSchema = z
  .object({
    halfExtents: positiveVec3Schema,
    offset: vec3Schema,
    restitution: z.number().finite().min(0).max(1),
    friction: z.number().finite().min(0).max(2),
    linearDamping: z.number().finite().min(0).max(1e9),
    angularDamping: z.number().finite().min(0).max(1e9),
    density: z.number().finite().min(1e-6).max(1e9)
  })
  .strict()

const rigSecondarySpringChainSchema = z
  .object({
    id: idSchema,
    rootBoneName: z.string().min(1).max(128),
    boneNames: z.array(z.string().min(1).max(128)).min(1).max(64),
    stiffness: z.number().finite().min(0).max(1e6),
    damping: z.number().finite().min(0).max(1),
    gravityScale: z.number().finite().min(-100).max(100),
    windVec: vec3Schema,
    dragFactor: z.number().finite().min(0).max(1e6),
    maxAngleDeg: z.number().finite().min(0).max(180)
  })
  .strict()

const rigPhysicsMetaSchema = z
  .object({
    version: z.literal(1),
    skeletonKind: z.enum(['humanoid_6', 'humanoid_14', 'quadruped', 'custom']),
    boneRoles: safeRecord(rigBoneRoleSchema),
    ikChains: z.array(rigIkChainSchema).max(64),
    jointLimits: safeRecord(rigJointLimitSchema),
    massOverrides: safeRecord(rigMassOverrideSchema),
    fulcrumSensitivity: z.number().finite().min(0).max(1),
    combatFrames: z.array(combatFrameItemSchema).max(256).optional(),
    physicsCollider: rigPhysicsColliderSchema.optional(),
    secondaryChains: z.array(rigSecondarySpringChainSchema).max(32).optional()
  })
  .strict()

const bendConfigSchema = z
  .object({
    enabled: z.boolean(),
    deformationMode: z.enum(['flexible_dqs', 'rigid_approx']).optional(),
    splitRatio: z.number().finite().optional(),
    seamOverlap: z.number().finite().min(0).max(3.0).optional(),
    adaptiveSeamOverlap: z.boolean().optional(),
    dqsRingCount: z.union([z.literal(6), z.literal(7), z.literal(8)]).optional(),
    coreInflateDelta: z.number().finite().optional(),
    outerInflateDelta: z.number().finite().optional(),
    includeJointHelpers: z.boolean().optional(),
    splitTorso: z.boolean().optional(),
    torsoSplitMode: z.enum(['two_seg_legacy', 'three_seg']).optional(),
    torsoSplitRatio: z.number().finite().min(0.3).max(0.7).optional()
  })
  .strict()

const stanceBoneOffsetSchema = z
  .object({
    position: vec3Schema.optional(),
    rotation: vec3Schema.optional()
  })
  .strict()

const clipAudioBindingSchema = z
  .object({
    filePath: pathSchema,
    offsetSec: z.number().finite().min(-3600).max(3600),
    volume: z.number().finite().min(0).max(2),
    muted: z.boolean()
  })
  .strict()

const stanceBasePoseSchema = z
  .object({
    enabled: z.boolean(),
    squatDepth: z.number().finite().min(0).max(1),
    armBend: z.number().finite().min(0).max(1).optional(),
    boneOffsets: safeRecord(stanceBoneOffsetSchema)
  })
  .strict()

const poseBoneTransformSchema = z
  .object({
    position: vec3Schema.optional(),
    rotation: vec3Schema.optional(),
    scale: vec3Schema.optional()
  })
  .strict()

const poseLibraryEntrySchema = z
  .object({
    id: idSchema,
    name: z.string().trim().min(1).max(128),
    category: z.string().trim().min(1).max(64).optional(),
    bones: safeRecord(poseBoneTransformSchema, 256)
  })
  .strict()

const rigSidecarSchema = z
  .object({
    version: z.literal(1),
    sourceKind: z.enum(['project', 'builtin', 'external']),
    modelKey: z.string().trim().min(1).max(512),
    rigMeta: rigPhysicsMetaSchema,
    combatFramesByClip: safeRecord(z.array(combatFrameItemSchema).max(256), 256).optional(),
    bendConfig: bendConfigSchema.optional(),
    stanceBasePose: stanceBasePoseSchema.optional(),
    audioTrackByClip: safeRecord(clipAudioBindingSchema, 256).optional(),
    poseLibrary: z.array(poseLibraryEntrySchema).max(256).optional()
  })
  .strict()

const rigSourceKeySchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('project'), relativePath: pathSchema }).strict(),
  z.object({ kind: z.literal('builtin'), variant: z.enum(['steve', 'alex']) }).strict(),
  z
    .object({
      kind: z.literal('external'),
      contentHash: z
        .string()
        .trim()
        .regex(/^[a-f0-9]{16,64}$/i)
    })
    .strict()
])

export const rigMetaLoadSchema = z
  .object({
    projectId: idSchema.nullable(),
    sourceKey: rigSourceKeySchema
  })
  .strict()

export const rigMetaSaveSchema = z
  .object({
    projectId: idSchema.nullable(),
    sourceKey: rigSourceKeySchema,
    sidecar: rigSidecarSchema
  })
  .strict()

export const exportBendGeoSchema = z
  .object({
    projectId: idSchema,
    targetRelativePath: pathSchema,
    content: z.string().max(MAX_MODEL_TEXT_BYTES),
    overwrite: z.boolean().optional()
  })
  .strict()
