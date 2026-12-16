/** UV 棋盘格校验着色器（GLSL ES 3.00）：用于检查 UV 拉伸、翻转与溢色。 */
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

export interface UvHelperShaderOptions {
  readonly useCentroid?: boolean
  readonly useDqsSkinning?: boolean
  readonly gridSize?: number
  readonly shade?: boolean
  readonly lightSide?: number
  readonly side?: THREE.Side
  readonly ghostOpacity?: number
}

export function buildUvHelperShaderSource(
  useCentroid = true,
  useDqsSkinning = false
): {
  readonly vertexShader: string
  readonly fragmentShader: string
} {
  const uv = centroidVarying(useCentroid)
  const dqsPars = useDqsSkinning ? GLSL3_DQS_VERT_PARS : ''
  const dqsApply = useDqsSkinning ? 'applyDqsSkinning(skinnedPos, skinnedNormal);' : ''
  const vertexShader = `
in float highlight;
uniform bool SHADE;
uniform int LIGHTSIDE;
${uv.outDecl}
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
  const fragmentShader = `
uniform float uGridSize;
uniform float GHOST_OPACITY;
${uv.inDecl}
in float vLight;
in float vLift;
in float vHighlightMode;
out vec4 fragColor;
${GLSL3_CLIPPING_FRAG_PARS}
${GLSL3_HIGHLIGHT_APPLY_FN}

void main() {
  ${GLSL3_CLIPPING_FRAG}
  vec2 cell = floor(vUv * uGridSize);
  float checker = mod(cell.x + cell.y, 2.0);
  vec3 cA = vec3(0.20 + 0.45 * clamp(vUv.x, 0.0, 1.0), 0.25 + 0.45 * clamp(vUv.y, 0.0, 1.0), 0.48);
  vec3 cB = vec3(0.86, 0.89, 0.94);
  vec3 checkerColor = mix(cA, cB, checker);
  vec3 litSrgb = checkerColor * vLight;
  vec3 outSrgb = applyHighlightLift(litSrgb, vLift, vHighlightMode);
  fragColor = linearToOutputTexel(sRGBTransferEOTF(vec4(clamp(outSrgb, 0.0, 1.0), GHOST_OPACITY)));
}
`
  return { vertexShader, fragmentShader }
}

export function createUvHelperShaderMaterial(
  options: UvHelperShaderOptions = {}
): THREE.ShaderMaterial {
  const { vertexShader, fragmentShader } = buildUvHelperShaderSource(
    options.useCentroid ?? true,
    options.useDqsSkinning ?? false
  )
  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader,
    fragmentShader,
    side: options.side ?? THREE.FrontSide,
    uniforms: {
      uGridSize: { value: options.gridSize ?? 16.0 },
      SHADE: { value: options.shade ?? true },
      LIGHTSIDE: { value: options.lightSide ?? 0 },
      GHOST_OPACITY: { value: options.ghostOpacity ?? 1.0 },
      ...buildDqsShaderUniforms(options.useDqsSkinning)
    }
  })
}
