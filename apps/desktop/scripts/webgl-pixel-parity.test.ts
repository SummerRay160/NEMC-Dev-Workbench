/** 无头 Electron WebGL2 像素一致性自动化验收测试。 */
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build as viteBuild } from 'vite'
import { describe, expect, it } from 'vitest'
import { buildElectronMainSource, buildParityHarnessSource } from './webgl-parity-harness'

type RgbaTuple = readonly [number, number, number, number]

interface QuadrantSample {
  readonly tl: RgbaTuple
  readonly tr: RgbaTuple
  readonly bl: RgbaTuple
  readonly br: RgbaTuple
}

interface ParityReport {
  readonly color: {
    readonly pngScreen: RgbaTuple
    readonly pngFbo: RgbaTuple
    readonly tgaScreen: RgbaTuple
    readonly tgaFbo: RgbaTuple
    readonly solid: Readonly<
      Record<string, { readonly screen: RgbaTuple; readonly fbo: RgbaTuple }>
    >
  }
  readonly uv: {
    readonly boxCases: readonly {
      readonly mirrorUv: boolean
      readonly png: QuadrantSample
      readonly tga: QuadrantSample
    }[]
    readonly rotCases: readonly {
      readonly rotation: number
      readonly png: QuadrantSample
      readonly tga: QuadrantSample
    }[]
  }
  readonly shader: {
    readonly emissiveScreen: RgbaTuple
    readonly emissiveFbo: RgbaTuple
    readonly layeredScreen: RgbaTuple
    readonly layeredFbo: RgbaTuple
  }
}

const SCRIPTS_DIR = dirname(fileURLToPath(import.meta.url))
const DESKTOP_DIR = resolve(SCRIPTS_DIR, '..')
const REPO_ROOT = resolve(DESKTOP_DIR, '../..')
const RENDERING_ROOT = resolve(
  DESKTOP_DIR,
  'src/renderer/src/features/studio-editor/editors/model-anim/rendering'
)
const req = createRequire(import.meta.url)

function resolveElectronBinary(): string | null {
  if (process.env.ELECTRON_SKIP_BINARY_DOWNLOAD === '1') return null
  try {
    const electronDir = dirname(req.resolve('electron/package.json'))
    const pathTxt = join(electronDir, 'path.txt')
    if (!existsSync(pathTxt)) return null
    const exeName = readFileSync(pathTxt, 'utf8').trim()
    const base = process.env.ELECTRON_OVERRIDE_DIST_PATH || join(electronDir, 'dist')
    const fullPath = join(base, exeName)
    return existsSync(fullPath) ? fullPath : null
  } catch {
    return null
  }
}

const ELECTRON_EXE = resolveElectronBinary()

async function buildBrowserHarnessBundle(workDir: string): Promise<string> {
  const entryPath = join(workDir, 'harness.ts')
  writeFileSync(entryPath, buildParityHarnessSource({ renderingRoot: RENDERING_ROOT }), 'utf8')
  const threeDir = join(DESKTOP_DIR, 'node_modules/three')
  const out = await viteBuild({
    root: DESKTOP_DIR,
    logLevel: 'silent',
    resolve: {
      alias: [
        { find: 'three', replacement: threeDir },
        {
          find: /^@workbench\/mc-model-anim-engine$/,
          replacement: resolve(REPO_ROOT, 'packages/mc-model-anim-engine/src/index.ts')
        },
        {
          find: /^@workbench\/shared\/jsonc$/,
          replacement: resolve(REPO_ROOT, 'packages/shared/src/jsonc/index.ts')
        },
        {
          find: /^@workbench\/shared$/,
          replacement: resolve(REPO_ROOT, 'packages/shared/src/index.ts')
        }
      ]
    },
    build: {
      write: false,
      minify: false,
      target: 'esnext',
      lib: {
        entry: entryPath,
        formats: ['iife'],
        name: 'WebglParityHarness',
        fileName: () => 'harness.js'
      }
    }
  })
  const outputs = Array.isArray(out) ? out : [out]
  const firstOutput = outputs[0]
  const chunk =
    firstOutput && 'output' in firstOutput
      ? firstOutput.output.find((item) => item.type === 'chunk')
      : undefined
  if (!chunk || chunk.type !== 'chunk') {
    throw new Error('Vite 未产出浏览器测试脚本 chunk')
  }
  const bundlePath = join(workDir, 'harness.js')
  writeFileSync(bundlePath, chunk.code, 'utf8')
  return bundlePath
}

function parseReportFile(reportPath: string, code: number | null, stderr: string): ParityReport {
  if (!existsSync(reportPath)) {
    throw new Error(`Electron 未输出报告（exit=${code}）：${stderr}`)
  }
  const parsed = JSON.parse(readFileSync(reportPath, 'utf8')) as ParityReport & { error?: string }
  if (code !== 0 || parsed.error) {
    throw new Error(`Electron 渲染测试失败（exit=${code}）：${parsed.error ?? stderr}`)
  }
  return parsed
}

