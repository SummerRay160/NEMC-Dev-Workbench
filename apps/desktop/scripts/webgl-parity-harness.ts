/** 无头 Electron WebGL2 像素一致性测试夹具生成器。 */
import { BROWSER_HELPER_SCRIPT } from './webgl-parity-browser-helpers'

export interface HarnessPaths {
  readonly renderingRoot: string
}

const RUNNER_SCRIPT = `
async function renderDocSample(ctx, spec) {
  const scene = new THREE.Scene();
  const graph = buildSceneGraphController(makeSingleCubeDoc(spec), {
    profile: ctx.profile,
    viewportMode: spec.viewportMode ?? 'textured',
    texturesById: ctx.texturesById,
    shade: spec.shade
  });
  scene.add(graph.root);
  const cam = makeOrtho(spec.camPos);
  const { screen, fbo } = readScreenAndFbo(ctx.renderer, scene, cam, 64);
  graph.dispose();
  return { screen, fbo };
}

async function runColorParity(ctx, pngTex, tgaTex) {
  const faces = makeAllFaces('t1', [0, 0, 4, 4], 0);
  const baseSpec = {
    from: [-1, -1, -1],
    to: [1, 1, 1],
    boxUv: false,
    mirrorUv: false,
    faces,
    shade: false,
    camPos: [0, 0, 5]
  };
  const pngRes = await renderDocSample(
    { ...ctx, texturesById: new Map([['t1', pngTex]]) },
    { ...baseSpec, textures: [{ id: 't1', name: 't1', path: 't1', width: 4, height: 4 }] }
  );
  const tgaRes = await renderDocSample(
    { ...ctx, texturesById: new Map([['t1', tgaTex]]) },
    { ...baseSpec, textures: [{ id: 't1', name: 't1', path: 't1', width: 4, height: 4 }] }
  );
  const solidChecks = {};
  for (const hex of [0x808080, 0x336699]) {
    const scene = new THREE.Scene();
    const geo = new THREE.BoxGeometry(2, 2, 2);
    const mat = createSolidShaderMaterial({ baseColor: hex, shade: false });
    scene.add(new THREE.Mesh(geo, mat));
    const { screen, fbo } = readScreenAndFbo(ctx.renderer, scene, makeOrtho([0, 0, 5]), 64);
    geo.dispose();
    mat.dispose();
    solidChecks[hex.toString(16)] = {
      screen: pixelAt(screen, 64, 32, 32),
      fbo: pixelAt(fbo, 64, 32, 32)
    };
  }
  return {
    pngScreen: pixelAt(pngRes.screen, 64, 32, 32),
    pngFbo: pixelAt(pngRes.fbo, 64, 32, 32),
    tgaScreen: pixelAt(tgaRes.screen, 64, 32, 32),
    tgaFbo: pixelAt(tgaRes.fbo, 64, 32, 32),
    solid: solidChecks
  };
}

function sampleQuadrants(buf) {
  return {
    tl: pixelAt(buf, 64, 16, 16),
    tr: pixelAt(buf, 64, 48, 16),
    bl: pixelAt(buf, 64, 16, 48),
    br: pixelAt(buf, 64, 48, 48)
  };
}

async function runUvAndOrientationChecks(ctx, pngQuad, tgaQuad) {
  const textures = [{ id: 'q', name: 'q', path: 'q', width: 4, height: 4 }];
  const boxCases = [];
  for (const mirrorUv of [false, true]) {
    const spec = {
      textures,
      from: [-1, -1, -0.5],
      to: [1, 1, 0.5],
      boxUv: true,
      mirrorUv,
      faces: makeAllFaces('q', [0, 0, 4, 4], 0),
      shade: false,
      camPos: [0, 0, -5]
    };
    const p = await renderDocSample({ ...ctx, texturesById: new Map([['q', pngQuad]]) }, spec);
    const t = await renderDocSample({ ...ctx, texturesById: new Map([['q', tgaQuad]]) }, spec);
    boxCases.push({ mirrorUv, png: sampleQuadrants(p.fbo), tga: sampleQuadrants(t.fbo) });
  }
  const rotCases = [];
  for (const rotation of [0, 90, 180, 270]) {
    const spec = {
      textures,
      from: [-1, -1, -1],
      to: [1, 1, 1],
      boxUv: false,
      mirrorUv: false,
      faces: makeAllFaces('q', [0, 0, 4, 4], rotation),
      shade: false,
      camPos: [0, 0, 5]
    };
    const p = await renderDocSample({ ...ctx, texturesById: new Map([['q', pngQuad]]) }, spec);
    const t = await renderDocSample({ ...ctx, texturesById: new Map([['q', tgaQuad]]) }, spec);
    rotCases.push({ rotation, png: sampleQuadrants(p.fbo), tga: sampleQuadrants(t.fbo) });
  }
  return { boxCases, rotCases };
}

async function runEmissiveAndLayeredChecks(ctx, cache) {
  const emTex = cache.setFromRgba({
    key: 'em',
    projectId: 'p',
    rgba: makeSolid4x4Rgba(200, 100, 50, 128),
    width: 4,
    height: 4
  });
  const emRes = await renderDocSample(
    { ...ctx, texturesById: new Map([['em', emTex]]) },
    {
      textures: [{ id: 'em', name: 'em', path: 'em', width: 4, height: 4, renderMode: 'emissive' }],
      from: [-1, -1, -1],
      to: [1, 1, 1],
      boxUv: false,
      mirrorUv: false,
      faces: makeAllFaces('em', [0, 0, 4, 4], 0),
      shade: true,
      camPos: [5, 0, 0]
    }
  );
  const t0 = cache.setFromRgba({
    key: 'l0',
    projectId: 'p',
    rgba: makeSolid4x4Rgba(255, 0, 0, 128),
    width: 4,
    height: 4
  });
  const t1 = cache.setFromRgba({
    key: 'l1',
    projectId: 'p',
    rgba: makeSolid4x4Rgba(0, 255, 0, 128),
    width: 4,
    height: 4
  });
  const t2 = cache.setFromRgba({
    key: 'l2',
    projectId: 'p',
    rgba: makeSolid4x4Rgba(0, 0, 255, 255),
    width: 4,
    height: 4
  });
  const layRes = await renderDocSample(
    { ...ctx, texturesById: new Map([['l0', t0], ['l1', t1], ['l2', t2]]) },
    {
      textures: [
        { id: 'l2', name: 'l2', path: 'l2', width: 4, height: 4, renderMode: 'layered', layerRole: 'base' },
        { id: 'l1', name: 'l1', path: 'l1', width: 4, height: 4, renderMode: 'layered', layerRole: 'overlay' },
        { id: 'l0', name: 'l0', path: 'l0', width: 4, height: 4, renderMode: 'layered', layerRole: 'detail' }
      ],
      from: [-1, -1, -1],
      to: [1, 1, 1],
      boxUv: false,
      mirrorUv: false,
      faces: makeAllFaces('l0', [0, 0, 4, 4], 0),
      shade: false,
      camPos: [0, 0, 5]
    }
  );
  return {
    emissiveScreen: pixelAt(emRes.screen, 64, 32, 32),
    emissiveFbo: pixelAt(emRes.fbo, 64, 32, 32),
    layeredScreen: pixelAt(layRes.screen, 64, 32, 32),
    layeredFbo: pixelAt(layRes.fbo, 64, 32, 32)
  };
}

window.__runWebglParityChecks = async function () {
  const canvas = document.getElementById('gl');
  const gl = canvas.getContext('webgl2', { alpha: true, antialias: false, preserveDrawingBuffer: true });
  if (!gl) throw new Error('WebGL2 上下文初始化失败');
  const renderer = new THREE.WebGLRenderer({ canvas, context: gl, alpha: true, antialias: false, preserveDrawingBuffer: true });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.setPixelRatio(1);
  renderer.setSize(64, 64, false);
  renderer.setClearColor(0x000000, 0);
  const cache = new GpuTextureCache();
  try {
    const goldRgba = makeSolid4x4Rgba(230, 184, 77, 255);
    const pngGold = await cache.loadFromBytes({ key: 'png-gold', projectId: 'p', bytes: await encodeRgbaToPngBytes(goldRgba, { width: 4, height: 4 }), ext: 'png' });
    const tgaGold = await cache.loadFromBytes({ key: 'tga-gold', projectId: 'p', bytes: encodeUncompressedTga(goldRgba, 4, 4, false), ext: 'tga' });
    const quadRgba = makeQuadrant4x4Rgba();
    const pngQuad = await cache.loadFromBytes({ key: 'png-quad', projectId: 'p', bytes: await encodeRgbaToPngBytes(quadRgba, { width: 4, height: 4 }), ext: 'png' });
    const tgaQuad = await cache.loadFromBytes({ key: 'tga-quad', projectId: 'p', bytes: encodeUncompressedTga(quadRgba, 4, 4, false), ext: 'tga' });
    const ctx = { renderer, profile: getFormatProfile('bedrock_entity') };
    return {
      color: await runColorParity(ctx, pngGold, tgaGold),
      uv: await runUvAndOrientationChecks(ctx, pngQuad, tgaQuad),
      shader: await runEmissiveAndLayeredChecks(ctx, cache)
    };
  } catch (err) {
    return { error: err instanceof Error ? (err.stack || err.message) : String(err) };
  } finally {
    cache.dispose();
    renderer.dispose();
  }
};
`

