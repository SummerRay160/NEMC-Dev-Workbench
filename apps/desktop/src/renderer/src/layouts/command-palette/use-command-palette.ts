/** 命令面板的核心状态：全局 Ctrl+K 呼出、多源候选过滤、分组排序、键盘导航与执行。 */
import { computed, onBeforeUnmount, onMounted, ref, watch, type Ref } from 'vue'
import { useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { useMessage } from 'naive-ui'
import { isOk, type Result } from '@workbench/shared'
import { useRequest } from '../../composables/use-request'
import { useDevPacksStore } from '../../stores/devpacks.store'
import { useItemBriefsStore } from '../../stores/item-briefs.store'
import { usePluginsStore } from '../../stores/plugins.store'
import { useSessionStore } from '../../stores/session.store'
import { useSettingsStore } from '../../stores/settings.store'
import { useUpdaterStore } from '../../stores/updater.store'
import { paletteApi } from './palette-api'
import { buildCommandItems } from './palette-commands'
import {
  loadRecentIds,
  parsePaletteQuery,
  recordRecentId,
  scorePaletteMatch
} from './palette-match'
import { buildPageItems } from './palette-pages'
import { buildComponentItems, buildDocItems, buildProjectItems } from './palette-sources'
import type {
  PaletteGroupId,
  PaletteItem,
  PalettePrefix,
  PaletteSection,
  PaletteSubAction
} from './palette-types'
import { usePaletteData } from './use-palette-data'

export interface UseCommandPaletteOptions {
  readonly siderCollapsed: Ref<boolean>
  readonly toggleSider: () => void
}

interface AllGroups {
  readonly recent: readonly PaletteItem[]
  readonly projects: readonly PaletteItem[]
  readonly components: readonly PaletteItem[]
  readonly pages: readonly PaletteItem[]
  readonly commands: readonly PaletteItem[]
  readonly docs: readonly PaletteItem[]
}

const GROUP_CAPS: Readonly<Record<PaletteGroupId, number>> = {
  recent: 6,
  projects: 8,
  pages: 10,
  commands: 10,
  components: 8,
  docs: 20
}

function rankItems(items: readonly PaletteItem[], text: string, cap: number): PaletteItem[] {
  if (!text) return items.slice(0, cap)
  const scored: { item: PaletteItem; score: number }[] = []
  for (const item of items) {
    const score = scorePaletteMatch(text, item)
    if (score > 0) scored.push({ item, score })
  }
  scored.sort((a, b) => b.score - a.score)
  return scored.slice(0, cap).map((entry) => entry.item)
}

function nonEmpty(list: (PaletteSection | null)[]): PaletteSection[] {
  return list.filter((s): s is PaletteSection => Boolean(s))
}

function sectionOf(id: PaletteGroupId, items: readonly PaletteItem[]): PaletteSection | null {
  return items.length ? { id, items } : null
}

function assembleSections(mode: PalettePrefix, q: string, groups: AllGroups): PaletteSection[] {
  if (mode === '>') return nonEmpty([sectionOf('commands', rankItems(groups.commands, q, 24))])
  if (mode === '@') return nonEmpty([sectionOf('projects', rankItems(groups.projects, q, 24))])
  if (mode === '?') {
    return nonEmpty([sectionOf('docs', rankItems(groups.docs, q, GROUP_CAPS.docs))])
  }
  return nonEmpty([
    !q ? sectionOf('recent', groups.recent) : null,
    sectionOf('projects', rankItems(groups.projects, q, q ? GROUP_CAPS.projects : 5)),
    sectionOf('components', rankItems(groups.components, q, GROUP_CAPS.components)),
    sectionOf('pages', rankItems(groups.pages, q, q ? GROUP_CAPS.pages : 8)),
    sectionOf('commands', rankItems(groups.commands, q, q ? GROUP_CAPS.commands : 6))
  ])
}

function isToggleShortcut(event: KeyboardEvent): boolean {
  if (event.altKey || event.shiftKey || !(event.ctrlKey || event.metaKey)) return false
  return event.key.toLowerCase() === 'k'
}

function useCommandActions(
  options: UseCommandPaletteOptions,
  data: ReturnType<typeof usePaletteData>,
  reportFailure: <T>(promise: Promise<Result<T>>) => Promise<void>
) {
  const { t } = useI18n()
  const router = useRouter()
  const message = useMessage()
  const settings = useSettingsStore()
  const session = useSessionStore()
  const devpacks = useDevPacksStore()
  const plugins = usePluginsStore()
  const updater = useUpdaterStore()

  return computed(() =>
    buildCommandItems({
      t,
      router,
      siderCollapsed: options.siderCollapsed.value,
      toggleSider: options.toggleSider,
      theme: settings.theme,
      setTheme: (theme) => settings.update({ theme }),
      locale: settings.locale,
      setLocale: (locale) => settings.update({ locale }),
      accounts: session.accounts,
      activeAccountId: session.active?.id ?? null,
      switchAccount: (id) => reportFailure(session.switchTo(id)),
      refreshSession: () => reportFailure(session.refresh()),
      openLogs: () => reportFailure(paletteApi.openLogsWindow()),
      rescanDevpacks: async () => {
        await reportFailure(devpacks.refresh())
        message.success(t('palette.feedback.devpacksRescanned'))
      },
      mcp: data.mcp.value,
      toggleMcp: (enabled) => reportFailure(paletteApi.setMcpEnabled(enabled)),
      checkUpdate: async () => {
        await reportFailure(updater.check())
        message.info(t('palette.feedback.updateChecked'))
      },
      pluginCommands: plugins.commands,
      runPluginCommand: (pluginId, commandId) =>
        reportFailure(plugins.runCommand(pluginId, commandId))
    })
  )
}

function usePaletteItems(
  options: UseCommandPaletteOptions,
  data: ReturnType<typeof usePaletteData>,
  recentIds: Ref<string[]>
) {
  const { t } = useI18n()
  const router = useRouter()
  const message = useMessage()
  const { failureText } = useRequest()
  const session = useSessionStore()
  const briefs = useItemBriefsStore()

  async function reportFailure<T>(promise: Promise<Result<T>>): Promise<void> {
    const result = await promise
    if (!isOk(result)) {
      const msg = failureText(result)
      if (msg) message.warning(msg)
    }
  }

  const pages = computed(() => buildPageItems(t, router))
  const projects = computed(() =>
    buildProjectItems(data.projects.value, t, {
      router,
      openEditor: (id) => reportFailure(paletteApi.openProjectEditor(id)),
      openFolder: (id) => reportFailure(paletteApi.openProjectFolder(id))
    })
  )
  const components = computed(() =>
    session.active
      ? buildComponentItems({ briefs: briefs.briefs, remote: data.remoteRows.value }, t, router)
      : []
  )
  const docs = computed(() => buildDocItems(data.docs.value, t, router))
  const commands = useCommandActions(options, data, reportFailure)
  const recent = computed<PaletteItem[]>(() => {
    const lookup = new Map<string, PaletteItem>()
    for (const item of [
      ...projects.value,
      ...pages.value,
      ...commands.value,
      ...components.value
    ]) {
      lookup.set(item.id, item)
    }
    return recentIds.value
      .map((id) => lookup.get(id))
      .filter((item): item is PaletteItem => Boolean(item))
  })

  return computed<AllGroups>(() => ({
    recent: recent.value,
    projects: projects.value,
    components: components.value,
    pages: pages.value,
    commands: commands.value,
    docs: docs.value
  }))
}

function bindPaletteShortcut(isOpen: Ref<boolean>, open: () => void, close: () => void): void {
  function onKeydown(event: KeyboardEvent): void {
    if (isToggleShortcut(event)) {
      event.preventDefault()
      if (isOpen.value) close()
      else open()
    } else if (event.key === 'Escape' && isOpen.value) {
      event.preventDefault()
      close()
    }
  }
  onMounted(() => window.addEventListener('keydown', onKeydown))
  onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown))
}

