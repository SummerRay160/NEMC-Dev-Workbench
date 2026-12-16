/** 无头 Electron WebGL2 Contact Sheet 离屏渲染与 Live/Draft 双轨叠影像素验收测试。 */
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build as viteBuild } from 'vite'
import { describe, expect, it } from 'vitest'

interface ContactSheetReport {
  readonly error?: string
  readonly glError: number
  readonly consoleErrors: readonly string[]
  readonly live: {
    readonly width: number
    readonly height: number
    readonly cellCount: number
    readonly pngHeader: readonly number[]
    readonly nonBgPerCell: readonly number[]
  }
  readonly overlay: {
    readonly width: number
    readonly height: number
    readonly cellCount: number
    readonly pngHeader: readonly number[]
    readonly nonBgPerCell: readonly number[]
  }
  readonly diffPixelsAtT05: number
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

function buildBrowserHarnessSource(): string {
  const rendering = RENDERING_ROOT.replace(/\\/g, '/')
  return `import * as THREE from 'three';
import { buildProceduralPlayerRigDocument, inferRigPhysicsMeta } from '@workbench/mc-model-anim-engine';
import { renderContactSheetPng } from '${rendering}/contact-sheet';

async function decodePngRgba(pngBytes) {
  const blob = new Blob([pngBytes], { type: 'image/png' });
  const bmp = await createImageBitmap(blob);
  const cv = document.createElement('canvas');
  cv.width = bmp.width;
  cv.height = bmp.height;
  const ctx = cv.getContext('2d');
  ctx.drawImage(bmp, 0, 0);
  bmp.close();
  return { width: cv.width, height: cv.height, data: ctx.getImageData(0, 0, cv.width, cv.height).data };
}

function countNonBgInCells(rgba, sheetW, cw, ch, rows, cols) {
  const counts = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      let n = 0;
      for (let y = 22; y < ch - 2; y++) {
        for (let x = 2; x < cw - 2; x++) {
          const idx = ((r * ch + y) * sheetW + (c * cw + x)) * 4;
          const dr = Math.abs(rgba[idx] - 27);
          const dg = Math.abs(rgba[idx + 1] - 29);
          const db = Math.abs(rgba[idx + 2] - 33);
          if (dr + dg + db > 12) n++;
        }
      }
      counts.push(n);
    }
  }
  return counts;
}

window.__runContactSheetChecks = async function () {
  const canvas = document.getElementById('gl');
  const gl = canvas.getContext('webgl2', { alpha: true, antialias: false, preserveDrawingBuffer: true });
  if (!gl) return { error: 'WebGL2 初始化失败' };
  const renderer = new THREE.WebGLRenderer({ canvas, context: gl, alpha: true, antialias: false, preserveDrawingBuffer: true });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.setPixelRatio(1);
  renderer.setSize(128, 128, false);
  renderer.setClearColor(0x000000, 0);

  try {
    const doc = buildProceduralPlayerRigDocument('steve');
    const rigMeta = inferRigPhysicsMeta(doc);
    const liveClip = {
      id: 'clip_live',
      name: 'slash',
      length: 1,
      loop: 'once',
      override: false,
      snapping: 24,
      effects: [],
      tracks: [
        {
          boneName: 'rightArm',
          channel: 'rotation',
          keyframes: [
            { id: 'l0', time: 0, interpolation: 'linear', uniform: false, dataPoints: [{ pre: [0, 0, 0] }] },
            { id: 'l1', time: 0.5, interpolation: 'linear', uniform: false, dataPoints: [{ pre: [-15, 0, 0] }] }
          ]
        }
      ]
    };
    const draftClip = {
      ...liveClip,
      id: 'clip_draft',
      tracks: [
        {
          boneName: 'rightArm',
          channel: 'rotation',
          keyframes: [
            { id: 'd0', time: 0, interpolation: 'linear', uniform: false, dataPoints: [{ pre: [0, 0, 0] }] },
            { id: 'd1', time: 0.5, interpolation: 'linear', uniform: false, dataPoints: [{ pre: [-110, 25, 15] }] }
          ]
        },
        {
          boneName: 'leftLeg',
          channel: 'rotation',
          keyframes: [
            { id: 'd2', time: 0.5, interpolation: 'linear', uniform: false, dataPoints: [{ pre: [45, 0, 0] }] }
          ]
        }
      ]
    };

    const views = ['three_quarter', 'front', 'side'];
    const timestamps = [0, 0.5];
    const cw = 128;
    const ch = 128;

    const liveOut = await renderContactSheetPng({
      renderer,
      doc,
      liveClip,
      draftClip: null,
      targetMode: 'live',
      timestamps,
      views,
      cellWidth: cw,
      cellHeight: ch,
      showGuides: true,
      rigMeta
    });

    const overlayOut = await renderContactSheetPng({
      renderer,
      doc,
      liveClip,
      draftClip,
      targetMode: 'overlay',
      timestamps,
      views,
      cellWidth: cw,
      cellHeight: ch,
      showGuides: true,
      rigMeta
    });

    const liveRgba = await decodePngRgba(liveOut.pngBytes);
    const overlayRgba = await decodePngRgba(overlayOut.pngBytes);

    let diffPixelsAtT05 = 0;
    for (let y = ch + 22; y < ch * 2 - 2; y++) {
      for (let x = 2; x < liveOut.width - 2; x++) {
        const idx = (y * liveOut.width + x) * 4;
        const delta =
          Math.abs(liveRgba.data[idx] - overlayRgba.data[idx]) +
          Math.abs(liveRgba.data[idx + 1] - overlayRgba.data[idx + 1]) +
          Math.abs(liveRgba.data[idx + 2] - overlayRgba.data[idx + 2]);
        if (delta > 6) diffPixelsAtT05++;
      }
    }

    return {
      glError: gl.getError(),
      consoleErrors: [],
      live: {
        width: liveOut.width,
        height: liveOut.height,
        cellCount: liveOut.cellCount,
        pngHeader: Array.from(liveOut.pngBytes.subarray(0, 8)),
        nonBgPerCell: countNonBgInCells(liveRgba.data, liveOut.width, cw, ch, 2, 3)
      },
      overlay: {
        width: overlayOut.width,
        height: overlayOut.height,
        cellCount: overlayOut.cellCount,
        pngHeader: Array.from(overlayOut.pngBytes.subarray(0, 8)),
        nonBgPerCell: countNonBgInCells(overlayRgba.data, overlayOut.width, cw, ch, 2, 3)
      },
      diffPixelsAtT05
    };
  } catch (err) {
    return { error: err instanceof Error ? (err.stack || err.message) : String(err), glError: -1, consoleErrors: [] };
  } finally {
    renderer.dispose();
  }
};
`
}

function buildElectronMainSource(): string {
  return `const { app, BrowserWindow } = require('electron');
const { writeFileSync } = require('node:fs');
const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const htmlPath = args[0];
const reportPath = args[1];
app.commandLine.appendSwitch('use-gl', 'angle');
app.commandLine.appendSwitch('use-angle', 'swiftshader');
app.commandLine.appendSwitch('enable-webgl');
app.commandLine.appendSwitch('ignore-gpu-blocklist');
app.whenReady().then(async () => {
  let exitCode = 0;
  const consoleErrors = [];
  try {
    const win = new BrowserWindow({
      show: false,
      width: 256,
      height: 256,
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true }
    });
    win.webContents.on('console-message', (_e, level, msg) => {
      if (level >= 3) consoleErrors.push(msg);
    });
    await win.loadFile(htmlPath);
    const result = await win.webContents.executeJavaScript(
      'typeof window.__runContactSheetChecks === "function" ? window.__runContactSheetChecks() : { error: "missing __runContactSheetChecks" }'
    );
    if (result && typeof result === 'object') result.consoleErrors = consoleErrors;
    if (result && result.error) exitCode = 1;
    writeFileSync(reportPath, JSON.stringify(result, null, 2), 'utf8');
  } catch (err) {
    const detail = err instanceof Error ? (err.stack || err.message) : String(err);
    writeFileSync(reportPath, JSON.stringify({ error: detail, consoleErrors }), 'utf8');
    exitCode = 1;
  } finally {
    app.exit(exitCode);
  }
});
`
}

async function buildBundle(workDir: string): Promise<void> {
  const entryPath = join(workDir, 'harness.ts')
  writeFileSync(entryPath, buildBrowserHarnessSource(), 'utf8')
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
        name: 'ContactSheetHarness',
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
    throw new Error('Vite 未产出 Contact Sheet 测试脚本 chunk')
  }
  writeFileSync(join(workDir, 'harness.js'), chunk.code, 'utf8')
}

