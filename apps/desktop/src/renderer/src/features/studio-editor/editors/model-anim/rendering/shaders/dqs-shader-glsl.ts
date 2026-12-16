/** GLSL ES 3.00 双四元数（DQS）蒙皮着色器片段与独立姿态 Uniform 块上传工具。 */
import type { DualQuat } from '@workbench/mc-model-anim-engine'
import * as THREE from 'three'

const MAX_DQS_BONES = 16

export interface DqsPoseUniformBlock {
  enabled: number
  readonly real: Float32Array
  readonly dual: Float32Array
}

/** GLSL3 顶点 DQS 蒙皮声明与求值函数（含反足校准与零模长刚性兜底，不含 clamp）。 */
export const GLSL3_DQS_VERT_PARS = `
in vec4 skinIndex;
in vec4 skinWeight;
uniform float uDqsEnabled;
uniform vec4 uDqsReal[${MAX_DQS_BONES}];
uniform vec4 uDqsDual[${MAX_DQS_BONES}];

int dqsSafeBoneIdx(float rawIdx) {
  int idx = int(rawIdx + 0.5);
  return min(max(idx, 0), ${MAX_DQS_BONES - 1});
}

void applyDqsSkinning(inout vec3 pos, inout vec3 norm) {
  if (uDqsEnabled <= 0.5) return;
  int i0 = dqsSafeBoneIdx(skinIndex.x);
  int i1 = dqsSafeBoneIdx(skinIndex.y);
  int i2 = dqsSafeBoneIdx(skinIndex.z);
  int i3 = dqsSafeBoneIdx(skinIndex.w);

  vec4 r0 = uDqsReal[i0];
  vec4 d0 = uDqsDual[i0];
  vec4 r1 = uDqsReal[i1];
  vec4 d1 = uDqsDual[i1];
  vec4 r2 = uDqsReal[i2];
  vec4 d2 = uDqsDual[i2];
  vec4 r3 = uDqsReal[i3];
  vec4 d3 = uDqsDual[i3];

  float s1 = dot(r0, r1) < 0.0 ? -skinWeight.y : skinWeight.y;
  float s2 = dot(r0, r2) < 0.0 ? -skinWeight.z : skinWeight.z;
  float s3 = dot(r0, r3) < 0.0 ? -skinWeight.w : skinWeight.w;

  vec4 qrSum = r0 * skinWeight.x + r1 * s1 + r2 * s2 + r3 * s3;
  vec4 qdSum = d0 * skinWeight.x + d1 * s1 + d2 * s2 + d3 * s3;

  float len = length(qrSum);
  vec4 qr;
  vec4 qd;
  if (len <= 1e-6) {
    float len0 = length(r0);
    if (len0 <= 1e-12) {
      qr = vec4(0.0, 0.0, 0.0, 1.0);
      qd = vec4(0.0);
    } else {
      float inv0 = 1.0 / len0;
      qr = r0 * inv0;
      qd = d0 * inv0;
    }
  } else {
    float inv = 1.0 / len;
    qr = qrSum * inv;
    qd = qdSum * inv;
  }

  vec3 vr = qr.xyz;
  float wr = qr.w;
  vec3 vd = qd.xyz;
  float wd = qd.w;

  vec3 cx1 = cross(vr, pos) + wr * pos;
  vec3 t = wr * vd - wd * vr + cross(vr, vd);
  pos = pos + 2.0 * (cross(vr, cx1) + t);

  vec3 ncx = cross(vr, norm) + wr * norm;
  vec3 rNorm = norm + 2.0 * cross(vr, ncx);
  float nLen = length(rNorm);
  norm = nLen > 1e-8 ? rNorm / nLen : norm;
}
`

function createIdentityDqsRealArray(): Float32Array {
  const real = new Float32Array(MAX_DQS_BONES * 4)
  for (let i = 0; i < MAX_DQS_BONES; i++) real[i * 4 + 3] = 1
  return real
}

/** 创建独立 DQS 姿态 Uniform 块（用于主视口、第一人称视图与洋葱皮残影隔离）。 */
export function createDqsPoseUniformBlock(enabled = true): DqsPoseUniformBlock {
  return {
    enabled: enabled ? 1 : 0,
    real: createIdentityDqsRealArray(),
    dual: new Float32Array(MAX_DQS_BONES * 4)
  }
}

/** 构造着色器 DQS Uniform 字典（未启用 DQS 时返回空对象）。 */
export function buildDqsShaderUniforms(useDqsSkinning?: boolean): Record<string, THREE.IUniform> {
  if (!useDqsSkinning) return {}
  return {
    uDqsEnabled: { value: 1.0 },
    uDqsReal: { value: createIdentityDqsRealArray() },
    uDqsDual: { value: new Float32Array(MAX_DQS_BONES * 4) }
  }
}

/** 将引擎求值后的对偶四元数列表零堆分配写入 DqsPoseUniformBlock。 */
export function writeDualQuatsToUniformBlock(
  dqs: readonly DualQuat[],
  block: DqsPoseUniformBlock
): void {
  const count = Math.min(dqs.length, MAX_DQS_BONES)
  for (let i = 0; i < count; i++) {
    const dq = dqs[i]
    const off = i * 4
    if (dq) {
      block.real[off] = dq.real[0]
      block.real[off + 1] = dq.real[1]
      block.real[off + 2] = dq.real[2]
      block.real[off + 3] = dq.real[3]
      block.dual[off] = dq.dual[0]
      block.dual[off + 1] = dq.dual[1]
      block.dual[off + 2] = dq.dual[2]
      block.dual[off + 3] = dq.dual[3]
    }
  }
  for (let i = count; i < MAX_DQS_BONES; i++) {
    const off = i * 4
    block.real[off] = 0
    block.real[off + 1] = 0
    block.real[off + 2] = 0
    block.real[off + 3] = 1
    block.dual[off] = 0
    block.dual[off + 1] = 0
    block.dual[off + 2] = 0
    block.dual[off + 3] = 0
  }
}

/** 在 mesh.onBeforeRender 中将归属对象的 DQS 姿态块快速拷贝到池化材质 Uniform。 */
export function uploadDqsPoseBlockToMaterial(
  material: THREE.Material | undefined,
  block: DqsPoseUniformBlock
): void {
  if (!(material instanceof THREE.ShaderMaterial)) return
  const { uniforms } = material
  if (uniforms.uDqsEnabled) uniforms.uDqsEnabled.value = block.enabled
  const dstReal = uniforms.uDqsReal?.value
  if (dstReal instanceof Float32Array) dstReal.set(block.real)
  else if (uniforms.uDqsReal) uniforms.uDqsReal.value = block.real
  const dstDual = uniforms.uDqsDual?.value
  if (dstDual instanceof Float32Array) dstDual.set(block.dual)
  else if (uniforms.uDqsDual) uniforms.uDqsDual.value = block.dual
  material.uniformsNeedUpdate = true
}
