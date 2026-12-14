/** 无头 Electron WebGL2 像素验证浏览器端几何与图像辅助脚本。 */

export const BROWSER_HELPER_SCRIPT = `
function encodeUncompressedTga(rgba, width, height, topOrigin) {
  const header = new Uint8Array(18);
  header[2] = 2;
  header[12] = width & 0xff;
  header[13] = (width >> 8) & 0xff;
  header[14] = height & 0xff;
  header[15] = (height >> 8) & 0xff;
  header[16] = 32;
  header[17] = topOrigin ? 0x28 : 0x08;
  const out = new Uint8Array(18 + width * height * 4);
  out.set(header, 0);
  for (let y = 0; y < height; y++) {
    const srcY = topOrigin ? y : height - 1 - y;
    for (let x = 0; x < width; x++) {
      const s = (srcY * width + x) * 4;
      const d = 18 + (y * width + x) * 4;
      out[d] = rgba[s + 2];
      out[d + 1] = rgba[s + 1];
      out[d + 2] = rgba[s];
      out[d + 3] = rgba[s + 3];
    }
  }
  return out;
}

function makeSolid4x4Rgba(r, g, b, a) {
  const buf = new Uint8Array(4 * 4 * 4);
  for (let i = 0; i < 16; i++) {
    const o = i * 4;
    buf[o] = r;
    buf[o + 1] = g;
    buf[o + 2] = b;
    buf[o + 3] = a;
  }
  return buf;
}

function makeQuadrant4x4Rgba() {
  const buf = new Uint8Array(4 * 4 * 4);
  const tl = [255, 0, 0, 255];
  const tr = [0, 255, 0, 255];
  const bl = [0, 0, 255, 255];
  const br = [230, 184, 77, 255];
  for (let y = 0; y < 4; y++) {
    for (let x = 0; x < 4; x++) {
      const c = y < 2 ? (x < 2 ? tl : tr) : (x < 2 ? bl : br);
      const o = (y * 4 + x) * 4;
      buf[o] = c[0];
      buf[o + 1] = c[1];
      buf[o + 2] = c[2];
      buf[o + 3] = c[3];
    }
  }
  return buf;
}

function pixelAt(buf, width, x, y) {
  const o = (y * width + x) * 4;
  return [buf[o], buf[o + 1], buf[o + 2], buf[o + 3]];
}

function readScreenAndFbo(renderer, scene, camera, size) {
  renderer.setRenderTarget(null);
  renderer.setViewport(0, 0, size, size);
  renderer.setScissorTest(false);
  renderer.clear(true, true, true);
  renderer.render(scene, camera);
  const gl = renderer.getContext();
  const raw = new Uint8Array(size * size * 4);
  gl.readPixels(0, 0, size, size, gl.RGBA, gl.UNSIGNED_BYTE, raw);
  const screen = flipAndUnpremultiplyRgba(raw, size, size);
  const fbo = captureRenderPassesRgba(
    renderer,
    [{ scene, camera, x: 0, y: 0, width: size, height: size, clear: true }],
    { width: size, height: size, transparentBackground: true }
  );
  return { screen, fbo };
}

function makeOrtho(pos) {
  const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 20);
  cam.position.set(pos[0], pos[1], pos[2]);
  cam.lookAt(0, 0, 0);
  cam.updateMatrixWorld(true);
  return cam;
}

function makeFaceEntry(texId, uv, rotation) {
  return { uv, rotation, textureId: texId, enabled: true };
}

function makeAllFaces(texId, uv, rotation) {
  return {
    north: makeFaceEntry(texId, uv, rotation),
    south: makeFaceEntry(texId, uv, rotation),
    east: makeFaceEntry(texId, uv, rotation),
    west: makeFaceEntry(texId, uv, rotation),
    up: makeFaceEntry(texId, uv, rotation),
    down: makeFaceEntry(texId, uv, rotation)
  };
}

function makeSingleCubeDoc(spec) {
  return {
    id: 'parity-doc',
    format: 'bedrock_entity',
    name: 'parity',
    textureWidth: 4,
    textureHeight: 4,
    textures: spec.textures,
    nodes: {
      c1: {
        kind: 'cube',
        id: 'c1',
        name: 'cube',
        parentId: null,
        from: spec.from,
        to: spec.to,
        origin: [0, 0, 0],
        rotation: [0, 0, 0],
        inflate: 0,
        stretch: [1, 1, 1],
        boxUv: spec.boxUv,
        uvOffset: [0, 0],
        mirrorUv: spec.mirrorUv,
        faces: spec.faces,
        shade: spec.shade,
        visible: true,
        locked: false
      }
    },
    rootNodes: ['c1'],
    animations: {}
  };
}
`