function runHeadlessElectron(
  electronExe: string,
  workDir: string,
  htmlPath: string
): Promise<ContactSheetReport> {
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
      rejectRun(new Error(`Electron Contact Sheet 测试超时：${stderr}`))
    }, 45_000)
    child.on('error', (err) => {
      clearTimeout(timer)
      rejectRun(err)
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      if (!existsSync(reportPath)) {
        rejectRun(new Error(`Electron 未输出报告（exit=${code}）：${stderr}`))
        return
      }
      const parsed = JSON.parse(readFileSync(reportPath, 'utf8')) as ContactSheetReport
      if (code !== 0 || parsed.error) {
        rejectRun(new Error(`Electron 渲染测试失败（exit=${code}）：${parsed.error ?? stderr}`))
        return
      }
      resolveRun(parsed)
    })
  })
}

describe('无头 Electron WebGL2 Contact Sheet 与双轨叠影验收', () => {
  it.skipIf(!ELECTRON_EXE)(
    '正确渲染多时刻 × 多视角非空白 PNG，并清晰呈现 Live 与 Draft 半透明叠影像素差异且零 WebGL 错误',
    async () => {
      const electronExe = ELECTRON_EXE ?? ''
      const workDir = mkdtempSync(join(tmpdir(), 'nw-contact-sheet-'))
      try {
        await buildBundle(workDir)
        const htmlPath = join(workDir, 'index.html')
        writeFileSync(
          htmlPath,
          '<!doctype html><html><body><canvas id="gl" width="128" height="128"></canvas><script src="./harness.js"></script></body></html>',
          'utf8'
        )
        const report = await runHeadlessElectron(electronExe, workDir, htmlPath)
        expect(report.glError).toBe(0)
        expect(report.consoleErrors).toEqual([])
        const pngSig = [137, 80, 78, 71, 13, 10, 26, 10]
        expect(report.live.pngHeader).toEqual(pngSig)
        expect(report.overlay.pngHeader).toEqual(pngSig)
        expect(report.live.width).toBe(384)
        expect(report.live.height).toBe(256)
        expect(report.live.cellCount).toBe(6)
        expect(report.overlay.cellCount).toBe(6)
        for (const count of report.live.nonBgPerCell) {
          expect(count).toBeGreaterThan(20)
        }
        for (const count of report.overlay.nonBgPerCell) {
          expect(count).toBeGreaterThan(20)
        }
        expect(report.diffPixelsAtT05).toBeGreaterThan(30)
      } finally {
        rmSync(workDir, { recursive: true, force: true })
      }
    },
    60_000
  )
})
