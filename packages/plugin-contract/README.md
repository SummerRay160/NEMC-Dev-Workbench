# @workbench/plugin-contract

工作台插件系统的零依赖纯 TypeScript 契约包，供主进程、UtilityProcess Harness、渲染进程以及外部插件工程共用。不包含任何外部运行时依赖或 `node:*` 内置模块导入。

## 公开出口

| 模块        | 说明                                                                                                                                   |
| ----------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `lifecycle` | `PLUGIN_STATES`（12 态生命周期）、`PLUGIN_TIERS`、`PLUGIN_TRUST_LEVELS` 与 `PLUGIN_PERMISSIONS` 权限元数据                             |
| `manifest`  | `PLUGIN_CONTRACT_VERSION`、`PLUGIN_SCHEMA_VERSION`、清单类型与零依赖 `validatePluginManifest`                                          |
| `ui-schema` | Declarative UI v1 有限节点联合类型 `DeclarativeNode` 与 `validateDeclarativeNode`                                                      |
| `rpc`       | 版本化 JSON-RPC v1 信封类型与宿主回调能力接口描述符                                                                                    |
| `dto`       | 跨层冻结 DTO（`ProjectSnapshot`、`TestInstanceInfo`、`TaskUpdate`、`PluginIconSpec`、`PluginWindowStyleOverride`、`JsonSchemaObject`） |

## 测试

`pnpm --filter @workbench/plugin-contract test`
