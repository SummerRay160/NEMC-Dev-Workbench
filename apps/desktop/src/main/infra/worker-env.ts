/** 子进程环境变量净化：剥离 Electron 控制变量与敏感凭据键，防止向插件或外部工具泄漏。 */

const SENSITIVE_ENV_KEY =
  /^(?:NEMC_MCP_TOKEN|MCWB_MCP_TOKEN)$|^ELECTRON_|(?:^|_)(?:TOKEN|SECRET|PASSWORD|API_KEY|COOKIE|CREDENTIAL|PRIVATE_KEY)(?:S)?(?:$|_)/i

export function filterWorkerEnv(source: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const filtered: Record<string, string> = {}
  for (const [key, value] of Object.entries(source)) {
    if (typeof value !== 'string' || SENSITIVE_ENV_KEY.test(key)) continue
    filtered[key] = value
  }
  return filtered
}
