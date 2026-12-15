import { resolve } from 'node:path'
import { fail, isOk, isWorldType, mapConcurrent, ok, type Result } from '@workbench/shared'
import { checkProject, hasStandardWorld, type FileSystemPort } from '@workbench/workspace-core'
import type {
  CreateProjectInput,
  ImportSummary,
  McStudioScanView,
  ProjectCard,
  ProjectDetail,
  ProjectLinkView,
  ProjectPackView,
  ProjectsOverview,
  RegisterPlanView
} from '../../../shared/dto/projects'
import { createFromTemplate } from './create/projects.create'
import { archiveOps, type ArchiveOps } from './create/projects.archive-ops'
import { presetFor } from './info/projects.appearance'
import { createCore, type Core } from './projects.core'
import { entryPath, findEntry, type LibraryDirs } from './projects.index'
import { deleteProject, relocate, removeEntry, repair } from './projects.manage'
import { importMcStudio, scanMcStudio } from './create/projects.mcstudio'
import type { ProjectsDeps } from './projects.ports'
import type { ImportChoice, ProjectEntry } from './projects.schema'
import { cloneProject, planRegister, register } from './create/projects.register'
import { projectOps, type ProjectOps } from './packaging/projects.project-ops'
import { packViews, readWorkbench } from './projects.view'
import { worldOps, type WorldOps } from './world/projects.world-ops'
import * as vcs from './info/projects.vcs'
import { projectRelations } from './relations/projects.relations'

export interface ProjectsService extends ArchiveOps, ProjectOps, WorldOps {
  overview(): Promise<Result<ProjectsOverview>>
  get(id: string): Promise<Result<ProjectDetail>>
  peek(id: string): Promise<Result<ProjectDetail>>
  create(input: CreateProjectInput): Promise<Result<ProjectCard>>
  planRegister(): Promise<Result<RegisterPlanView>>
  register(input: ImportChoice): Promise<Result<ProjectCard>>
  clone(url: string): Promise<Result<ProjectCard>>
  cancelClone(): void
  scanMcStudio(choose: boolean): Promise<Result<McStudioScanView>>
  importMcStudio(input: { keys: string[]; initGit: boolean }): Promise<Result<ImportSummary>>
  remove(id: string): Promise<Result<null>>
  delete(id: string, confirmName: string, stopRunning?: boolean): Promise<Result<null>>
  relocate(id: string): Promise<Result<ProjectCard>>
  repair(id: string): Promise<Result<ProjectCard>>
  openFolder(id: string): Promise<Result<null>>
  openEditor(id: string): Promise<Result<null>>
  links(): Promise<Result<Record<string, ProjectLinkView[]>>>
  /** 供开发测试使用：项目目录与各包（不经 IPC）。 */
  packsOf(id: string): Promise<Result<ProjectPacks>>
  /** 供插件宿主使用：无 git 进程与封面转码的轻量项目摘要列表。 */
  listQuickSnapshots(): Promise<Result<readonly QuickProjectSnapshot[]>>
  /** 供插件宿主使用：单个项目的无 git 轻量摘要与包目录。 */
  quickPacksOf(id: string): Promise<Result<QuickProjectSnapshot>>
  gitInit(id: string): Promise<Result<ProjectDetail>>
  gitCommit(id: string, message: string): Promise<Result<ProjectDetail>>
  gitPush(id: string): Promise<Result<ProjectDetail>>
  /** 设置 origin；url 为 null 时移除。 */
  setRemote(id: string, url: string | null): Promise<Result<ProjectDetail>>
  publishGithub(input: {
    id: string
    name: string
    private: boolean
  }): Promise<Result<ProjectDetail>>
  /** planId 为新建组件推送时的 UUID 设置（editor:upload-project-package 返回）。 */
  bind(id: string, componentId: string, planId?: string | null): Promise<Result<ProjectDetail>>
  unbind(id: string, componentId: string): Promise<Result<ProjectDetail>>
}

