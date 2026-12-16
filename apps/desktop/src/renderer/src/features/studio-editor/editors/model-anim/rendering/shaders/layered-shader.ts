/** 三层叠加贴图着色器（GLSL ES 3.00）：按 t0 -> t1 -> t2 顺序进行 Alpha 合成。 */
import * as THREE from 'three'
import { buildDqsShaderUniforms, GLSL3_DQS_VERT_PARS } from './dqs-shader-glsl'
import {
  centroidVarying,
  GLSL3_CLIPPING_FRAG,
  GLSL3_CLIPPING_FRAG_PARS,
  GLSL3_CLIPPING_VERT,
  GLSL3_CLIPPING_VERT_PARS,
  GLSL3_HIGHLIGHT_APPLY_FN,
  GLSL3_MC_LIGHTING_FN
} from './shader-prelude'

export interface LayeredShaderOptions {
  readonly t0?: THREE.Texture | null
  readonly t1?: THREE.Texture | null
  readonly t2?: THREE.Texture | null
  readonly useCentroid?: boolean
  readonly useDqsSkinning?: boolean
  readonly shade?: boolean
  readonly lightSide?: number
  readonly lightColor?: THREE.ColorRepresentation
  readonly tintColor?: THREE.ColorRepresentation
  readonly side?: THREE.Side
  readonly clipping?: boolean
  readonly clippingPlanes?: THREE.Plane[]
  readonly ghostOpacity?: number
}

function buildLayeredVertexShader(outDecl: string, useDqsSkinning = false): string {
  const dqsPars = useDqsSkinning ? GLSL3_DQS_VERT_PARS : ''
  const dqsApply = useDqsSkinning ? 'applyDqsSkinning(skinnedPos, skinnedNormal);' : ''
  return `
in float highlight;
uniform bool SHADE;
uniform int LIGHTSIDE;
${outDecl}
out float vLight;
out float vLift;
out float vHighlightMode;
${GLSL3_CLIPPING_VERT_PARS}
${GLSL3_MC_LIGHTING_FN}
${dqsPars}

void main() {
  vec3 skinnedPos = position;
  vec3 skinnedNormal = normal;
  ${dqsApply}
  vec3 worldN = normalize(vec3(modelMatrix * vec4(skinnedNormal, 0.0)));
  vLight = computeMcLight(worldN, SHADE, LIGHTSIDE);
  vLift = highlightLift(highlight);
  vHighlightMode = highlight;
  vUv = uv;
  vec4 mvPosition = modelViewMatrix * vec4(skinnedPos, 1.0);
  ${GLSL3_CLIPPING_VERT}
  gl_Position = projectionMatrix * mvPosition;
}
`
}

function buildLayeredFragmentShader(inDecl: string): string {
  return `
uniform sampler2D t0;
uniform sampler2D t1;
uniform sampler2D t2;
uniform bool HAS_T0;
uniform bool HAS_T1;
uniform bool HAS_T2;
uniform vec3 LIGHTCOLOR;
uniform vec3 TINT_COLOR;
uniform float GHOST_OPACITY;
${inDecl}
in float vLight;
in float vLift;
in float vHighlightMode;
out vec4 fragColor;
${GLSL3_CLIPPING_FRAG_PARS}
${GLSL3_HIGHLIGHT_APPLY_FN}

void main() {
  ${GLSL3_CLIPPING_FRAG}
  vec4 caRaw = HAS_T0 ? texture(t0, vUv) : vec4(0.0);
  vec4 cbRaw = HAS_T1 ? texture(t1, vUv) : vec4(0.0);
  vec4 ccRaw = HAS_T2 ? texture(t2, vUv) : vec4(0.0);
  vec4 ca = vec4(sRGBTransferOETF(vec4(caRaw.rgb, 1.0)).rgb, caRaw.a);
  vec4 cb = vec4(sRGBTransferOETF(vec4(cbRaw.rgb, 1.0)).rgb, cbRaw.a);
  vec4 cc = vec4(sRGBTransferOETF(vec4(ccRaw.rgb, 1.0)).rgb, ccRaw.a);
  vec3 ctemp = ca.rgb * ca.a + cb.rgb * cb.a * (1.0 - ca.a);
  float alphaAb = ca.a + (1.0 - ca.a) * cb.a;
  vec3 c = ctemp + cc.rgb * cc.a * (1.0 - alphaAb);
  float alpha = alphaAb + (1.0 - alphaAb) * cc.a;
  if (alpha < 0.05) {
    discard;
  }
  vec3 straightSrgb = c / max(alpha, 0.0001);
  vec3 lightColorSrgb = sRGBTransferOETF(vec4(LIGHTCOLOR, 1.0)).rgb;
  vec3 tintSrgb = sRGBTransferOETF(vec4(TINT_COLOR, 1.0)).rgb;
  vec3 litSrgb = straightSrgb * tintSrgb * lightColorSrgb * vLight;
  vec3 outSrgb = applyHighlightLift(litSrgb, vLift, vHighlightMode);
  fragColor = linearToOutputTexel(sRGBTransferEOTF(vec4(clamp(outSrgb, 0.0, 1.0), alpha * GHOST_OPACITY)));
}
`
}

export function buildLayeredShaderSource(
  useCentroid = true,
  useDqsSkinning = false
): {
  readonly vertexShader: string
  readonly fragmentShader: string
} {
  const uv = centroidVarying(useCentroid)
  return {
    vertexShader: buildLayeredVertexShader(uv.outDecl, useDqsSkinning),
    fragmentShader: buildLayeredFragmentShader(uv.inDecl)
  }
}

function buildLayeredUniforms(options: LayeredShaderOptions): Record<string, THREE.IUniform> {
  return {
    t0: { value: options.t0 ?? null },
    t1: { value: options.t1 ?? null },
    t2: { value: options.t2 ?? null },
    HAS_T0: { value: Boolean(options.t0) },
    HAS_T1: { value: Boolean(options.t1) },
    HAS_T2: { value: Boolean(options.t2) },
    SHADE: { value: options.shade ?? true },
    LIGHTSIDE: { value: options.lightSide ?? 0 },
    LIGHTCOLOR: { value: new THREE.Color(options.lightColor ?? 0xffffff) },
    TINT_COLOR: { value: new THREE.Color(options.tintColor ?? 0xffffff) },
    GHOST_OPACITY: { value: options.ghostOpacity ?? 1.0 },
    ...buildDqsShaderUniforms(options.useDqsSkinning)
  }
}

export function createLayeredShaderMaterial(
  options: LayeredShaderOptions = {}
): THREE.ShaderMaterial {
  const { vertexShader, fragmentShader } = buildLayeredShaderSource(
    options.useCentroid ?? true,
    options.useDqsSkinning ?? false
  )
  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader,
    fragmentShader,
    side: options.side ?? THREE.FrontSide,
    transparent: true,
    clipping: options.clipping ?? false,
    clippingPlanes: options.clippingPlanes ?? [],
    uniforms: buildLayeredUniforms(options)
  })
}
