/** worker-env 单元测试：验证 Electron 内部变量与敏感凭据键的剥离规则。 */
import { describe, expect, it } from 'vitest'
import { filterWorkerEnv } from './worker-env'

describe('filterWorkerEnv', () => {
  it('剥离 ELECTRON_*、MCP 令牌与常见敏感键，保留普通环境变量', () => {
    const filtered = filterWorkerEnv({
      PATH: 'C:\\Windows\\System32',
      SYSTEMROOT: 'C:\\Windows',
      ELECTRON_RUN_AS_NODE: '1',
      ELECTRON_RENDERER_URL: 'http://localhost:5173',
      electron_enable_logging: 'true',
      NEMC_MCP_TOKEN: 'mcp-secret',
      MCWB_MCP_TOKEN: 'mcwb-secret',
      GITHUB_TOKEN: 'gho_123',
      MY_API_KEY: 'ak_456',
      DB_PASSWORD: 'pw',
      AUTH_SECRET: 'sec',
      SESSION_COOKIE: 'sid=abc',
      AWS_CREDENTIAL: 'cred',
      SIGNING_PRIVATE_KEY: 'pem',
      SAFE_CUSTOM_VAR: 'ok'
    })

    expect(filtered).toEqual({
      PATH: 'C:\\Windows\\System32',
      SYSTEMROOT: 'C:\\Windows',
      SAFE_CUSTOM_VAR: 'ok'
    })
  })
})
