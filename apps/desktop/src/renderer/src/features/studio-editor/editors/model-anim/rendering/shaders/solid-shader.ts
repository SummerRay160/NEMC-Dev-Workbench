/** 纯白体与分组分色着色器（GLSL ES 3.00）：用于 solid 与 colored_solid 视口模式。 */
import * as THREE from 'three'
import { buildDqsShaderUniforms, GLSL3_DQS_VERT_PARS } from './dqs-shader-glsl'
import {
  GLSL3_CLIPPING_FRAG,
  GLSL3_CLIPPING_FRAG_PARS,
  GLSL3_CLIPPING_VERT,
  GLSL3_CLIPPING_VERT_PARS,
  GLSL3_HIGHLIGHT_APPLY_FN,
  GLSL3_MC_LIGHTING_FN
} from './shader-prelude'

export interface SolidShaderOptions {
  readonly baseColor?: THREE.ColorRepresentation
  readonly brightness?: number
  readonly shade?: boolean
  readonly lightSide?: number
  readonly lightColor?: THREE.ColorRepresentation
  readonly side?: THREE.Side
  readonly clipping?: boolean
  readonly clippingPlanes?: THREE.Plane[]
  readonly ghostOpacity?: number
  readonly useDqsSkinning?: boolean
}

export function buildSolidShaderSource(useDqsSkinning = false): {
  readonly vertexShader: string
  readonly fragmentShader: string
} {
  const dqsPars = useDqsSkinning ? GLSL3_DQS_VERT_PARS : ''
  const dqsApply = useDqsSkinning ? 'applyDqsSkinning(skinnedPos, skinnedNormal);' : ''
  const vertexShader = `
in float highlight;
uniform bool SHADE;
uniform int LIGHTSIDE;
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
  vec4 mvPosition = modelViewMatrix * vec4(skinnedPos, 1.0);
  ${GLSL3_CLIPPING_VERT}
  gl_Position = projectionMatrix * mvPosition;
}
`
  const fragmentShader = `
uniform vec3 base;
uniform float BRIGHTNESS;
uniform vec3 LIGHTCOLOR;
uniform float GHOST_OPACITY;
in float vLight;
in float vLift;
in float vHighlightMode;
out vec4 fragColor;
${GLSL3_CLIPPING_FRAG_PARS}
${GLSL3_HIGHLIGHT_APPLY_FN}

void main() {
  ${GLSL3_CLIPPING_FRAG}
  vec3 baseSrgb = sRGBTransferOETF(vec4(base, 1.0)).rgb;
  vec3 lightColorSrgb = sRGBTransferOETF(vec4(LIGHTCOLOR, 1.0)).rgb;
  vec3 litSrgb = baseSrgb * BRIGHTNESS * lightColorSrgb * vLight;
  vec3 outSrgb = applySolidHighlightLift(litSrgb, vLift, vHighlightMode);
  fragColor = linearToOutputTexel(sRGBTransferEOTF(vec4(clamp(outSrgb, 0.0, 1.0), GHOST_OPACITY)));
}
`
  return { vertexShader, fragmentShader }
}

export function createSolidShaderMaterial(options: SolidShaderOptions = {}): THREE.ShaderMaterial {
  const { vertexShader, fragmentShader } = buildSolidShaderSource(options.useDqsSkinning ?? false)
  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader,
    fragmentShader,
    side: options.side ?? THREE.FrontSide,
    clipping: options.clipping ?? false,
    clippingPlanes: options.clippingPlanes ?? [],
    uniforms: {
      base: { value: new THREE.Color(options.baseColor ?? 0xe2e8f0) },
      BRIGHTNESS: { value: options.brightness ?? 1.0 },
      SHADE: { value: options.shade ?? true },
      LIGHTSIDE: { value: options.lightSide ?? 0 },
      LIGHTCOLOR: { value: new THREE.Color(options.lightColor ?? 0xffffff) },
      GHOST_OPACITY: { value: options.ghostOpacity ?? 1.0 },
      ...buildDqsShaderUniforms(options.useDqsSkinning)
    }
  })
}