interface ProjectPacks {
  readonly id: string
  readonly name: string
  readonly dir: string
  readonly packs: readonly ProjectPackView[]
  /** 世界类项目的世界目录（相对项目根）；其他类型或还没有世界时为 null。 */
  readonly world: string | null
}

interface QuickProjectSnapshot {
  readonly id: string
  readonly name: string
  readonly kind: string
  readonly dir: string
  readonly behaviorPackDirs: readonly string[]
  readonly resourcePackDirs: readonly string[]
  readonly worldDir: string | null
  readonly version?: string
  readonly packKinds?: readonly ('behavior' | 'resource')[]
  readonly coverPreset?: number
  readonly health?: string
}

type ListOps =
  'overview' | 'get' | 'peek' | 'remove' | 'delete' | 'relocate' | 'repair' | 'openFolder'

const linkOf = (card: ProjectCard): ProjectLinkView => ({
  id: card.id,
  name: card.name,
  type: card.type,
  version: card.version,
  branch: card.git?.branch ?? null,
  changes: card.git?.changes ?? 0,
  iconUrl: card.iconUrl,
  coverPreset: card.coverPreset,
  location: card.location,
  health: card.health
})

/** 优先按本地凭据判断 GitHub 登录状态，避免打开本地项目列表时阻塞在网络 OAuth 刷新。 */
const isGithubSignedIn = (github: ProjectsDeps['github']): Promise<boolean> =>
  github.signedIn ? github.signedIn() : github.token().then((t) => t !== null)

/** 资源库状态、Git / GitHub / VS Code 是否可用、全部项目与项目之间的依赖关系。 */
async function overviewOf({ deps, withIndex, all }: Core): Promise<Result<ProjectsOverview>> {
  const library = await deps.library.status()
  const [repo, githubSignedIn, editor] = await Promise.all([
    deps.repo(),
    isGithubSignedIn(deps.github),
    deps.editor.find()
  ])
  const base = {
    library,
    gitAvailable: repo !== null,
    githubSignedIn,
    editorAvailable: editor !== null
  }
  if (!library.configured) return ok({ ...base, projects: [], relations: [], missing: [] })
  return withIndex(async (index) => {
    const loaded = await all(index)
    const graph = projectRelations(
      loaded.map((p) => ({
        id: p.card.id,
        name: p.card.name,
        packs: p.packs,
        relations: p.workbench?.relations ?? []
      }))
    )
    return ok({ ...base, projects: loaded.map((p) => p.card), ...graph })
  })
}

function listOps(core: Core): Pick<ProjectsService, ListOps> {
  const { deps, fs, withIndex, cardOf, loaded, detail, serial } = core
  return {
    overview: () => overviewOf(core),
    get: (id) => withIndex((index) => detail(index, id)),
    peek: (id) => withIndex((index) => detail(index, id, false)),
    remove: (id) =>
      serial(id, () =>
        withIndex(async (index) => {
          const removed = await removeEntry(index, id)
          if (isOk(removed)) deps.publishChanged?.({ projectId: id })
          return removed
        })
      ),
    delete: (id, confirmName, stopRunning) =>
      serial(id, () =>
        withIndex(async (index) => {
          const project = await loaded(index, id)
          if (!isOk(project)) return project
          const deleted = await deleteProject(deps, index, {
            id,
            confirmName,
            name: project.value.card.name,
            ...(stopRunning ? { stopRunning } : {})
          })
          if (isOk(deleted)) deps.publishChanged?.({ projectId: id })
          return deleted
        })
      ),
    relocate: (id) =>
      serial(id, () =>
        withIndex(async (index) => {
          const moved = await relocate(deps, index, { id, fs })
          if (!isOk(moved)) return moved
          deps.publishChanged?.({ projectId: id })
          return ok(await cardOf(index, moved.value))
        })
      ),
    repair: (id) =>
      serial(id, () =>
        withIndex(async (index) => {
          const fixed = await repair(deps, index, { id, fs })
          if (!isOk(fixed)) return fixed
          deps.publishChanged?.({ projectId: id })
          return ok(await cardOf(index, fixed.value))
        })
      ),
    openFolder: (id) =>
      withIndex(async (index) => {
        const project = await loaded(index, id)
        if (!isOk(project)) return project
        if (project.value.card.health === 'missing_dir') {
          return fail('invalid', '找不到项目目录', { code: 'missing_dir' })
        }
        await deps.openPath(project.value.dir)
        return ok(null)
      })
  }
}

