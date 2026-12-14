/** 坐标标记与锚点辅助着色器（GLSL ES 3.00）：用于 Gizmo 句柄与空间锚点绘制。 */
import * as THREE from 'three'

export interface MarkerShaderOptions {
  readonly color?: THREE.ColorRepresentation
  readonly opacity?: number
  readonly pointSize?: number
  readonly circular?: boolean
  readonly depthTest?: boolean
}

export function buildMarkerShaderSource(): {
  readonly vertexShader: string
  readonly fragmentShader: string
} {
  const vertexShader = `
uniform float uPointSize;
out vec2 vLocalPos;

void main() {
  vLocalPos = uv;
  gl_PointSize = uPointSize;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`
  const fragmentShader = `
uniform vec3 uColor;
uniform float uOpacity;
uniform bool uCircular;
in vec2 vLocalPos;
out vec4 fragColor;

void main() {
  float alpha = uOpacity;
  if (uCircular) {
    vec2 p = gl_PointCoord * 2.0 - 1.0;
    float r = length(p);
    float edge = fwidth(r);
    alpha *= 1.0 - smoothstep(1.0 - edge, 1.0 + edge, r);
    if (alpha < 0.01) {
      discard;
    }
  }
  fragColor = linearToOutputTexel(vec4(uColor, alpha));
}
`
  return { vertexShader, fragmentShader }
}

export function createMarkerShaderMaterial(
  options: MarkerShaderOptions = {}
): THREE.ShaderMaterial {
  const { vertexShader, fragmentShader } = buildMarkerShaderSource()
  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader,
    fragmentShader,
    transparent: true,
    depthTest: options.depthTest ?? false,
    depthWrite: false,
    uniforms: {
      uColor: { value: new THREE.Color(options.color ?? 0x38bdf8) },
      uOpacity: { value: options.opacity ?? 1.0 },
      uPointSize: { value: options.pointSize ?? 8.0 },
      uCircular: { value: options.circular ?? false }
    }
  })
}
