/** GLSL ES 3.00 共享着色器片段：MC 方向光照、高光抬升、centroid 声明与裁剪平面。 */

export function centroidVarying(useCentroid: boolean): {
  readonly outDecl: string
  readonly inDecl: string
} {
  return useCentroid
    ? { outDecl: 'centroid out vec2 vUv;', inDecl: 'centroid in vec2 vUv;' }
    : { outDecl: 'out vec2 vUv;', inDecl: 'in vec2 vUv;' }
}

export const GLSL3_MC_LIGHTING_FN = `
vec3 applyLightSide(vec3 n, int side) {
  if (side == 1) return vec3(n.x, -n.z, n.y);
  if (side == 2) return vec3(n.y, n.x, n.z);
  if (side == 3) return vec3(n.x, -n.y, n.z);
  if (side == 4) return vec3(n.x, n.z, n.y);
  if (side == 5) return vec3(n.y, -n.x, n.z);
  return n;
}

float computeMcLight(vec3 worldNormal, bool shade, int lightSide) {
  if (!shade) return 1.0;
  vec3 ln = applyLightSide(normalize(worldNormal), lightSide);
  float yLight = (1.0 + ln.y) * 0.5;
  return yLight * 0.5 - 0.15 * ln.x * ln.x + 0.05 * ln.z * ln.z + 0.5;
}

float highlightLift(float h) {
  if (h > 1.5) return 0.22;
  if (h > 0.5) return 0.10;
  return 0.0;
}
`

export const GLSL3_HIGHLIGHT_APPLY_FN = `
vec3 applyHighlightLift(vec3 rgb, float lift, float mode) {
  if (lift <= 0.001) return rgb;
  vec3 outRgb = rgb + vec3(lift);
  if (mode > 1.5) {
    outRgb.r *= 0.6;
    outRgb.g *= 0.7;
  }
  return outRgb;
}

vec3 applySolidHighlightLift(vec3 rgb, float lift, float mode) {
  if (lift <= 0.001) return rgb;
  vec3 outRgb = rgb + vec3(lift);
  if (mode > 0.5) {
    outRgb.b *= 1.16;
    outRgb.g *= 1.04;
  }
  if (mode > 1.5) {
    outRgb.r *= 0.6;
    outRgb.g *= 0.7;
  }
  return outRgb;
}
`

export const GLSL3_CLIPPING_VERT_PARS = `
#if NUM_CLIPPING_PLANES > 0
  out vec3 vClipPosition;
#endif
`

export const GLSL3_CLIPPING_VERT = `
#if NUM_CLIPPING_PLANES > 0
  vClipPosition = -mvPosition.xyz;
#endif
`

export const GLSL3_CLIPPING_FRAG_PARS = `
#if NUM_CLIPPING_PLANES > 0
  in vec3 vClipPosition;
  uniform vec4 clippingPlanes[NUM_CLIPPING_PLANES];
#endif
`

export const GLSL3_CLIPPING_FRAG = `
#if NUM_CLIPPING_PLANES > 0
  for (int i = 0; i < NUM_CLIPPING_PLANES; i++) {
    if (dot(vClipPosition, clippingPlanes[i].xyz) > clippingPlanes[i].w) {
      discard;
    }
  }
#endif
`