type ToolOps = 'openEditor' | 'links' | 'packsOf' | 'listQuickSnapshots' | 'quickPacksOf'

async function buildQuickSnapshot(
  entry: ProjectEntry,
  dirs: LibraryDirs,
  fs: FileSystemPort
): Promise<QuickProjectSnapshot> {
  const dir = entryPath(entry, dirs)
  const health = await checkProject({ dir, expectedId: entry.id }, fs)
  const workbench = health === 'ok' ? await readWorkbench(fs, dir) : null
  if (!workbench) {
    return {
      id: entry.id,
      name: entry.name,
      kind: entry.type ?? 'unknown',
      dir,
      behaviorPackDirs: [],
      resourcePackDirs: [],
      worldDir: null,
      coverPreset: presetFor(entry.id),
      health: health === 'ok' ? 'missing_marker' : health
    }
  }
  const [packs, hasWorld] = await Promise.all([
    packViews(fs, dir, workbench),
    isWorldType(workbench.type) ? hasStandardWorld(dir, fs) : Promise.resolve(false)
  ])
  const version = packs[0]?.version ?? undefined
  const coverPreset =
    workbench.appearance.cover?.source === 'gradient'
      ? workbench.appearance.cover.preset
      : presetFor(workbench.id)
  return {
    id: entry.id,
    name: workbench.name,
    kind: workbench.type,
    dir,
    behaviorPackDirs: packs.filter((p) => p.kind === 'behavior').map((p) => resolve(dir, p.path)),
    resourcePackDirs: packs.filter((p) => p.kind === 'resource').map((p) => resolve(dir, p.path)),
    worldDir: hasWorld ? dir : null,
    ...(version ? { version } : {}),
    packKinds: [...new Set(packs.map((p) => p.kind))],
    coverPreset,
    health: 'ok'
  }
}

function toolOps({ deps, fs, withIndex, cards, usable }: Core): Pick<ProjectsService, ToolOps> {
  return {
    openEditor: (id) =>
      withIndex(async (index) => {
        const project = await usable(index, id)
        return isOk(project) ? deps.editor.open(project.value.dir) : project
      }),
    async links() {
      if (!(await deps.library.status()).configured) return ok({})
      return withIndex(async (index) => {
        const map: Record<string, ProjectLinkView[]> = {}
        for (const card of await cards(index)) {
          for (const id of card.componentIds) (map[id] ??= []).push(linkOf(card))
        }
        return ok(map)
      })
    },
    packsOf: (id) =>
      withIndex(async (index) => {
        const project = await usable(index, id)
        if (!isOk(project)) return project
        const { card, dir, packs } = project.value
        const world = isWorldType(card.type) && (await hasStandardWorld(dir, fs)) ? '.' : null
        return ok({ id: card.id, name: card.name, dir, packs, world })
      }),
    async listQuickSnapshots() {
      if (!(await deps.library.status()).configured) return ok([])
      return withIndex(async (index) => {
        const file = await index.read()
        return ok(
          await mapConcurrent(file.projects, 8, (entry) =>
            buildQuickSnapshot(entry, index.dirs, fs)
          )
        )
      })
    },
    quickPacksOf: (id) =>
      withIndex(async (index) => {
        const entry = findEntry(await index.read(), id)
        if (!isOk(entry)) return entry
        return ok(await buildQuickSnapshot(entry.value, index.dirs, fs))
      })
  }
}