function runHeadlessElectron(
  electronExe: string,
  workDir: string,
  htmlPath: string
): Promise<ParityReport> {
  const mainPath = join(workDir, 'main.cjs')
  const reportPath = join(workDir, 'report.json')
  const userDataDir = join(workDir, 'user-data')
  writeFileSync(mainPath, buildElectronMainSource(), 'utf8')
  return new Promise((resolveRun, rejectRun) => {
    const child = spawn(
      electronExe,
      [
        mainPath,
        '--use-gl=angle',
        '--use-angle=swiftshader',
        '--enable-webgl',
        '--ignore-gpu-blocklist',
        `--user-data-dir=${userDataDir}`,
        htmlPath,
        reportPath
      ],
      { stdio: ['ignore', 'pipe', 'pipe'] }
    )
    let stderr = ''
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8')
    })
    const timer = setTimeout(() => {
      child.kill()
      rejectRun(new Error(`Electron WebGL2 测试超时：${stderr}`))
    }, 45_000)
    child.on('error', (err) => {
      clearTimeout(timer)
      rejectRun(err)
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      try {
        resolveRun(parseReportFile(reportPath, code, stderr))
      } catch (err) {
        rejectRun(err)
      }
    })
  })
}

function expectRgbaClose(actual: RgbaTuple, expected: RgbaTuple, tolerance = 1): void {
  for (let i = 0; i < 4; i++) {
    expect(Math.abs((actual[i] ?? 0) - (expected[i] ?? 0))).toBeLessThanOrEqual(tolerance)
  }
}

function expectQuadrantsClose(actual: QuadrantSample, expected: QuadrantSample): void {
  expectRgbaClose(actual.tl, expected.tl)
  expectRgbaClose(actual.tr, expected.tr)
  expectRgbaClose(actual.bl, expected.bl)
  expectRgbaClose(actual.br, expected.br)
}

const TL: RgbaTuple = [255, 0, 0, 255]
const TR: RgbaTuple = [0, 255, 0, 255]
const BL: RgbaTuple = [0, 0, 255, 255]
const BR: RgbaTuple = [230, 184, 77, 255]

function assertColorParity(color: ParityReport['color']): void {
  expectRgbaClose(color.pngScreen, BR)
  expectRgbaClose(color.pngFbo, BR)
  expectRgbaClose(color.tgaScreen, BR)
  expectRgbaClose(color.tgaFbo, BR)
  const gray = color.solid['808080']
  const blue = color.solid['336699']
  expect(gray).toBeDefined()
  expect(blue).toBeDefined()
  if (gray && blue) {
    expectRgbaClose(gray.screen, [128, 128, 128, 255])
    expectRgbaClose(gray.fbo, [128, 128, 128, 255])
    expectRgbaClose(blue.screen, [51, 102, 153, 255])
    expectRgbaClose(blue.fbo, [51, 102, 153, 255])
  }
}

function assertUvParity(uv: ParityReport['uv']): void {
  const boxExpected: readonly QuadrantSample[] = [
    { tl: TL, tr: TR, bl: BL, br: BR },
    { tl: TR, tr: TL, bl: BR, br: BL }
  ]
  for (let i = 0; i < boxExpected.length; i++) {
    const item = uv.boxCases[i]
    const exp = boxExpected[i]
    expect(item).toBeDefined()
    if (item && exp) {
      expectQuadrantsClose(item.png, exp)
      expectQuadrantsClose(item.tga, exp)
    }
  }
  const rotExpected: Record<number, QuadrantSample> = {
    0: { tl: TL, tr: TR, bl: BL, br: BR },
    90: { tl: BL, tr: TL, bl: BR, br: TR },
    180: { tl: BR, tr: BL, bl: TR, br: TL },
    270: { tl: TR, tr: BR, bl: TL, br: BL }
  }
  for (const item of uv.rotCases) {
    const exp = rotExpected[item.rotation]
    expect(exp).toBeDefined()
    if (exp) {
      expectQuadrantsClose(item.png, exp)
      expectQuadrantsClose(item.tga, exp)
    }
  }
}

function assertShaderParity(shader: ParityReport['shader']): void {
  expectRgbaClose(shader.emissiveScreen, [160, 80, 40, 255])
  expectRgbaClose(shader.emissiveFbo, [160, 80, 40, 255])
  expectRgbaClose(shader.layeredScreen, [128, 64, 63, 255])
  expectRgbaClose(shader.layeredFbo, [128, 64, 63, 255])
}

describe('无头 Electron WebGL2 像素一致性验收', () => {
  it.skipIf(!ELECTRON_EXE)(
    'sRGB 色彩、FBO 与屏幕一致性、PNG/TGA flipY 对齐、自发光 Alpha 与多层合成全部通过',
    async () => {
      const electronExe = ELECTRON_EXE ?? ''
      const workDir = mkdtempSync(join(tmpdir(), 'nw-webgl-parity-'))
      try {
        await buildBrowserHarnessBundle(workDir)
        const htmlPath = join(workDir, 'index.html')
        writeFileSync(
          htmlPath,
          '<!doctype html><html><body><canvas id="gl" width="64" height="64"></canvas><script src="./harness.js"></script></body></html>',
          'utf8'
        )
        const report = await runHeadlessElectron(electronExe, workDir, htmlPath)
        assertColorParity(report.color)
        assertUvParity(report.uv)
        assertShaderParity(report.shader)
      } finally {
        rmSync(workDir, { recursive: true, force: true })
      }
    },
    60_000
  )
})
