/**
 * 依赖规则：docs/architecture/source-layout.md §7 的可执行版本。违反任一 error 规则时 pnpm check 失败。
 * 修改规则时同步更新文档中的规则表。
 */
const DESKTOP = '^apps/desktop/src'
const RENDERER = `${DESKTOP}/renderer/src`
const NODE_CORE = { dependencyTypes: ['core'] }

/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: 'no-circular',
      severity: 'error',
      comment: '禁止循环依赖',
      from: {},
      to: { circular: true }
    },
    {
      name: 'not-to-unresolvable',
      severity: 'error',
      comment: '无法解析的导入（通常是未在 package.json 中声明的依赖）',
      from: {},
      to: { couldNotResolve: true }
    },
    {
      name: 'shared-package-is-leaf',
      severity: 'error',
      comment: 'packages/shared 不依赖 Node 内置模块、工作区包或第三方运行时包（渲染进程也会导入）',
      from: { path: '^packages/shared/src', pathNot: '\\.test\\.ts$' },
      to: { pathNot: '^packages/shared/src', dependencyTypesNot: ['type-only'] }
    },
    {
      name: 'plugin-contract-is-leaf',
      severity: 'error',
      comment: 'packages/plugin-contract 不依赖 Node 内置模块、工作区包或第三方运行时包',
      from: { path: '^packages/plugin-contract/src', pathNot: '\\.test\\.ts$' },
      to: { pathNot: '^packages/plugin-contract/src', dependencyTypesNot: ['type-only'] }
    },
    {
      name: 'nemc-api-boundary',
      severity: 'error',
      comment: 'nemc-api 不依赖 Electron、文件系统、workspace-core 与应用代码',
      from: { path: '^packages/nemc-api/src' },
      to: {
        path: '(^|/)node_modules/(electron|vue|naive-ui|pinia)/|^(electron|vue|naive-ui|pinia)$|^packages/workspace-core|^apps/|^fs$|^node:fs|^fs/promises$'
      }
    },
    {
      name: 'workspace-core-boundary',
      severity: 'error',
      comment: 'workspace-core 不依赖 Electron、nemc-api 与应用代码',
      from: { path: '^packages/workspace-core/src' },
      to: {
        path: '(^|/)node_modules/(electron|vue|naive-ui|pinia)/|^(electron|vue|naive-ui|pinia)$|^packages/nemc-api|^apps/'
      }
    },
    {
      name: 'mc-model-anim-engine-boundary',
      severity: 'error',
      comment:
        'mc-model-anim-engine 不依赖 Electron、Three.js、Rapier3D、Vue、Naive UI、Pinia、应用代码与其他工作区包',
      from: { path: '^packages/mc-model-anim-engine/src' },
      to: {
        path: '(^|/)node_modules/(electron|three|@types/three|@dimforge/rapier3d-compat|vue|naive-ui|pinia)/|^(electron|three|@types/three|@dimforge/rapier3d-compat|vue|naive-ui|pinia)$|^packages/(?!mc-model-anim-engine/|shared/)|^apps/'
      }
    },
    {
      name: 'mc-model-anim-engine-no-node',
      severity: 'error',
      comment: 'mc-model-anim-engine 仅使用纯 TypeScript 标准库，不依赖 Node 内置模块',
      from: { path: '^packages/mc-model-anim-engine/src' },
      to: NODE_CORE
    },
    {
      name: 'engine-core-leaves-no-high-level',
      severity: 'error',
      comment:
        'mc-model-anim-engine 基础层（ir/profile/molang/math/animation）不反向依赖高层（rig/physics/ik）',
      from: {
        path: '^packages/mc-model-anim-engine/src/(ir|profile|molang|math|animation)/',
        pathNot: '\\.test\\.ts$'
      },
      to: { path: '^packages/mc-model-anim-engine/src/(rig|physics|ik)/' }
    },
    {
      name: 'engine-rig-no-physics-or-codec',
      severity: 'error',
      comment: 'mc-model-anim-engine rig 层不反向依赖 physics 与 codec',
      from: { path: '^packages/mc-model-anim-engine/src/rig/', pathNot: '\\.test\\.ts$' },
      to: { path: '^packages/mc-model-anim-engine/src/(physics|codec)/' }
    },
    {
      name: 'mcp-server-is-protocol-only',
      severity: 'error',
      comment: 'mcp-server 只是协议层：只用 Node 内置模块，不依赖其他工作区包、第三方包与应用代码',
      from: { path: '^packages/mcp-server/src', pathNot: '\\.test\\.ts$' },
      to: { pathNot: '^packages/mcp-server/src', dependencyTypesNot: ['core', 'type-only'] }
    },
    {
      name: 'main-workers-boundary',
      severity: 'error',
      comment:
        '主进程 UtilityProcess 入口不依赖 electron，不反向依赖 modules、windows、ipc 与组合根',
      from: { path: `${DESKTOP}/main/workers/` },
      to: {
        path: `(^|/)node_modules/electron/|^electron$|${DESKTOP}/main/(modules|windows|ipc)/|${DESKTOP}/main/bootstrap`
      }
    },
    {
      name: 'testing-helpers-only-in-tests',
      severity: 'error',
      comment: 'nemc-api 的 testing 子路径只供测试使用',
      from: { pathNot: '\\.test\\.ts$|^packages/nemc-api/src/testing' },
      to: { path: '^packages/nemc-api/src/testing' }
    },
    {
      name: 'desktop-shared-is-pure',
      severity: 'error',
      comment: 'apps/desktop/src/shared 只放类型与纯常量',
      from: { path: `${DESKTOP}/shared` },
      to: {
        path: '(^|/)node_modules/(electron|vue|naive-ui)/|^packages/(?!shared/|nemc-api/|plugin-contract/)|^apps/desktop/src/(main|preload|renderer)'
      }
    },
    {
      name: 'desktop-shared-nemc-api-types-only',
      severity: 'error',
      comment: 'apps/desktop/src/shared 可以复用 nemc-api 的语义类型，但只能 import type',
      from: { path: `${DESKTOP}/shared` },
      to: { path: '^packages/nemc-api/', dependencyTypesNot: ['type-only'] }
    },
    {
      name: 'desktop-shared-ipc-no-nemc-api',
      severity: 'error',
      comment: 'IPC 契约区文件只引用 dto/，不直接导入 @workbench/nemc-api',
      from: { path: `${DESKTOP}/shared/ipc/` },
      to: { path: '^packages/nemc-api/' }
    },
    {
      name: 'desktop-shared-no-node',
      severity: 'error',
      from: { path: `${DESKTOP}/shared` },
      to: NODE_CORE
    },
    {
      name: 'main-not-renderer',
      severity: 'error',
      from: { path: `${DESKTOP}/main` },
      to: { path: `${DESKTOP}/(renderer|preload)` }
    },
    {
      name: 'main-modules-isolated',
      severity: 'error',
      comment: '主进程模块之间不互相导入；协作通过 bootstrap 注入',
      from: { path: `${DESKTOP}/main/modules/([^/]+)/` },
      to: { path: `${DESKTOP}/main/modules/`, pathNot: [`${DESKTOP}/main/modules/$1/`] }
    },
    {
      name: 'main-modules-no-electron',
      severity: 'error',
      comment: '业务模块不直接使用 Electron，依赖经由 infra 注入',
      from: { path: `${DESKTOP}/main/modules/` },
      to: { path: '(^|/)node_modules/electron/' }
    },
    {
      name: 'main-modules-no-windows-or-bootstrap',
      severity: 'error',
      comment: '业务模块在运行时不依赖 windows/ 与组合根 bootstrap*',
      from: { path: `${DESKTOP}/main/modules/`, pathNot: '\\.test\\.ts$' },
      to: {
        path: `${DESKTOP}/main/(windows/|bootstrap)`,
        dependencyTypesNot: ['type-only']
      }
    },
    {
      name: 'main-infra-is-leaf',
      severity: 'error',
      comment: 'main/infra 不反向依赖 modules、windows、ipc 与组合根',
      from: { path: `${DESKTOP}/main/infra/`, pathNot: '\\.test\\.ts$' },
      to: { path: `${DESKTOP}/main/(modules|windows|ipc)/|${DESKTOP}/main/bootstrap` }
    },
    {
      name: 'main-modules-infra-injected',
      severity: 'error',
      comment:
        '业务模块在运行时只直接使用纯函数与文件读写的 infra；子进程、网络、对话框、系统壳等有副作用的能力一律经端口注入（只导入类型）',
      from: { path: `${DESKTOP}/main/modules/`, pathNot: '\\.test\\.ts$|/__fixtures__/' },
      to: {
        path: `${DESKTOP}/main/infra/`,
        pathNot: `${DESKTOP}/main/infra/(fs-probe|fs-tree|json-store|zip-archive|archive-install|html-text|rich-html|rich-html-clean|image-url|write-log)\\.ts$`,
        dependencyTypesNot: ['type-only']
      }
    },
    {
      name: 'main-studio-editor-sessions-not-windows',
      severity: 'error',
      comment: 'studio-editor 会话与模型/动作/纹理子域不反向导入 windows/',
      from: {
        path: `${DESKTOP}/main/modules/studio-editor/(sessions|model-anim|anim-ops|rig-meta|textures|audio)/`,
        pathNot: '\\.test\\.ts$'
      },
      to: { path: `${DESKTOP}/main/modules/studio-editor/windows/` }
    },
    {
      name: 'preload-boundary',
      severity: 'error',
      from: { path: `${DESKTOP}/preload` },
      to: { path: `^packages/(?!shared/)|${DESKTOP}/(main|renderer)` }
    },
    {
      name: 'preload-no-node',
      severity: 'error',
      from: { path: `${DESKTOP}/preload` },
      to: NODE_CORE
    },
    {
      name: 'renderer-boundary',
      severity: 'error',
      comment:
        '渲染进程不访问 Electron、Node 与除 shared、mc-model-anim-engine、plugin-contract 以外的工作区包',
      from: { path: RENDERER },
      to: {
        path: `(^|/)node_modules/electron/|^packages/(?!shared/|mc-model-anim-engine/|plugin-contract/)|${DESKTOP}/(main|preload)`
      }
    },
    {
      name: 'renderer-no-node',
      severity: 'error',
      from: { path: RENDERER },
      to: NODE_CORE
    },
    {
      name: 'features-isolated',
      severity: 'error',
      comment: '功能之间不互相导入；共享内容上移到 components/、stores/ 或 domains/',
      from: { path: `${RENDERER}/features/([^/]+)/` },
      to: { path: `${RENDERER}/features/`, pathNot: [`${RENDERER}/features/$1/`] }
    },
    {
      name: 'domains-not-features',
      severity: 'error',
      comment: '共享业务层 domains/ 不依赖具体功能（ADR-0027）',
      from: { path: `${RENDERER}/domains/` },
      to: { path: `${RENDERER}/features/` }
    },
    {
      name: 'domains-isolated',
      severity: 'error',
      comment: 'domains/ 的各领域之间不互相导入',
      from: { path: `${RENDERER}/domains/([^/]+)/` },
      to: { path: `${RENDERER}/domains/`, pathNot: [`${RENDERER}/domains/$1/`] }
    },
    {
      name: 'components-are-presentational',
      severity: 'error',
      comment: 'components/ 不依赖 features、domains、stores 与 ipc',
      from: { path: `${RENDERER}/components/` },
      to: { path: `${RENDERER}/(features|domains|stores|ipc)/` }
    },
    {
      name: 'renderer-shared-not-features',
      severity: 'error',
      comment: '渲染进程共享层（layouts/stores/composables/lib/theme/i18n）不反向依赖 features/',
      from: { path: `${RENDERER}/(layouts|stores|composables|lib|theme|i18n)/` },
      to: { path: `${RENDERER}/features/` }
    },
    {
      name: 'renderer-studio-editor-editors-not-views',
      severity: 'error',
      comment: 'studio-editor editors/ 不反向导入 views/',
      from: {
        path: `${RENDERER}/features/studio-editor/editors/`,
        pathNot: '\\.test\\.ts$'
      },
      to: { path: `${RENDERER}/features/studio-editor/views/` }
    },
    {
      name: 'renderer-invoke-only-in-api',
      severity: 'error',
      comment: '渲染进程只有 *-api.ts 与 stores 调用 IPC 通道；组件与组合式函数经由它们访问主进程',
      from: {
        path: RENDERER,
        pathNot: ['-api\\.ts$', `${RENDERER}/stores/[^/]+\\.store\\.ts$`]
      },
      to: { path: `${RENDERER}/ipc/invoke\\.ts$` }
    },
    {
      name: 'no-deep-package-imports',
      severity: 'error',
      comment: '只能从包的公开出口或声明的子路径桶导入',
      from: { path: '^(apps|tools)/' },
      to: {
        path: '^packages/[^/]+/src/(?!index\\.ts$|testing/index\\.ts$|demo/index\\.ts$)',
        pathNot: '^packages/mc-model-anim-engine/src/[^/]+/index\\.ts$'
      }
    },
    {
      name: 'no-orphans',
      severity: 'warn',
      comment: '没有被任何文件引用的源码文件（入口、测试、声明文件除外）',
      from: {
        orphan: true,
        pathNot: [
          '\\.(test|d)\\.ts$',
          '(^|/)(index|main|bootstrap)\\.ts$',
          'electron\\.vite\\.config\\.ts$',
          'vitest\\.config\\.ts$',
          '^tools/',
          '\\.json$'
        ]
      },
      to: {}
    }
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    exclude: { path: '^(apps|packages)/[^/]+/(out|dist|release|coverage)/' },
    tsPreCompilationDeps: true,
    combinedDependencies: false,
    preserveSymlinks: false,
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'require', 'node', 'default', 'types'],
      extensions: ['.ts', '.vue', '.js', '.mjs', '.cjs', '.json']
    },
    reporterOptions: {
      text: { highlightFocused: true }
    }
  }
}