type CreateOps =
  | 'create'
  | 'planRegister'
  | 'register'
  | 'clone'
  | 'cancelClone'
  | 'scanMcStudio'
  | 'importMcStudio'

function createOps(core: Core): Pick<ProjectsService, CreateOps> {
  const { deps, fs, plans, cache, withIndex, cardOf } = core
  return {
    create: (input) =>
      withIndex(async (index) => {
        const made = await createFromTemplate(deps, index, input)
        if (!isOk(made)) return made
        deps.publishChanged?.({ projectId: made.value.entry.id })
        return ok(await cardOf(index, made.value.entry))
      }),
    planRegister: () => planRegister(deps, fs, plans),
    register: ({ planId, name, initGit, type }) =>
      withIndex(async (index) => {
        const plan = plans.take(planId)
        if (!plan)
          return fail('invalid', '登记计划已过期，请重新选择文件夹', { code: 'plan_expired' })
        const done = await register(deps, index, { plan, name, initGit, type })
        if (!isOk(done)) return done
        deps.publishChanged?.({ projectId: done.value.entry.id })
        return ok(await cardOf(index, done.value.entry))
      }),
    clone: (url) =>
      withIndex(async (index) => {
        const controller = new AbortController()
        core.cloning = controller
        try {
          const done = await cloneProject(deps, index, { url, fs, signal: controller.signal })
          if (!isOk(done)) return done
          deps.publishChanged?.({ projectId: done.value.id })
          return ok(await cardOf(index, done.value))
        } finally {
          if (core.cloning === controller) core.cloning = null
        }
      }),
    cancelClone: () => core.cloning?.abort(),
    scanMcStudio: (choose) => scanMcStudio(deps, { choose, fs, cache }),
    importMcStudio: ({ keys, initGit }) =>
      withIndex(async (index) => {
        const { entries, failed } = await importMcStudio(deps, { keys, initGit, index, fs, cache })
        const imported = await Promise.all(entries.map((e) => cardOf(index, e)))
        if (imported.length > 0) deps.publishChanged?.({ projectId: null })
        return ok({ imported, failed })
      })
  }
}

type VcsOps =
  'gitInit' | 'gitCommit' | 'gitPush' | 'setRemote' | 'publishGithub' | 'bind' | 'unbind'

function vcsOps(core: Core): Pick<ProjectsService, VcsOps> {
  const { deps } = core
  return {
    gitInit: (id) => core.mutate(id, (p) => vcs.gitInit(deps, p)),
    gitCommit: (id, message) => core.mutate(id, (p) => vcs.gitCommit(deps, p, message)),
    gitPush: (id) => core.mutate(id, (p) => vcs.gitPush(deps, p)),
    setRemote: (id, url) => core.mutate(id, (p) => vcs.setRemote(deps, p, url)),
    publishGithub: ({ id, ...input }) => core.mutate(id, (p) => vcs.publishGithub(deps, p, input)),
    bind: (id, componentId, planId) =>
      core.mutate(id, async (p) => {
        const owner = (await deps.identity())?.platformKey ?? null
        const plan = planId ? core.pushPlans.take(planId, p.card.id, owner) : ok(null)
        return isOk(plan) ? vcs.bind(deps, p, { componentId, plan: plan.value }) : plan
      }),
    unbind: (id, componentId) => core.mutate(id, (p) => vcs.unbind(p, componentId))
  }
}

export function createProjectsService(deps: ProjectsDeps): ProjectsService {
  const core = createCore(deps)
  return {
    ...listOps(core),
    ...toolOps(core),
    ...createOps(core),
    ...archiveOps(core),
    ...projectOps(core),
    ...worldOps(core),
    ...vcsOps(core)
  }
}
