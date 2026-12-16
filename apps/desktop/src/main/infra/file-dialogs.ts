import { readFile, stat, writeFile } from 'node:fs/promises'
import { basename } from 'node:path'
import { dialog, type BrowserWindow } from 'electron'
import { fail, ok, type Result } from '@workbench/shared'
import { dialogTitleText, type DialogTitle } from './dialog-titles'

export type { DialogTitle } from './dialog-titles'

/** 当前的界面语言（决定对话框标题的文字）。 */
type LocaleOf = () => Promise<string>

interface PickedFile {
  readonly name: string
  readonly bytes: Uint8Array
}

interface PickOptions {
  readonly title: DialogTitle
  readonly extensions: readonly string[]
  readonly maxBytes: number
}

/** 文件只经由主进程的系统对话框读写；渲染进程拿不到本地路径以外的任何文件能力。 */
export interface FileDialogs {
  pick(options: PickOptions): Promise<Result<PickedFile>>
  save(defaultName: string, bytes: Uint8Array): Promise<Result<{ path: string }>>
  /** 只选择路径、不读取内容（可执行文件、项目文件夹等）。 */
  choosePath(options: ChoosePathOptions): Promise<Result<string>>
}

interface SavePathOptions {
  readonly title: DialogTitle
  readonly defaultName: string
  readonly extensions: readonly string[]
}

interface ChoosePathOptions {
  readonly title: DialogTitle
  readonly kind: 'file' | 'directory'
  /** 只对 kind 为 file 时有效；为空表示不限类型。 */
  readonly extensions?: readonly string[]
}

const cancelled = () => fail('invalid', '已取消', { code: 'cancelled' })

async function readValidatedPickedFile(
  path: string,
  maxBytes: number
): Promise<Result<{ readonly name: string; readonly bytes: Uint8Array }>> {
  try {
    const st = await stat(path)
    if (!st.isFile()) {
      return fail('invalid', '所选路径不是有效文件', { code: 'editor_file_unreadable' })
    }
    if (st.size > maxBytes) {
      const limit = `${Math.round(maxBytes / 1024 ** 2)} MB`
      return fail('invalid', `文件超过 ${limit}`, { code: 'file_too_large', params: { limit } })
    }
    const buf = await readFile(path)
    return ok({
      name: basename(path),
      bytes: new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength)
    })
  } catch {
    return fail('invalid', '无法读取所选文件', { code: 'editor_file_unreadable' })
  }
}

export function createFileDialogs(
  parent: () => BrowserWindow | undefined,
  locale: LocaleOf
): FileDialogs {
  return {
    async pick({ title, extensions, maxBytes }) {
      const window = parent()
      const options = {
        title: dialogTitleText(title, await locale()),
        properties: ['openFile' as const],
        filters: [{ name: extensions.join(' / '), extensions: [...extensions] }]
      }
      const result = window
        ? await dialog.showOpenDialog(window, options)
        : await dialog.showOpenDialog(options)
      const path = result.filePaths[0]
      if (result.canceled || !path) return cancelled()
      return readValidatedPickedFile(path, maxBytes)
    },
    async choosePath({ title, kind, extensions }) {
      const window = parent()
      const options = {
        title: dialogTitleText(title, await locale()),
        properties: [kind === 'file' ? ('openFile' as const) : ('openDirectory' as const)],
        filters: extensions?.length
          ? [{ name: extensions.join(' / '), extensions: [...extensions] }]
          : []
      }
      const result = window
        ? await dialog.showOpenDialog(window, options)
        : await dialog.showOpenDialog(options)
      const path = result.filePaths[0]
      return result.canceled || !path ? cancelled() : ok(path)
    },
    async save(defaultName, bytes) {
      const window = parent()
      const options = { defaultPath: defaultName }
      const result = window
        ? await dialog.showSaveDialog(window, options)
        : await dialog.showSaveDialog(options)
      if (result.canceled || !result.filePath) return cancelled()
      await writeFile(result.filePath, bytes)
      return ok({ path: result.filePath })
    }
  }
}

/** 选择保存位置，不写入文件；extensions 不带点，第一个为默认。 */
export function createSavePathChooser(parent: () => BrowserWindow | undefined, locale: LocaleOf) {
  return async ({ title, defaultName, extensions }: SavePathOptions): Promise<Result<string>> => {
    const window = parent()
    const options = {
      title: dialogTitleText(title, await locale()),
      defaultPath: defaultName,
      filters: extensions.map((ext) => ({ name: `.${ext}`, extensions: [ext] }))
    }
    const result = window
      ? await dialog.showSaveDialog(window, options)
      : await dialog.showSaveDialog(options)
    return result.canceled || !result.filePath ? cancelled() : ok(result.filePath)
  }
}

interface WindowFilePickOptions {
  readonly parent: BrowserWindow | undefined
  readonly title: DialogTitle
  readonly filterName: string
  readonly extensions: readonly string[]
  readonly allowedSuffixes: readonly string[]
  readonly maxBytes: number
  readonly unsupportedCode: string
  readonly invalidCode: string
}

async function readValidatedPickedText(
  selectedPath: string,
  opts: WindowFilePickOptions
): Promise<Result<{ readonly name: string; readonly text: string }>> {
  const fileName = basename(selectedPath)
  const lower = fileName.toLowerCase()
  if (!opts.allowedSuffixes.some((suffix) => lower.endsWith(suffix))) {
    return fail('invalid', '所选文件扩展名不受支持', { code: opts.unsupportedCode })
  }
  try {
    const st = await stat(selectedPath)
    if (!st.isFile() || st.size === 0) {
      return fail('invalid', '所选文件无效或内容为空', { code: opts.invalidCode })
    }
    if (st.size > opts.maxBytes) {
      const limit = `${Math.round(opts.maxBytes / 1024 ** 2)} MB`
      return fail('invalid', `文件超过 ${limit}`, { code: 'file_too_large', params: { limit } })
    }
    const text = await readFile(selectedPath, 'utf8')
    return ok({ name: fileName, text })
  } catch {
    return fail('invalid', '无法读取所选文件', { code: opts.invalidCode })
  }
}

/** 面向指定编辑器窗口的模态单文件只读选择器，内置后缀、文件类型与体积上限校验。 */
export function createWindowFilePicker(locale: LocaleOf) {
  return async (
    opts: WindowFilePickOptions
  ): Promise<Result<{ readonly name: string; readonly text: string }>> => {
    const dialogOpts = {
      title: dialogTitleText(opts.title, await locale()),
      properties: ['openFile' as const],
      filters: [{ name: opts.filterName, extensions: [...opts.extensions] }]
    }
    const win = opts.parent && !opts.parent.isDestroyed() ? opts.parent : undefined
    const result = win
      ? await dialog.showOpenDialog(win, dialogOpts)
      : await dialog.showOpenDialog(dialogOpts)
    const selectedPath = result.filePaths[0]
    if (result.canceled || !selectedPath) return cancelled()
    return readValidatedPickedText(selectedPath, opts)
  }
}