/** 构建在无头 Electron 渲染进程中运行的 WebGL2 像素验证源码。 */
export function buildParityHarnessSource(paths: HarnessPaths): string {
  const root = paths.renderingRoot.replace(/\\/g, '/')
  const imports = [
    `import * as THREE from 'three';`,
    `import { getFormatProfile } from '@workbench/mc-model-anim-engine';`,
    `import { GpuTextureCache } from '${root}/gpu-texture-cache';`,
    `import { captureRenderPassesRgba, flipAndUnpremultiplyRgba } from '${root}/fbo-readback';`,
    `import { encodeRgbaToPngBytes } from '${root}/encoders/media-encoder';`,
    `import { createSolidShaderMaterial } from '${root}/shaders/solid-shader';`,
    `import { buildSceneGraphController } from '${root}/nodes/node-controllers';`
  ].join('\n')
  return `${imports}\n${BROWSER_HELPER_SCRIPT}\n${RUNNER_SCRIPT}`
}

/** 构建无头 Electron 主进程启动脚本，使用 SwiftShader WebGL2 与隔离用户目录。 */
export function buildElectronMainSource(): string {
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
  const logs = [];
  try {
    const win = new BrowserWindow({
      show: false,
      width: 128,
      height: 128,
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true }
    });
    win.webContents.on('console-message', (_e, _lvl, msg) => logs.push(msg));
    await win.loadFile(htmlPath);
    const result = await win.webContents.executeJavaScript(
      'typeof window.__runWebglParityChecks === "function" ? window.__runWebglParityChecks() : { error: "missing __runWebglParityChecks" }'
    );
    if (result && result.error) exitCode = 1;
    writeFileSync(reportPath, JSON.stringify(result, null, 2), 'utf8');
  } catch (err) {
    const detail = err instanceof Error ? (err.stack || err.message) : Object.prototype.toString.call(err);
    writeFileSync(reportPath, JSON.stringify({ error: detail + ' | logs=' + logs.join('; ') }), 'utf8');
    exitCode = 1;
  } finally {
    app.exit(exitCode);
  }
});
`
}