export function useCommandPalette(options: UseCommandPaletteOptions) {
  const isOpen = ref(false)
  const query = ref('')
  const activeIndex = ref(0)
  const recentIds = ref<string[]>(loadRecentIds())
  const parsed = computed(() => parsePaletteQuery(query.value))
  const prefix = computed(() => parsed.value.prefix)
  const text = computed(() => parsed.value.text)
  const data = usePaletteData(isOpen, prefix, text)
  const groups = usePaletteItems(options, data, recentIds)
  const sections = computed(() => assembleSections(prefix.value, text.value, groups.value))
  const flatItems = computed(() => sections.value.flatMap((s) => s.items))
  const loading = computed(
    () => (prefix.value === '?' && data.docsLoading.value) || data.remoteLoading.value
  )

  watch(flatItems, (items) => {
    if (!items.length || activeIndex.value >= items.length) activeIndex.value = 0
  })
  watch(query, () => void (activeIndex.value = 0))

  const close = (): void => void (isOpen.value = false)
  const open = (initial = ''): void => {
    query.value = initial
    activeIndex.value = 0
    isOpen.value = true
  }
  const setMode = (next: PalettePrefix): void => {
    query.value = next ? `${next}${text.value}` : text.value
    activeIndex.value = 0
  }
  const move = (delta: number): void => {
    const count = flatItems.value.length
    if (count) activeIndex.value = (activeIndex.value + delta + count) % count
  }
  const execute = (item: PaletteItem, run: () => void | Promise<void>): void => {
    if (item.recordRecent) recentIds.value = recordRecentId(item.id)
    close()
    void run()
  }
  const runItem = (item: PaletteItem): void => execute(item, item.run)
  const runSubAction = (item: PaletteItem, action: PaletteSubAction): void =>
    execute(item, action.run)
  const runActive = (): void => {
    const target = flatItems.value[activeIndex.value]
    if (target) runItem(target)
  }

  bindPaletteShortcut(isOpen, open, close)
  const state = { isOpen, query, prefix, sections, activeIndex, loading }
  return { ...state, open, close, setMode, move, runItem, runSubAction, runActive }
}
