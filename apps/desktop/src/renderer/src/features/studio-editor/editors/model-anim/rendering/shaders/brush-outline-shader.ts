/** 屏幕导数抗锯齿像素描边着色器（GLSL ES 3.00）：用于方形与圆形笔刷光标轮廓。 */
import * as THREE from 'three'

type BrushOutlineShape = 'square' | 'circle'

interface BrushOutlineShaderOptions {
  readonly shape?: BrushOutlineShape
  readonly color?: THREE.ColorRepresentation
  readonly opacity?: number
  readonly thickness?: number
}

export function buildBrushOutlineShaderSource(): {
  readonly vertexShader: string
  readonly fragmentShader: string
} {
  const vertexShader = `
out vec2 vUv;

void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`
  const fragmentShader = `
uniform int uShape;
uniform vec3 uColor;
uniform float uOpacity;
uniform float uThickness;
in vec2 vUv;
out vec4 fragColor;

void main() {
  vec2 centered = vUv * 2.0 - 1.0;
  float dist = uShape == 1
    ? abs(length(centered) - (1.0 - uThickness))
    : abs(max(abs(centered.x), abs(centered.y)) - (1.0 - uThickness));
  vec2 grad = vec2(dFdx(dist), dFdy(dist));
  float aa = max(length(grad), 0.001);
  float alpha = (1.0 - smoothstep(uThickness - aa, uThickness + aa, dist)) * uOpacity;
  if (alpha < 0.01) {
    discard;
  }
  fragColor = linearToOutputTexel(vec4(uColor, alpha));
}
`
  return { vertexShader, fragmentShader }
}

export function createBrushOutlineShaderMaterial(
  options: BrushOutlineShaderOptions = {}
): THREE.ShaderMaterial {
  const { vertexShader, fragmentShader } = buildBrushOutlineShaderSource()
  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader,
    fragmentShader,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uShape: { value: options.shape === 'circle' ? 1 : 0 },
      uColor: { value: new THREE.Color(options.color ?? 0xffffff) },
      uOpacity: { value: options.opacity ?? 0.9 },
      uThickness: { value: options.thickness ?? 0.06 }
    }
  })
}
