/** 插件控制面状态持久化（plugins-state.json）：仅存相对版本指针，确保 storageRoot 迁移零损坏。 */
import { z } from 'zod'
import {
  PLUGIN_PERMISSIONS,
  PLUGIN_STATES,
  PLUGIN_TRUST_LEVELS,
  type PluginPermission,
  type PluginState,
  type PluginTrustLevel
} from '@workbench/plugin-contract'
import type { PluginInstallSourceKind } from '../../../../shared/dto/plugins'
import { createJsonStore, type JsonStore } from '../../../infra/json-store'
import type { Logger } from '../../../infra/logger'

const stateSchema = z.enum(PLUGIN_STATES)
const permissionSchema = z.enum(PLUGIN_PERMISSIONS)
const trustSchema = z.enum(PLUGIN_TRUST_LEVELS)
const sourceKindSchema = z.enum(['market', 'github', 'archive', 'dev-dir'])

const persistedPluginSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  activeVersion: z.string().min(1),
  previousVersion: z.string().nullable(),
  state: stateSchema,
  enabled: z.boolean(),
  grantedPermissions: z.array(permissionSchema),
  previousPermissions: z.array(permissionSchema).optional(),
  sourceKind: sourceKindSchema,
  sourceRef: z.string(),
  devLinkPath: z.string().nullable(),
  trustLevel: trustSchema,
  signatureVerified: z.boolean(),
  sha256: z.string().nullable(),
  faultReason: z.string().nullable(),
  crashTimestamps: z.array(z.number()),
  installedAt: z.number(),
  updatedAt: z.number()
})

const pluginsStateFileSchema = z.object({
  schemaVersion: z.literal(1),
  plugins: z.record(z.string(), persistedPluginSchema)
})

export interface PersistedPluginRecord {
  readonly id: string
  readonly name: string
  readonly activeVersion: string
  readonly previousVersion: string | null
  readonly state: PluginState
  readonly enabled: boolean
  readonly grantedPermissions: readonly PluginPermission[]
  readonly previousPermissions?: readonly PluginPermission[]
  readonly sourceKind: PluginInstallSourceKind
  readonly sourceRef: string
  readonly devLinkPath: string | null
  readonly trustLevel: PluginTrustLevel
  readonly signatureVerified: boolean
  readonly sha256: string | null
  readonly faultReason: string | null
  readonly crashTimestamps: readonly number[]
  readonly installedAt: number
  readonly updatedAt: number
}

export interface PluginsStateFile {
  readonly schemaVersion: 1
  readonly plugins: Readonly<Record<string, PersistedPluginRecord>>
}

function emptyPluginsState(): PluginsStateFile {
  return { schemaVersion: 1, plugins: {} }
}

export function createPluginsStateStore(file: string, logger: Logger): JsonStore<PluginsStateFile> {
  return createJsonStore({
    file,
    schema: pluginsStateFileSchema,
    defaults: emptyPluginsState,
    logger
  })
}
