/** 法线朝向诊断着色器（GLSL ES 3.00）：利用 gl_FrontFacing 区分正面绿与背面红。 */
import * as THREE from 'three'
import { buildDqsShaderUniforms, GLSL3_DQS_VERT_PARS } from './dqs-shader-glsl'
import { GLSL3_HIGHLIGHT_APPLY_FN, GLSL3_MC_LIGHTING_FN } from './shader-prelude'

export interface DirectionHelperShaderOptions {
  readonly shade?: boolean
  readonly lightSide?: number
  readonly frontColor?: THREE.ColorRepresentation
  readonly backColor?: THREE.ColorRepresentation
  readonly ghostOpacity?: number
  readonly useDqsSkinning?: boolean
}

export function buildDirectionHelperShaderSource(useDqsSkinning = false): {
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
  gl_Position = projectionMatrix * modelViewMatrix * vec4(skinnedPos, 1.0);
}
`
  const fragmentShader = `
uniform vec3 uFrontColor;
uniform vec3 uBackColor;
uniform float GHOST_OPACITY;
in float vLight;
in float vLift;
in float vHighlightMode;
out vec4 fragColor;
${GLSL3_HIGHLIGHT_APPLY_FN}

void main() {
  vec3 baseLinear = gl_FrontFacing ? uFrontColor : uBackColor;
  vec3 baseSrgb = sRGBTransferOETF(vec4(baseLinear, 1.0)).rgb;
  vec3 litSrgb = baseSrgb * vLight;
  vec3 outSrgb = applyHighlightLift(litSrgb, vLift, vHighlightMode);
  fragColor = linearToOutputTexel(sRGBTransferEOTF(vec4(clamp(outSrgb, 0.0, 1.0), GHOST_OPACITY)));
}
`
  return { vertexShader, fragmentShader }
}

export function createDirectionHelperShaderMaterial(
  options: DirectionHelperShaderOptions = {}
): THREE.ShaderMaterial {
  const { vertexShader, fragmentShader } = buildDirectionHelperShaderSource(
    options.useDqsSkinning ?? false
  )
  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader,
    fragmentShader,
    side: THREE.DoubleSide,
    uniforms: {
      SHADE: { value: options.shade ?? true },
      LIGHTSIDE: { value: options.lightSide ?? 0 },
      uFrontColor: { value: new THREE.Color(options.frontColor ?? 0x36c76a) },
      uBackColor: { value: new THREE.Color(options.backColor ?? 0xe04848) },
      GHOST_OPACITY: { value: options.ghostOpacity ?? 1.0 },
      ...buildDqsShaderUniforms(options.useDqsSkinning)
    }
  })
}
