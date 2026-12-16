/** 核心贴图着色器（GLSL ES 3.00）：支持 MC 方向光照、防溢色采样、自发光与 Java 染色扩展。 */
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

export interface TextureShaderOptions {
  readonly map?: THREE.Texture | null
  readonly useCentroid?: boolean
  readonly useDqsSkinning?: boolean
  readonly shade?: boolean
  readonly lightSide?: number
  readonly lightColor?: THREE.ColorRepresentation
  readonly emissive?: boolean
  readonly aoShade?: number
  readonly tintColor?: THREE.ColorRepresentation
  readonly lightEmission?: number
  readonly side?: THREE.Side
  readonly transparent?: boolean
  readonly blending?: THREE.Blending
  readonly clipping?: boolean
  readonly clippingPlanes?: THREE.Plane[]
  readonly ghostOpacity?: number
}

function buildTextureVertexShader(outDecl: string, useDqsSkinning = false): string {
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

function buildTextureFragmentShader(inDecl: string): string {
  return `
uniform sampler2D map;
uniform bool HAS_MAP;
uniform vec3 LIGHTCOLOR;
uniform bool EMISSIVE;
uniform float AO_SHADE;
uniform vec3 TINT_COLOR;
uniform float LIGHT_EMISSION;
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
  vec4 color = HAS_MAP ? texture(map, vUv) : vec4(sRGBTransferEOTF(vec4(0.85, 0.87, 0.90, 1.0)).rgb, 1.0);
  if (color.a < 0.01) {
    discard;
  }
  vec3 colorSrgb = sRGBTransferOETF(vec4(color.rgb, 1.0)).rgb;
  vec3 lightColorSrgb = sRGBTransferOETF(vec4(LIGHTCOLOR, 1.0)).rgb;
  vec3 tintSrgb = sRGBTransferOETF(vec4(TINT_COLOR, 1.0)).rgb;
  vec3 tinted = colorSrgb * tintSrgb;
  float shadedLight = vLight * clamp(AO_SHADE, 0.0, 1.0);
  float baseLight = mix(shadedLight, 1.0, clamp(LIGHT_EMISSION, 0.0, 1.0));
  vec3 litSrgb;
  float outAlpha;
  if (EMISSIVE) {
    vec3 emissiveLight = mix(vec3(baseLight) * lightColorSrgb, vec3(1.0), 1.0 - color.a);
    litSrgb = tinted * emissiveLight;
    outAlpha = 1.0;
  } else {
    litSrgb = tinted * baseLight * lightColorSrgb;
    outAlpha = color.a;
  }
  vec3 outSrgb = applyHighlightLift(litSrgb, vLift, vHighlightMode);
  fragColor = linearToOutputTexel(sRGBTransferEOTF(vec4(clamp(outSrgb, 0.0, 1.0), outAlpha * GHOST_OPACITY)));
}
`
}

export function buildTextureShaderSource(
  useCentroid = true,
  useDqsSkinning = false
): {
  readonly vertexShader: string
  readonly fragmentShader: string
} {
  const uv = centroidVarying(useCentroid)
  return {
    vertexShader: buildTextureVertexShader(uv.outDecl, useDqsSkinning),
    fragmentShader: buildTextureFragmentShader(uv.inDecl)
  }
}

function buildTextureUniforms(options: TextureShaderOptions): Record<string, THREE.IUniform> {
  return {
    map: { value: options.map ?? null },
    HAS_MAP: { value: Boolean(options.map) },
    SHADE: { value: options.shade ?? true },
    LIGHTSIDE: { value: options.lightSide ?? 0 },
    LIGHTCOLOR: { value: new THREE.Color(options.lightColor ?? 0xffffff) },
    EMISSIVE: { value: options.emissive ?? false },
    AO_SHADE: { value: options.aoShade ?? 1.0 },
    TINT_COLOR: { value: new THREE.Color(options.tintColor ?? 0xffffff) },
    LIGHT_EMISSION: { value: options.lightEmission ?? 0.0 },
    GHOST_OPACITY: { value: options.ghostOpacity ?? 1.0 },
    ...buildDqsShaderUniforms(options.useDqsSkinning)
  }
}

export function createTextureShaderMaterial(
  options: TextureShaderOptions = {}
): THREE.ShaderMaterial {
  const { vertexShader, fragmentShader } = buildTextureShaderSource(
    options.useCentroid ?? true,
    options.useDqsSkinning ?? false
  )
  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader,
    fragmentShader,
    side: options.side ?? THREE.FrontSide,
    transparent: options.transparent ?? false,
    blending: options.blending ?? THREE.NormalBlending,
    clipping: options.clipping ?? false,
    clippingPlanes: options.clippingPlanes ?? [],
    uniforms: buildTextureUniforms(options)
  })
}
