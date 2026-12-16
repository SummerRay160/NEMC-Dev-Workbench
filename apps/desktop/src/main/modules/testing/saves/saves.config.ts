/** 生成 MCDK 的配置文件内容：MCDK 设置加上存档自己的世界选项；只写 README 记载的配置项，账号相关的字段一律不写。 */
import { worldFolderOf } from '../testing.isolation'
import type { ContributedAuxPack } from '../testing.ports'
import type { TestSave } from '../testing.schema'

const WORLD_TYPE = { old: 0, infinite: 1, flat: 2 } as const
const GAME_MODE = { survival: 0, creative: 1, adventure: 2 } as const

export interface ConfigInput {
  readonly save: TestSave
  /** 一起装载的包目录（绝对路径）；地图项目自己的包由地图源目录处理，不在这里。 */
  readonly packDirs: readonly string[]
  /** 地图项目的源目录（含 level.dat）；不是地图时为 null。 */
  readonly worldSource: string | null
  readonly gameExe: string
  /** MCDK 设置写进配置的部分；存档的选项覆盖同名字段。 */
  readonly options: Record<string, unknown>
  /** 插件贡献的辅助包（默认不开启热更新）。 */
  readonly auxPacks?: readonly ContributedAuxPack[]
  /** 合并后的 MCDK 原生插件配置列表。 */
  readonly configPlugins?: readonly Record<string, unknown>[]
  /** 经白名单映射并合并后的游戏窗口样式。 */
  readonly windowStyle?: Record<string, unknown>
}

export function buildMcdkConfig({
  save,
  packDirs,
  worldSource,
  gameExe,
  options,
  auxPacks,
  configPlugins,
  windowStyle
}: ConfigInput) {
  const o = save.options
  return {
    ...options,
    included_mod_dirs: [
      ...packDirs.map((path) => ({ path, hot_reload: true, enabled: true })),
      ...(auxPacks ?? []).map((p) => ({ path: p.path, hot_reload: p.hotReload, enabled: true }))
    ],
    game_executable_path: gameExe,
    world_seed: o.seed,
    reset_world: worldSource !== null && save.resetWorld,
    world_name: save.name,
    world_folder_name: worldFolderOf(save),
    world_source_path: worldSource ?? '',
    world_type: WORLD_TYPE[o.worldType],
    game_mode: GAME_MODE[o.gameMode],
    enable_cheats: o.cheats,
    keep_inventory: o.keepInventory,
    do_weather_cycle: o.weatherCycle,
    do_daylight_cycle: o.daylightCycle,
    ...(configPlugins && configPlugins.length > 0 ? { plugins: configPlugins } : {}),
    ...(windowStyle ? { window_style: windowStyle } : {}),
    // 不隔离时包链接在存档里，不清空真实的全局包目录
    ...(save.isolation === 'none' ? { pack_link_mode: 'world' } : {})
  }
}

/** 启动时用 --set 补充的配置：MCP 只监听本机。 */
export const RUN_SETS = ['mcp_server_config.server_ip=127.0.0.1'] as const
