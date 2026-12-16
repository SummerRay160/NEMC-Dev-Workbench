/** MCDK 设置 → 写进 mcdev.json 的配置项，以及界面提交的设置里哪些字段生效。 */
import type { McdkOptions } from '../../../shared/dto/mcdk'
import { windowStyleOf } from '../../../shared/mcdk-window-style'

export { windowStyleOf }

const keyText = (code: number | null): string => (code === null ? '' : String(code))

/** 插件与皮肤：没有设置时不写，由 MCDK 用默认行为。 */
function extrasOf(o: McdkOptions) {
  const { skin, slim } = o.player
  return {
    ...(skin || slim ? { skin_info: { slim, skin: skin ?? '' } } : {}),
    ...(o.plugins.length
      ? {
          plugins: o.plugins.map((p) => ({
            enable: p.enable,
            path: p.path,
            ...(p.id ? { id: p.id } : {}),
            config: JSON.parse(p.config) as unknown,
            priority: p.priority
          }))
        }
      : {})
  }
}

/** 写进存档配置文件的部分；存档自己的世界选项随后覆盖同名字段。 */
export function configOf(o: McdkOptions): Record<string, unknown> {
  const { hotReload: h, keys: k, experiments: e, debuggers: d } = o
  return {
    auto_join_game: o.autoJoin,
    include_debug_mod: o.debugMod,
    log_protocol: o.logProtocol === 'safaia' ? 1 : 0,
    auto_hot_reload_mods: h.mods,
    auto_hot_reload_ui: h.ui,
    auto_hot_reload_shaders: h.shaders,
    auto_hot_reload_materials: h.materials,
    auto_hot_reload_particles: h.particles,
    experiment_options: {
      data_driven_biomes: e.dataDrivenBiomes,
      upcoming_creator_features: e.upcomingCreatorFeatures,
      experimental_creator_cameras: e.experimentalCreatorCameras,
      gametest: e.gametest,
      deferred_technical_preview: e.deferredTechnicalPreview
    },
    user_name: o.player.name,
    debug_options: {
      reload_key: keyText(k.reload),
      reload_world_key: keyText(k.reloadWorld),
      reload_addon_key: keyText(k.reloadAddon),
      reload_shaders_key: keyText(k.reloadShaders),
      reload_key_global: k.global
    },
    window_style: windowStyleOf(o.window),
    netease_config: { chat_extension: o.netease.chatExtension },
    modpc_debugger: d.modpc,
    ptvsd_debugger: d.ptvsd,
    ...extrasOf(o)
  }
}

/** 有任一项自动热更新打开时，启动要加 --hot-reload，否则 run 会全部关闭。 */
export const wantsHotReload = (o: McdkOptions): boolean => Object.values(o.hotReload).some(Boolean)

/** 界面提交的设置：路径不经界面填写，皮肤只能清除，插件只保留已有条目（沿用原来的路径）。 */
export function acceptInput(stored: McdkOptions, input: McdkOptions): McdkOptions {
  const paths = new Map(stored.plugins.map((p) => [p.key, p.path]))
  return {
    ...input,
    player: { ...input.player, skin: input.player.skin === null ? null : stored.player.skin },
    plugins: input.plugins.flatMap((p) => {
      const path = paths.get(p.key)
      return path ? [{ ...p, path }] : []
    })
  }
}
